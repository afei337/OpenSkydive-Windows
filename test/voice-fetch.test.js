import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeFor } from "../src/voice/catalog.js";
import { downloadFrom, tooSlow } from "../src/voice/fetch.js";

const BODY = Buffer.alloc(64 * 1024, 7);
const SHA = createHash("sha256").update(BODY).digest("hex");
const dest = () => join(mkdtempSync(join(tmpdir(), "osk-fetch-")), "a.bin");

/** /fast serves BODY at once, /slow trickles 1 KB every 50 ms, /stall sends headers only, anything else is 404. */
async function server() {
  const timers = new Set();
  const s = createServer((req, res) => {
    if (req.url === "/fast") return res.writeHead(200, { "content-length": BODY.length }).end(BODY);
    if (req.url === "/stall") return res.writeHead(200, { "content-length": BODY.length }).flushHeaders();
    if (req.url !== "/slow") return res.writeHead(404).end();
    res.writeHead(200, { "content-length": BODY.length });
    let at = 0;
    const t = setInterval(() => { if (at >= BODY.length) { clearInterval(t); return res.end(); } res.write(BODY.subarray(at, at += 1024)); }, 50);
    timers.add(t);
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${s.address().port}`;
  return { url, close: () => { for (const t of timers) clearInterval(t); s.closeAllConnections(); s.close(); } };
}

test("tooSlow: never in the first seconds; switches early when another source remains; gives up past an hour", () => {
  const mb = 1024 * 1024;
  assert.equal(tooSlow({ received: 10, total: 100 * mb, elapsedMs: 5000, more: true }), null);
  // 1 KB/s for a 128 MB model, as GitHub release assets measured from Hangzhou.
  assert.match(tooSlow({ received: 20 * 1024, total: 128 * mb, elapsedMs: 20000, more: true }), /too slow from here \(1 KB\/s/);
  assert.match(tooSlow({ received: 20 * 1024, total: 128 * mb, elapsedMs: 20000, more: false }), /too slow/);
  // 320 KB/s for 24 MB (registry.npmjs.org from Hangzhou): about a minute left, so it keeps going even with a mirror.
  assert.equal(tooSlow({ received: 6 * mb, total: 24 * mb, elapsedMs: 20000, more: true }), null);
  // 7 KB/s for the 630 KB VAD file: slow, but done within the hour on the last source.
  assert.equal(tooSlow({ received: 140 * 1024, total: 630 * 1024, elapsedMs: 20000, more: false }), null);
  assert.equal(tooSlow({ received: 140 * 1024, total: 630 * 1024, elapsedMs: 20000, more: true }), null); // about 70 s left
  // No content-length: judged by the rate alone.
  assert.match(tooSlow({ received: 5000, total: 0, elapsedMs: 20000, more: false }), /too slow/);
});

test("downloadFrom: a source that fails gives way to the next, with the same checksum", async () => {
  const srv = await server();
  try {
    const d = dest();
    const r = await downloadFrom([`${srv.url}/missing`, `${srv.url}/fast`], d, { sha256: SHA });
    assert.equal(r.url, `${srv.url}/fast`);
    assert.deepEqual(readFileSync(d), BODY);
    await assert.rejects(downloadFrom([`${srv.url}/missing`], dest(), { sha256: SHA }), /HTTP 404/);
  } finally { srv.close(); }
});

test("downloadFrom: a source too slow from here is dropped for the mirror; progress restarts at the mirror", async () => {
  const srv = await server();
  try {
    const d = dest();
    const seen = [];
    const r = await downloadFrom([`${srv.url}/slow`, `${srv.url}/fast`], d, { sha256: SHA, graceMs: 200, switchEtaMs: 100, onProgress: (n) => seen.push(n) });
    assert.equal(r.url, `${srv.url}/fast`);
    assert.deepEqual(readFileSync(d), BODY);
    assert.ok(seen.includes(BODY.length));
    assert.equal(existsSync(`${d}.part`), false);
  } finally { srv.close(); }
});

test("downloadFrom: a source that stops sending fails as stalled; a cancel still reads as a cancel", async () => {
  const srv = await server();
  try {
    await assert.rejects(downloadFrom([`${srv.url}/stall`], dest(), { sha256: SHA, stallMs: 200 }), /stalled/);
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 100);
    await assert.rejects(downloadFrom([`${srv.url}/slow`, `${srv.url}/fast`], dest(), { sha256: SHA, signal: abort.signal }), () => abort.signal.aborted);
  } finally { srv.close(); }
});

test("the npm runtime packages have the npmmirror copy as a second source", () => {
  const [wrapper, native] = runtimeFor("win32", "x64").packages;
  assert.deepEqual(native.mirrors, ["https://registry.npmmirror.com/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-2.0.4.tgz"]);
  assert.equal(wrapper.mirrors.length, 1);
});
