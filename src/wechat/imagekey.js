// Automatic image-key recovery: scans Weixin.exe memory (read-only) for the 16-byte V2 .dat AES
// key, using real V2 thumbnails as oracles. Runs only when the stored key is missing or rotated.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { listThumbFiles, decryptDatBuffer, detectImageFormat } from "./images.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

// Picks recent V2 thumbnails as oracles; prefers distinct first ciphertext blocks.
export function collectImageOracles(store, max = 3) {
  if (!store.opt.dbStorage) return [];
  const attachRoot = join(dirname(store.opt.dbStorage), "msg", "attach");
  const files = listThumbFiles(attachRoot).map((f) => { let m = 0; try { m = statSync(f).mtimeMs; } catch {} return { f, m }; })
    .sort((a, b) => b.m - a.m);
  const out = [], seen = new Set();
  for (const { f } of files) {
    try {
      const head = readFileSync(f, { flag: "r" }).subarray(0, 32);
      if (head.subarray(0, 6).toString("hex") !== "070856320807") continue;
      const ct0 = head.subarray(15, 31).toString("hex");
      if (seen.has(ct0)) continue;
      seen.add(ct0); out.push(f);
      if (out.length >= max) break;
    } catch {}
  }
  return out;
}

// Runs the C# memory scanner (compiled on demand) and saves a verified key into image_key.json.
const runPs = (args, timeoutMs) => new Promise((resolve) => {
  execFile("powershell.exe", args, { encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    (err, stdout, stderr) => resolve(`${stdout || ""}\n${stderr || ""}${err && !stdout ? err.message : ""}`));
});

export async function probeImageKey({ store, images, timeoutMs = 120000 } = {}) {
  if (process.platform !== "win32") return { ok: false, code: "WECHAT_IMAGE_KEY_UNSUPPORTED", error: "image key probing is Windows-only" };
  const oracles = collectImageOracles(store);
  if (!oracles.length) return { ok: false, code: "WECHAT_IMAGE_ORACLE_MISSING", error: "no V2 thumbnail .dat found to verify an image key" };
  const script = join(ROOT, "scripts", "wechat-image-key.ps1");
  if (!existsSync(script)) return { ok: false, code: "WECHAT_IMAGE_PROBE_MISSING", error: "scripts/wechat-image-key.ps1 not found" };
  const run = async (filter) => {
    const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, images.privateDir, "all", "1", "all", filter, ...oracles];
    const out = await runPs(args, timeoutMs);
    const m = out.match(/FOUND(?:16)?\s+([0-9a-f]{32})/i);
    return m ? m[1].toLowerCase() : null;
  };
  let hex = await run("ascii");
  if (!hex) hex = await run("utf16");
  if (!hex) {
    return { ok: false, code: "WECHAT_IMAGE_KEY_NOT_FOUND", error: "WeChat image key is not in Weixin.exe memory",
      hint: "在微信里打开任意一张图片（查看器或聊天中的图片）一次，让密钥载入内存，然后重试" };
  }
  const xorKey = images.resolveXorKey();
  try {
    const { plain } = decryptDatBuffer(readFileSync(oracles[0]), Buffer.from(hex, "hex"), xorKey);
    if (!["jpg", "png", "gif", "webp"].includes(detectImageFormat(plain))) throw new Error("candidate key failed the thumbnail oracle");
  } catch (e) {
    return { ok: false, code: "WECHAT_IMAGE_KEY_REJECTED", error: e.message };
  }
  images.saveKey(hex, xorKey);
  return { ok: true, xorKey, oracle: basename(oracles[0]) };
}
