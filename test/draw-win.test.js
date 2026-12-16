import test from "node:test";
import assert from "node:assert/strict";
import { drawFront, sampleTargets, checkTargetsWin } from "../src/executor/pen-win.js";

const SIZE = { width: 800, height: 600 };
const WINDOW = { x: 0, y: 0, width: 800, height: 600, id: 42 };
const LINES = [
  [[10, 10], [20, 20], [30, 15]],
  [[40, 40], [50, 50]],
  [[60, 60], [70, 70]],
];
const total = (lines) => lines.reduce((n, l) => n + l.length - 1, 0);

function helper(overrides = {}) {
  const calls = [];
  const call = async (op, args) => {
    calls.push({ op, args });
    if (overrides[op]) return overrides[op](op, args, calls);
    if (op === "draw_begin") return { window: WINDOW };
    if (op === "draw_check") return { checked: args.points.length };
    if (op === "draw_chunk") return { segments: total(args.lines), regains: 0 };
    return { restored: true };
  };
  return { call, calls };
}

test("sampleTargets uses start, middle and end and caps at 240", () => {
  assert.deepEqual(sampleTargets(LINES), [[10, 10], [20, 20], [30, 15], [40, 40], [50, 50], [50, 50], [60, 60], [70, 70], [70, 70]]);
  assert.equal(sampleTargets(Array.from({ length: 100 }, () => [[0, 0], [1, 1]])).length, 240);
});

test("Windows draw begins, checks, chunks, and always restores", async () => {
  const h = helper();
  const res = await drawFront("mspaint.exe", LINES, { size: SIZE, window: WINDOW, call: h.call, chunk: 2 });
  assert.equal(res.segments, 4);
  assert.deepEqual(h.calls.map((c) => c.op), ["draw_begin", "draw_check", "draw_chunk", "draw_chunk", "draw_end"]);
  assert.deepEqual(h.calls.filter((c) => c.op === "draw_chunk").map((c) => c.args.lines.length), [2, 1]);
  assert.equal(h.calls[0].args.window, 42);
  assert.deepEqual(h.calls[0].args.size, SIZE);
});

test("Windows draw refuses a window whose screenshot shape does not match", async () => {
  const h = helper({ draw_begin: () => ({ window: { ...WINDOW, width: 400 } }) });
  await assert.rejects(drawFront("mspaint.exe", LINES, { size: SIZE, window: WINDOW, call: h.call }), /nothing drawn: the window in front/);
  assert.equal(h.calls.at(-1).op, "draw_end");
});

test("Windows draw refuses a different window id than the screenshot", async () => {
  const h = helper({ draw_begin: () => ({ window: { ...WINDOW, id: 99 } }) });
  await assert.rejects(drawFront("mspaint.exe", LINES, { size: SIZE, window: WINDOW, call: h.call }), /nothing drawn: the window in front/);
  assert.equal(h.calls.at(-1).op, "draw_end");
});

test("Windows draw stops between chunks and reports how much landed", async () => {
  const ctl = new AbortController();
  const h = helper({
    draw_chunk: (op, args) => {
      ctl.abort();
      return { segments: total(args.lines), regains: 0 };
    },
  });
  await assert.rejects(
    drawFront("mspaint.exe", LINES, { size: SIZE, window: WINDOW, call: h.call, signal: ctl.signal, chunk: 2 }),
    /interrupted after drawing 3 of 4 segment/,
  );
  assert.deepEqual(h.calls.map((c) => c.op), ["draw_begin", "draw_check", "draw_chunk", "draw_end"]);
});

test("Windows draw aborts before starting without calling the helper", async () => {
  const ctl = new AbortController();
  ctl.abort(new Error("stop now"));
  const h = helper();
  await assert.rejects(drawFront("mspaint.exe", LINES, { size: SIZE, window: WINDOW, call: h.call, signal: ctl.signal }), /stop now/);
  assert.equal(h.calls.length, 0);
});

test("Windows target check retries after activation", async () => {
  let n = 0;
  const calls = [];
  const call = async (op) => {
    calls.push(op);
    if (++n < 3) throw new Error("element not ready");
    return { checked: 1 };
  };
  const r = await checkTargetsWin([[1, 1]], call, { app: "mspaint.exe", windowId: 42, size: SIZE, tries: 3, gapMs: 0 });
  assert.deepEqual(r, { checked: 1 });
  assert.equal(calls.length, 3);
});

test("Windows target check refuses controls and still restores", async () => {
  const h = helper({ draw_check: () => { throw new Error("point [1, 2] is on button (OK), not on the canvas"); } });
  await assert.rejects(
    drawFront("mspaint.exe", LINES, { size: SIZE, window: WINDOW, call: h.call, checkTries: 1 }),
    /nothing drawn: point \[1, 2\] is on button/,
  );
  assert.equal(h.calls.at(-1).op, "draw_end");
});

test("Windows platform advertises drawing", async () => {
  const { win32 } = await import("../src/platform/index.js");
  assert.equal(win32.draw, true);
});
