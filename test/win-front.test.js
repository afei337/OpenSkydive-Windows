import { test } from "node:test";
import assert from "node:assert/strict";
import { WinFrontSession, parseKeyWin } from "../src/executor/win-front.js";

test("Windows key specs map to virtual keys, modifiers and extended flags", () => {
  assert.deepEqual(parseKeyWin("Return"), [{ vk: 0x0D, ext: false }]);
  assert.deepEqual(parseKeyWin("ctrl+a"), [{ vk: 0x11, ext: false }, { vk: 0x41, ext: false }]);
  assert.deepEqual(parseKeyWin("ctrl+shift+Tab"), [{ vk: 0x11, ext: false }, { vk: 0x10, ext: false }, { vk: 0x09, ext: false }]);
  assert.deepEqual(parseKeyWin("A"), [{ vk: 0x10, ext: false }, { vk: 0x41, ext: false }]);
  assert.deepEqual(parseKeyWin("Up"), [{ vk: 0x26, ext: true }]);
  assert.deepEqual(parseKeyWin("Escape"), [{ vk: 0x1B, ext: false }]);
  assert.throws(() => parseKeyWin("hyper+x"), /unknown modifier/);
  assert.throws(() => parseKeyWin("你"), /unknown key/);
});

const WIN = { id: 77, x: 100, y: 200, width: 400, height: 300 };
const SIZE = { width: 800, height: 600 };

function fakeWorker(rect = { x: WIN.x, y: WIN.y, width: WIN.width, height: WIN.height }, over = {}) {
  const jobs = [];
  const worker = {
    ask: async (job) => {
      jobs.push(job);
      if (job.cmd === "begin") return { ok: true, rect };
      return over[job.cmd] ?? { ok: true, result: "ok" };
    },
    close: () => jobs.push(["close"]),
  };
  return { worker, jobs };
}

test("clicks land in screen pixels of the window in front, text is pasted, keys are sent, then end restores", async () => {
  const { worker, jobs } = fakeWorker();
  const s = new WinFrontSession("WeChat", { size: SIZE, window: WIN, deps: { worker } });
  await s.start();
  await s.click([100, 50]);
  await s.type("你好");
  await s.key("ctrl+a");
  await s.end();
  assert.deepEqual(jobs, [
    { cmd: "begin", hwnd: 77 },
    { cmd: "click", x: 150, y: 225 },
    { cmd: "type", text: "你好" },
    { cmd: "key", vks: [0x11, 0x41], ext: [false, false] },
    { cmd: "end" },
    ["close"],
  ]);
});

test("a window that moved or resized since the screenshot refuses before anything is sent", async () => {
  const { worker, jobs } = fakeWorker({ x: 160, y: 200, width: 400, height: 300 });
  const s = new WinFrontSession("WeChat", { size: SIZE, window: WIN, deps: { worker } });
  await assert.rejects(s.start(), /not the one the last screenshot shows/);
  assert.equal(jobs.filter((j) => j.cmd === "click" || j.cmd === "type" || j.cmd === "key").length, 0);
  assert.equal(jobs.at(-2).cmd, "end");
});

test("front lost and covered points say nothing was sent", async () => {
  const { worker } = fakeWorker(undefined, {
    click: { ok: false, result: "not-on-window" },
    type: { ok: true, result: "front-lost" },
    key: { ok: true, result: "front-lost" },
  });
  const s = new WinFrontSession("WeChat", { size: SIZE, window: WIN, deps: { worker } });
  await s.start();
  await assert.rejects(s.click([1, 1]), /not on a WeChat window \(another window covers it\); nothing was clicked/);
  await assert.rejects(s.type("x"), /another app took the front before the text; it was not sent/);
  await assert.rejects(s.key("Return"), /another app took the front before the key Return; it was not sent/);
});

test("a missing window refuses to start and a failed start closes the worker", async () => {
  const s = new WinFrontSession("WeChat", { size: SIZE, window: { id: 0 }, deps: { worker: fakeWorker().worker } });
  await assert.rejects(s.start(), /no window of WeChat/);
  const { worker, jobs } = fakeWorker();
  worker.ask = async () => ({ ok: false, error: "the window did not come to the front" });
  const s2 = new WinFrontSession("WeChat", { size: SIZE, window: WIN, deps: { worker } });
  await assert.rejects(s2.start(), /did not come to the front; nothing was sent/);
  assert.deepEqual(jobs, [["close"]]);
});
