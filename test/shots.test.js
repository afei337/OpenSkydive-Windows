// Planner screenshots kept under a hosted model's request cap (src/agent/shots.js), and model
// requests that got no answer at all (src/agent/chat.js netCause and retries).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Shots, encodeShot, quotesPixels, SHOT_WIDTH } from "../src/agent/shots.js";
import { ChatBrain, netCause } from "../src/agent/chat.js";
import { imageSize } from "../src/vision/grounding.js";
import { encodePng } from "../src/executor/native/png.js";

// A PNG header is all imageSize reads: width and height in IHDR.
function pngHeader(width, height, bytes = 1024 * 1024) {
  const b = Buffer.alloc(bytes);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
const fakeEncode = (png, width) => Promise.resolve(pngHeader(width, Math.round((imageSize(png).height * width) / imageSize(png).width), 1000));

test("a wide frame reaches the model at SHOT_WIDTH, and its pixels map back to the full frame", async () => {
  const shots = new Shots({ encode: fakeEncode });
  const out = await shots.fit("System Settings", pngHeader(2560, 1600));
  assert.equal(imageSize(out).width, SHOT_WIDTH);
  assert.ok(out.length < 2000);
  assert.deepEqual(shots.toFrame("click", { app: "system settings", x: 640, y: 45 }), { app: "system settings", x: 1280, y: 90 });
  assert.deepEqual(shots.toFrame("click", { app: "System Settings", element: 7 }), { app: "System Settings", element: 7 }, "indices are not pixels");
  assert.deepEqual(shots.toFrame("draw", { app: "System Settings", lines: [[[10, 20], [30, 40]]] }).lines, [[[20, 40], [60, 80]]]);
  assert.deepEqual(shots.toFrame("click", { app: "Notes", x: 5, y: 5 }), { app: "Notes", x: 5, y: 5 }, "another app keeps its pixels");
});

test("a small frame is sent as it is; a frame whose pixels the text quotes keeps its size", async () => {
  const shots = new Shots({ encode: fakeEncode });
  const small = pngHeader(800, 600, 1000);
  assert.equal(await shots.fit("Calculator", small), small);
  assert.deepEqual(shots.toFrame("click", { app: "Calculator", x: 5, y: 6 }), { app: "Calculator", x: 5, y: 6 });
  const out = await shots.fit("Game", pngHeader(2400, 1800), { keepSize: true });
  assert.equal(imageSize(out).width, 2400, "re-encoded only");
  assert.deepEqual(shots.toFrame("click", { app: "Game", x: 100, y: 100 }), { app: "Game", x: 100, y: 100 });
  assert.equal(quotesPixels("Screen text (on-device OCR of a 2400x1800 frame; asked for). One line"), true);
  assert.equal(quotesPixels("0 standard window Calculator"), false);
});

test("an encoder failure sends the frame unchanged at scale 1", async () => {
  const shots = new Shots({ encode: () => Promise.reject(new Error("no sips")) });
  const png = pngHeader(2560, 1600);
  assert.equal(await shots.fit("Safari", png), png);
  assert.deepEqual(shots.toFrame("click", { app: "Safari", x: 3, y: 4 }), { app: "Safari", x: 3, y: 4 });
});

test("macOS: sips turns a wide PNG into a SHOT_WIDTH JPEG", { skip: process.platform !== "darwin" }, async () => {
  const w = 2000, h = 50;
  const png = encodePng({ width: w, height: h, data: Buffer.alloc(w * h * 4, 200) });
  const out = await encodeShot(png, SHOT_WIDTH);
  assert.deepEqual([imageSize(out).mime, imageSize(out).width], ["image/jpeg", SHOT_WIDTH]);
});

test("a dropped connection is retried and the turn completes", async () => {
  let n = 0;
  const srv = createServer((req, res) => {
    req.resume();
    if (++n === 1) { req.socket.destroy(); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const retries = [];
  const brain = new ChatBrain({ name: "cloud", baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, model: "m" });
  const r = await brain.turn({ messages: [], tools: [], onRetry: (x) => retries.push(x) });
  srv.closeAllConnections?.();
  srv.close();
  assert.equal(r.text, "ok");
  assert.equal(n, 2);
  assert.equal(retries.length, 1);
  assert.equal(retries[0].status, 0);
  assert.ok(retries[0].error, "the retry names the network cause");
});

test("a refused connection fails at once, naming the cause", async () => {
  const srv = createServer();
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const port = srv.address().port;
  await new Promise((ok) => srv.close(ok)); // nothing listens on this port now
  const t0 = Date.now();
  const brain = new ChatBrain({ name: "local", baseUrl: `http://127.0.0.1:${port}/v1`, model: "m" });
  await assert.rejects(brain.turn({ messages: [], tools: [] }), /local \(http:\/\/127\.0\.0\.1:\d+\/v1\) unreachable: fetch failed \(ECONNREFUSED/);
  assert.ok(Date.now() - t0 < 1500, "no backoff for a port nobody listens on");
});

test("netCause reads undici's cause", () => {
  const e = new TypeError("fetch failed");
  e.cause = Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" });
  assert.equal(netCause(e), "UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error");
  assert.equal(netCause(new Error("plain")), "plain");
});
