// WeChat 4.x image pipeline: message XML -> hardlink/attach .dat -> V2 decrypt -> wxgf/HEVC -> JPEG.
// Read-only on WeChat data; decrypted files go to the local output directory.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { createDecipheriv, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const V1 = Buffer.from([0x07, 0x08, 0x56, 0x31, 0x08, 0x07]);
const V2 = Buffer.from([0x07, 0x08, 0x56, 0x32, 0x08, 0x07]);
const START4 = Buffer.from([0x00, 0x00, 0x00, 0x01]);
const START3 = Buffer.from([0x00, 0x00, 0x01]);

export function detectImageFormat(buf) {
  if (!buf || buf.length < 4) return "bin";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "gif";
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.subarray(0, 4).toString("latin1") === "wxgf") return "wxgf";
  return "bin";
}

function unpadPkcs7(buf) {
  if (!buf.length) return buf;
  const p = buf[buf.length - 1];
  if (p > 0 && p <= 16 && buf.length >= p && buf.subarray(buf.length - p).every((b) => b === p)) return buf.subarray(0, buf.length - p);
  return buf;
}

// Decrypts a WeChat V1/V2 .dat file (AES-128-ECB prefix + raw + XOR tail).
export function decryptDatBuffer(data, aesKey, xorKey = 0x77) {
  const sig = data.subarray(0, 6);
  if (sig.equals(V1) || sig.equals(V2)) {
    const aesSize = data.readUInt32LE(6);
    const xorSize = data.readUInt32LE(10);
    const aligned = aesSize + (16 - (aesSize % 16));
    if (15 + aligned > data.length || aligned <= 0) throw new Error("invalid V2 dat sizes");
    const key = sig.equals(V1) ? Buffer.from(createHash("md5").update("0").digest("hex").slice(0, 16), "ascii") : aesKey;
    if (!key || key.length !== 16) throw new Error("image AES key must be 16 bytes");
    const d = createDecipheriv("aes-128-ecb", key, null);
    d.setAutoPadding(false);
    const aesPlain = unpadPkcs7(Buffer.concat([d.update(data.subarray(15, 15 + aligned)), d.final()]));
    const off = 15 + aligned;
    const rawEnd = Math.max(off, data.length - xorSize);
    const raw = data.subarray(off, rawEnd);
    const tail = Buffer.from(data.subarray(rawEnd));
    for (let i = 0; i < tail.length; i++) tail[i] ^= xorKey;
    return { plain: Buffer.concat([aesPlain, raw, tail]), legacyXor: false };
  }
  // Legacy (<4.0) single-byte XOR: find the key that yields an image magic.
  for (let k = 0; k < 256; k++) {
    const head = Buffer.from(data.subarray(0, 16));
    for (let i = 0; i < head.length; i++) head[i] ^= k;
    if (detectImageFormat(head) !== "bin") {
      const out = Buffer.from(data);
      for (let i = 0; i < out.length; i++) out[i] ^= k;
      return { plain: out, legacyXor: true, xorKey: k };
    }
  }
  throw new Error("unsupported .dat format");
}

// wxgf container: [header incl. ICC] + single-frame HEVC Annex-B (first VPS/SPS start code).
export function extractHevcStream(wxgf) {
  if (wxgf.subarray(0, 4).toString("latin1") !== "wxgf") throw new Error("not a wxgf file");
  for (let i = 4; i + 3 < wxgf.length; i++) {
    let start = -1;
    if (wxgf[i] === 0 && wxgf[i + 1] === 0 && wxgf[i + 2] === 0 && wxgf[i + 3] === 1) start = i + 4;
    else if (wxgf[i] === 0 && wxgf[i + 1] === 0 && wxgf[i + 2] === 1) start = i + 3;
    if (start < 0 || start + 1 >= wxgf.length) continue;
    const type = (wxgf[start] >> 1) & 0x3f;
    if (type === 32 || type === 33 || type === 34) return wxgf.subarray(i); // VPS / SPS / PPS
  }
  throw new Error("wxgf: HEVC stream not found");
}

export function readImageSize(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xc3 && m !== 0xc4) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      if (m === 0xda || m === 0xd9) break;
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  if (buf[0] === 0x89 && buf[1] === 0x50) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  return null;
}

