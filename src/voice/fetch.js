// Downloads an archive with progress and a sha256 check, then unpacks it with the system tar (bsdtar on
// macOS and on Windows 10 and later, both read .tar.bz2, .tar.gz and .zip). A download goes to a .part
// file first, so an interrupted one never looks installed. A file may have several sources (a mirror
// after the origin): the same checksum is checked whichever one served it.
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";

const GRACE_MS = 15000; // a source is judged on its speed only after this
const SWITCH_ETA_MS = 120000; // with another source left, one that needs longer than this is dropped
const GIVE_UP_ETA_MS = 3600000; // the last source is dropped only when it needs longer than this
const STALL_MS = 60000; // no bytes for this long: the source stalled

/**
 * Why a download is too slow to go on ({received, total, elapsedMs, more: another source remains}), or
 * null. GitHub release assets measured 1-7 KB/s from Hangzhou; registry.npmjs.org about 320 KB/s.
 */
export function tooSlow({ received, total, elapsedMs, more }, { graceMs = GRACE_MS, switchEtaMs = SWITCH_ETA_MS, giveUpEtaMs = GIVE_UP_ETA_MS } = {}) {
  if (elapsedMs < graceMs) return null;
  const rate = received / (elapsedMs / 1000); // bytes per second
  const etaMs = total > received ? ((total - received) / Math.max(rate, 1)) * 1000 : rate < 1024 ? Infinity : 0;
  if (etaMs <= (more ? switchEtaMs : giveUpEtaMs)) return null;
  const left = Number.isFinite(etaMs) ? `, about ${etaMs >= 3600000 ? `${Math.round(etaMs / 3600000)} h` : `${Math.ceil(etaMs / 60000)} min`} left` : "";
  return `too slow from here (${Math.round(rate / 1024)} KB/s${left})`;
}

/**
 * Saves the file from the first of `urls` that delivers it: a source that fails, stalls or is too slow
 * (tooSlow) gives way to the next. Resolves { bytes, sha256, url }; rejects with every source's error,
 * or at once on a cancel (`signal`). Options as download(), plus tooSlow's thresholds and stallMs.
 */
export async function downloadFrom(urls, dest, opts = {}) {
  const errors = [];
  for (const [i, url] of urls.entries()) {
    try {
      return { ...(await download(url, dest, { ...opts, more: i < urls.length - 1 })), url };
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      errors.push(`${host(url)}: ${e.message}`);
    }
  }
  throw new Error(errors.join("; "));
}

const host = (url) => { try { return new URL(url).host; } catch { return url; } };

/**
 * Saves `url` to `dest`. onProgress(received, total) as bytes arrive. `sha256` (hex) or `sha512`
 * (base64, as npm's integrity) is checked; a mismatch rejects and leaves nothing behind. A source that
 * stalls (stallMs) or is too slow (tooSlow, `more` when another source remains) rejects too.
 */
export async function download(url, dest, opts = {}) {
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let lastErr = null;
  // A local network can drop a long download (the GitHub release asset measured 1-7 KB/s in
  // Hangzhou): retry a transient/stalled transfer up to 4 times and resume with HTTP Range.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await downloadAttempt(url, dest, part, attempt > 0, opts);
    } catch (e) {
      lastErr = e;
      const msg = e?.message ?? "";
      if (opts.signal?.aborted) { rmSync(part, { force: true }); throw e; }
      if (/^checksum mismatch|HTTP \d|too slow/.test(msg) || attempt === 3) break;
    }
  }
  rmSync(part, { force: true });
  throw lastErr;
}

async function downloadAttempt(url, dest, part, resume, { sha256, sha512, onProgress = () => {}, signal, more = false, stallMs = STALL_MS, ...limits } = {}) {
  const ctl = new AbortController();
  let why = null;
  const stop = (reason) => { why ??= reason; ctl.abort(); };
  const cancel = () => ctl.abort();
  if (signal?.aborted) throw signal.reason ?? new Error("aborted");
  signal?.addEventListener("abort", cancel, { once: true });
  let stall = setTimeout(() => stop("stalled"), stallMs);
  const started = Date.now();
  let hash = createHash(sha512 ? "sha512" : "sha256");
  let received = 0;
  let offset = 0;
  if (resume && existsSync(part)) {
    offset = statSync(part).size;
    if (offset > 0) { hash.update(readFileSync(part)); received = offset; }
  } else {
    rmSync(part, { force: true });
  }
  let out = null;
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: "follow", ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}) });
    let append = offset > 0 && res.status === 206;
    if (offset > 0 && !append && res.ok) {
      // The source ignored Range: start this file over.
      offset = 0; received = 0; hash = createHash(sha512 ? "sha512" : "sha256");
    }
    if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length")) || 0;
    const total = len ? len + (append ? offset : 0) : 0;
    out = createWriteStream(part, { flags: append ? "a" : "w" });
    out.on("error", (e) => { if (!out.destroyed) stop(e.message); }); // a write still pending when a failure destroys it errs too
    for await (const chunk of res.body) {
      clearTimeout(stall);
      stall = setTimeout(() => stop("stalled"), stallMs);
      hash.update(chunk);
      received += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
      onProgress(received, total);
      const slow = tooSlow({ received: received - (append ? offset : 0), total: len, elapsedMs: Date.now() - started, more }, limits);
      if (slow) stop(slow);
      if (why) throw new Error(why);
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
  } catch (e) {
    out?.destroy();
    if (signal?.aborted || /^too slow/.test(why ?? "")) rmSync(part, { force: true });
    throw why && !signal?.aborted ? new Error(why) : e;
  } finally {
    clearTimeout(stall);
    signal?.removeEventListener("abort", cancel);
  }
  const digest = sha512 ? hash.digest("base64") : hash.digest("hex");
  const want = sha512 ?? sha256?.toLowerCase();
  if (want && digest !== want) {
    rmSync(part, { force: true });
    throw new Error(`checksum mismatch: expected ${want}, got ${digest}`);
  }
  renameSync(part, dest);
  return { bytes: received, sha256: digest };
}
/** Unpacks `archive` into `dir` (created); `strip` drops that many leading folders (npm's "package/"). */
export function extract(archive, dir, strip = 0) {
  mkdirSync(dir, { recursive: true });
  return new Promise((resolve, reject) => {
    // Windows: its own bsdtar, not a GNU tar from Git that reads "C:" as a remote host.
    const tar = process.platform === "win32" ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
    const p = spawn(tar, ["-xf", archive, "-C", dir, ...(strip ? [`--strip-components=${strip}`] : [])], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let err = "";
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`unpacking failed: ${err.trim() || `tar exited ${code}`}`))));
  });
}
