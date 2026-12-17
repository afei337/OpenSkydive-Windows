// SQLCipher 4 / WCDB page decryption and WAL replay (read-only, local).
// Page layout: 4096 bytes = ciphertext + 80-byte reserve (16-byte IV + 64-byte HMAC-SHA512).
// The first 16 bytes of page 1 are the salt; page 1 ciphertext starts at offset 16.
// Known limitation (same as the reference tool): WAL frame rolling checksums are not verified;
// page HMACs, WAL salts and committed-frame boundaries are verified.
import { createDecipheriv, createHmac, pbkdf2Sync, timingSafeEqual } from "node:crypto";
import { openSync, readSync, closeSync, statSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export const PAGE_SIZE = 4096;
const SALT_SIZE = 16;
const RESERVE_SIZE = 80;
const IV_SIZE = 16;
const HMAC_SIZE = 64;
const CONTENT_END = PAGE_SIZE - RESERVE_SIZE; // 4016
const HMAC_START = PAGE_SIZE - HMAC_SIZE; // 4032
const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");

export function deriveHmacKey(key, salt) {
  const macSalt = Buffer.alloc(SALT_SIZE);
  for (let i = 0; i < SALT_SIZE; i++) macSalt[i] = salt[i] ^ 0x3a;
  return pbkdf2Sync(key, macSalt, 2, 32, "sha512");
}

export function pageHmac(page, pageNo, hmacKey) {
  const start = pageNo === 1 ? SALT_SIZE : 0;
  const h = createHmac("sha512", hmacKey);
  h.update(page.subarray(start, HMAC_START)); // ciphertext + IV
  const no = Buffer.alloc(4);
  no.writeUInt32LE(pageNo >>> 0, 0);
  h.update(no);
  return h.digest();
}

export function verifyPage(page, pageNo, hmacKey) {
  if (!page || page.length < PAGE_SIZE) return false;
  const want = page.subarray(HMAC_START, PAGE_SIZE);
  const got = pageHmac(page, pageNo, hmacKey);
  return want.length === got.length && timingSafeEqual(want, got);
}

// Returns the plaintext 4096-byte page; throws when the page HMAC does not match.
export function decryptPage(page, pageNo, key, hmacKey) {
  if (!verifyPage(page, pageNo, hmacKey)) throw new Error(`wechat page authentication failed: page ${pageNo}`);
  const start = pageNo === 1 ? SALT_SIZE : 0;
  const iv = page.subarray(CONTENT_END, CONTENT_END + IV_SIZE);
  const d = createDecipheriv("aes-256-cbc", key, iv);
  d.setAutoPadding(false);
  const dec = Buffer.concat([d.update(page.subarray(start, CONTENT_END)), d.final()]);
  const out = Buffer.alloc(PAGE_SIZE);
  if (pageNo === 1) {
    SQLITE_HEADER.copy(out, 0);
    dec.copy(out, SALT_SIZE); // 4000 bytes
  } else {
    dec.copy(out, 0); // 4016 bytes; reserve stays zeroed
  }
  return out;
}

const read32 = (b, o) => b.readUInt32BE(o);

// WAL checksum step used for the 32-byte header (and frame checksums per SQLite spec).
function walChecksum(buf, offset, length, little, state) {
  let [s0, s1] = state;
  for (let i = offset; i < offset + length; i += 8) {
    const a = little ? buf.readUInt32LE(i) : buf.readUInt32BE(i);
    const c = little ? buf.readUInt32LE(i + 4) : buf.readUInt32BE(i + 4);
    s0 = (s0 + a + s1) >>> 0;
    s1 = (s1 + c + s0) >>> 0;
  }
  return [s0, s1];
}

// Parses a WCDB/SQLite WAL buffer. Returns committed frames only (pageNo + encrypted page).
export function parseWal(wal) {
  const empty = { valid: false, frames: [], committed: 0, dbSize: 0 };
  if (!wal || wal.length < 32) return empty;
  const magic = read32(wal, 0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return empty;
  if (read32(wal, 8) !== PAGE_SIZE) throw new Error("unsupported WAL page size");
  const little = magic === 0x377f0682;
  const [h0, h1] = walChecksum(wal, 0, 24, little, [0, 0]);
  if (h0 !== read32(wal, 24) || h1 !== read32(wal, 28)) throw new Error("WAL header checksum failed");
  const headerSalt1 = read32(wal, 16), headerSalt2 = read32(wal, 20);
  const all = [];
  let commitIndex = -1, dbSize = 0;
  let salt1 = null, salt2 = null; // current generation = first frame's salt (WCDB header salt may differ)
  for (let off = 32; off + 8 + PAGE_SIZE <= wal.length; off += 24 + PAGE_SIZE) {
    const pageNo = read32(wal, off);
    if (pageNo === 0) break;
    const s1 = read32(wal, off + 8), s2 = read32(wal, off + 12);
    if (salt1 === null) { salt1 = s1; salt2 = s2; }
    else if (s1 !== salt1 || s2 !== salt2) break; // stale frames from another generation
    const commit = read32(wal, off + 4);
    all.push({ pageNo, page: wal.subarray(off + 24, off + 24 + PAGE_SIZE) });
    if (commit !== 0) { commitIndex = all.length - 1; dbSize = commit; }
  }
  if (commitIndex < 0) return { ...empty, valid: true };
  return { valid: true, frames: all.slice(0, commitIndex + 1), committed: commitIndex + 1, dbSize, scanned: all.length,
    headerSaltMatched: salt1 === headerSalt1 && salt2 === headerSalt2 };
}

const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const pause = (ms) => Atomics.wait(sleepCell, 0, 0, ms);

// Reads a file that another process (WeChat) keeps open, retrying until size+mtime are stable.
export function readStable(filePath, attempts = 5) {
  if (!existsSync(filePath)) return null;
  for (let i = 0; i < attempts; i++) {
    let fd;
    try {
      const before = statSync(filePath);
      fd = openSync(filePath, "r");
      const size = before.size;
      const buf = Buffer.alloc(size);
      let got = 0;
      while (got < size) {
        const n = readSync(fd, buf, got, size - got, got);
        if (n <= 0) break;
        got += n;
      }
      closeSync(fd); fd = null;
      const after = statSync(filePath);
      if (got === size && after.size === before.size && after.mtimeMs === before.mtimeMs) return buf;
    } catch (e) {
      if (fd !== null && fd !== undefined) try { closeSync(fd); } catch {}
      if (e.code === "ENOENT") return null;
      throw e;
    }
    pause(25);
  }
  throw new Error(`could not capture a stable snapshot of ${filePath}`);
}

// Decrypts a DB (and replays its committed WAL frames) into `outPath`. Returns metadata only.
export function decryptSnapshot({ dbPath, walPath, keyHex, outPath, ignoreWal = false }) {
  const db = readStable(dbPath);
  if (!db || db.length < PAGE_SIZE) throw new Error(`missing or empty database: ${dbPath}`);
  const key = Buffer.from(keyHex, "hex");
  if (key.length !== 32) throw new Error("wechat key must be 32 bytes");
  const salt = db.subarray(0, SALT_SIZE);
  const hmacKey = deriveHmacKey(key, salt);
  const pages = Math.ceil(db.length / PAGE_SIZE);
  let out = Buffer.alloc(pages * PAGE_SIZE);
  for (let i = 0; i < pages; i++) {
    let page = db.subarray(i * PAGE_SIZE, (i + 1) * PAGE_SIZE);
    if (page.length < PAGE_SIZE) page = Buffer.concat([page, Buffer.alloc(PAGE_SIZE - page.length)]);
    decryptPage(page, i + 1, key, hmacKey).copy(out, i * PAGE_SIZE);
  }
  const meta = { pages, walFrames: 0, walCommitted: 0, walScanned: 0, dbSize: pages, bytes: out.length };
  const wal = !ignoreWal && walPath ? readStable(walPath) : null;
  if (wal && wal.length >= 32) {
    const parsed = parseWal(wal);
    if (parsed.valid) {
      meta.walFrames = parsed.committed;
      meta.walScanned = parsed.scanned ?? parsed.committed;
      if (parsed.committed > 0) {
        const limit = Math.max(pages, parsed.dbSize || 0);
        if (limit * PAGE_SIZE > out.length) {
          const grown = Buffer.alloc(limit * PAGE_SIZE);
          out.copy(grown, 0);
          out = grown;
        }
        for (const f of parsed.frames) {
          const plain = decryptPage(f.page, f.pageNo, key, hmacKey);
          const at = (f.pageNo - 1) * PAGE_SIZE;
          if (at < 0 || at + PAGE_SIZE > out.length) throw new Error(`WAL page ${f.pageNo} out of range`);
          plain.copy(out, at);
        }
        if (parsed.dbSize > 0) out = out.subarray(0, parsed.dbSize * PAGE_SIZE);
        meta.dbSize = parsed.dbSize;
      }
    }
  }
  if (out.length >= 20) { out[18] = 1; out[19] = 1; } // rollback-journal header: plain read-only SQLite file
  meta.bytes = out.length;
  mkdirSync(dirname(outPath), { recursive: true });
  const tmp = outPath + ".tmp-" + process.pid;
  writeFileSync(tmp, out);
  try { renameSync(tmp, outPath); } catch { writeFileSync(outPath, out); }
  return meta;
}