export function findFfmpeg() {
  if (process.env.FFMPEG_PATH && existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  try {
    const w = spawnSync(process.platform === "win32" ? "where.exe" : "which", ["ffmpeg"], { encoding: "utf8", timeout: 8000, windowsHide: true });
    const first = (w.stdout || "").split(/\r?\n/).map((s) => s.trim()).find((s) => s && existsSync(s));
    if (first) return first;
  } catch {}
  return null;
}

// HEVC stream -> single JPEG frame via ffmpeg. Returns the JPEG buffer.
export function decodeWxgfToJpeg(wxgf, { tmpDir, ffmpeg = findFfmpeg() } = {}) {
  if (!ffmpeg) throw new Error("ffmpeg not found (needed to decode wxgf images)");
  const dir = tmpDir || join(process.env.TEMP || ".", "openskydive-wechat");
  mkdirSync(dir, { recursive: true });
  const stamp = process.pid + "-" + Date.now() + "-" + Math.floor(Math.random() * 1e6);
  const h265 = join(dir, `wxgf-${stamp}.h265`);
  const out = join(dir, `wxgf-${stamp}.jpg`);
  writeFileSync(h265, extractHevcStream(wxgf));
  const r = spawnSync(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-f", "hevc", "-i", h265, "-frames:v", "1", "-q:v", "1", out], { encoding: "utf8", timeout: 60000, windowsHide: true });
  try { unlinkSync(h265); } catch {}
  if (!existsSync(out) || statSync(out).size < 1000) throw new Error(`ffmpeg failed to decode wxgf: ${(r.stderr || r.error?.message || "no output").slice(0, 200)}`);
  const jpg = readFileSync(out);
  try { unlinkSync(out); } catch {}
  return jpg;
}

export function listThumbFiles(attachRoot) {
  const out = [];
  if (!attachRoot || !existsSync(attachRoot)) return out;
  for (const a of readdirSync(attachRoot, { withFileTypes: true })) {
    if (!a.isDirectory()) continue;
    const chatDir = join(attachRoot, a.name);
    let months = [];
    try { months = readdirSync(chatDir, { withFileTypes: true }); } catch { continue; }
    for (const m of months) {
      if (!m.isDirectory()) continue;
      const imgDir = join(chatDir, m.name, "Img");
      if (!existsSync(imgDir)) continue;
      try { for (const f of readdirSync(imgDir)) if (f.endsWith("_t.dat")) out.push(join(imgDir, f)); } catch {}
    }
  }
  return out;
}

// The per-install XOR key for the .dat tail is recoverable from thumbnail tails (JPEG ends FF D9).
export function detectXorKey(attachRoot, limit = 300) {
  const votes = new Map();
  const files = listThumbFiles(attachRoot).slice(0, limit);
  for (const f of files) {
    try {
      const st = statSync(f);
      if (st.size < 32) continue;
      const fd = readFileSync(f);
      if (fd.subarray(0, 6).toString("hex") !== "070856320807") continue;
      const k1 = fd[fd.length - 2] ^ 0xff, k2 = fd[fd.length - 1] ^ 0xd9;
      if (k1 === k2) votes.set(k1, (votes.get(k1) || 0) + 1);
    } catch {}
  }
  let best = null, n = 0;
  for (const [k, c] of votes) if (c > n) { best = k; n = c; }
  return n >= 3 ? best : null;
}

export function dayStampBeijing(ms = Date.now()) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function defaultImageOutDir(privateDir) {
  return existsSync("D:\\") ? join("D:\\Codex\\outputs", dayStampBeijing()) : join(privateDir, "decoded");
}

export function sanitizeName(s) {
  return String(s || "").replace(/[\\/:*?"<>|\r\n]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "image";
}

// Maps a type-3 message to its local .dat file (hardlink.db first, then thumbnail-size match).
export function resolveImageFile(store, msg, { prefer = "full" } = {}) {
  const meta = msg && msg.image;
  if (!meta) return null;
  const chatHash = (msg.source && msg.source.table ? msg.source.table.replace(/^Msg_/, "") : null)
    || createHash("md5").update(String(msg.conversationId || ""), "utf8").digest("hex");
  const month = String(msg.date || "").slice(0, 7);
  const dbStorage = store.opt.dbStorage;
  if (!dbStorage) return null;
  const attachDir = join(dirname(dbStorage), "msg", "attach", chatHash, month, "Img");
  let fileName = null;
  try {
    const hl = store.open("hardlink.db");
    try {
      const chatRow = hl.prepare("SELECT rowid FROM dir2id WHERE username=?").get(chatHash);
      const monthRow = hl.prepare("SELECT rowid FROM dir2id WHERE username=?").get(month);
      if (chatRow && monthRow) {
        const rows = hl.prepare("SELECT md5, file_name, file_size FROM image_hardlink_info_v4 WHERE dir1=? AND dir2=?").all(chatRow.rowid, monthRow.rowid);
        const pick = (meta.md5 && rows.find((r) => r.md5 === meta.md5))
          || (meta.length && rows.find((r) => r.file_size === meta.length))
          || (meta.hdLength && rows.find((r) => r.file_size === meta.hdLength))
          || (meta.thumbLength && rows.find((r) => r.file_size === meta.thumbLength));
        if (pick) fileName = pick.file_name;
      }
    } finally { hl.close(); }
  } catch {}
  if (!fileName && existsSync(attachDir)) {
    const want = meta.thumbLength ? meta.thumbLength + 31 : null;
    if (want) {
      const hit = readdirSync(attachDir).filter((f) => f.endsWith("_t.dat")).find((f) => statSync(join(attachDir, f)).size === want);
      if (hit) fileName = hit.replace(/_t\.dat$/, ".dat");
    }
  }
  if (!fileName) return null;
  const full = join(attachDir, fileName);
  const thumb = join(attachDir, fileName.replace(/\.dat$/, "_t.dat"));
  if (prefer !== "thumb" && existsSync(full)) return { datPath: full, kind: "full", fileName, attachDir };
  if (existsSync(thumb)) return { datPath: thumb, kind: "thumb", fileName: fileName.replace(/\.dat$/, "_t.dat"), attachDir };
  if (existsSync(full)) return { datPath: full, kind: "full", fileName, attachDir };
  return null;
}

// Newest-first image messages of a conversation (or all conversations when conversation is null).
export function findImageMessages(reader, { conversation = null } = {}) {
  const res = reader.readRecent({ conversation, limit: 300 });
  if (res.note) return { messages: [], note: res.note };
  return { messages: res.messages.filter((m) => m.type === 3 || m.kind === "image").reverse() };
}

export class WechatImages {
  constructor(store, { privateDir, outDir } = {}) {
    this.store = store;
    this.privateDir = privateDir || store.opt.privateDir;
    this.keyFile = join(this.privateDir, "image_key.json");
    this.outDir = outDir || defaultImageOutDir(this.privateDir);
    this.tmpDir = join(this.privateDir, "tmp");
  }

  readKeyFile() {
    try { return JSON.parse(readFileSync(this.keyFile, "utf8")); } catch { return null; }
  }

  keyStatus() {
    const j = this.readKeyFile();
    return { present: !!(j && j.image_aes_key), xorKey: j?.image_xor_key ?? null, updatedAt: j?.updated_at || null, keyFile: this.keyFile };
  }

  resolveXorKey() {
    try {
      const attachRoot = join(dirname(this.store.opt.dbStorage || ""), "msg", "attach");
      const k = detectXorKey(attachRoot);
      if (k != null) return k;
    } catch {}
    return 0x77;
  }

  loadKeys() {
    const j = this.readKeyFile();
    if (!j || !/^[0-9a-f]{32}$/i.test(j.image_aes_key || "")) return null;
    return { aesKey: Buffer.from(j.image_aes_key, "hex"), xorKey: Number.isInteger(j.image_xor_key) ? j.image_xor_key : this.resolveXorKey() };
  }

  saveKey(hex, xorKey) {
    mkdirSync(this.privateDir, { recursive: true });
    writeFileSync(this.keyFile, JSON.stringify({ image_aes_key: hex, ...(Number.isInteger(xorKey) ? { image_xor_key: xorKey } : {}), updated_at: new Date().toISOString() }));
  }

  // Decrypts one message's image (full .dat preferred; falls back to the thumbnail).
  decryptMessage(msg, { prefer = "full", outDir } = {}) {
    const keys = this.loadKeys();
    if (!keys) return { ok: false, code: "WECHAT_IMAGE_KEY_MISSING", error: "WeChat image key is not available yet", hint: "probe WeChat memory (read_wechat_image with probe) after viewing any image in WeChat" };
    const file = resolveImageFile(this.store, msg, { prefer });
    if (!file) return { ok: false, code: "WECHAT_IMAGE_NOT_DOWNLOADED", error: "image file is not downloaded locally yet" };
    let outBuf, ext;
    try {
      const { plain } = decryptDatBuffer(readFileSync(file.datPath), keys.aesKey, keys.xorKey);
      const fmt = detectImageFormat(plain);
      if (fmt === "wxgf") { outBuf = decodeWxgfToJpeg(plain, { tmpDir: this.tmpDir }); ext = "jpg"; }
      else if (["jpg", "png", "gif", "webp"].includes(fmt)) { outBuf = plain; ext = fmt; }
      else throw new Error("key invalid");
    } catch (e) {
      const invalid = /key invalid|unsupported \.dat|invalid V2/i.test(e.message);
      return { ok: false, code: invalid ? "WECHAT_IMAGE_KEY_INVALID" : "WECHAT_IMAGE_DECODE_FAILED", error: e.message, hint: invalid ? "WeChat may have restarted and rotated the image key; probe memory again" : undefined };
    }
    const dir = outDir || this.outDir;
    mkdirSync(dir, { recursive: true });
    const stamp = String(msg.date || "").replace(/[-: ]/g, "").slice(0, 12);
    const name = `${sanitizeName(msg.conversation)}_${stamp}_${sanitizeName(msg.author)}${file.kind === "thumb" ? "_thumb" : ""}.${ext}`;
    const path = join(dir, name);
    writeFileSync(path, outBuf);
    const dim = readImageSize(outBuf);
    return { ok: true, path, format: ext, width: dim?.width ?? null, height: dim?.height ?? null, bytes: outBuf.length, kind: file.kind, fileName: file.fileName,
      message: { conversation: msg.conversation, author: msg.author, date: msg.date, localId: msg.localId } };
  }
}
