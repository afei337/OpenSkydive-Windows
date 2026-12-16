import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine, DEFAULT_TYPE_CHUNK_SIZE } from "../src/engine.js";

function makeExecutor({ onType, onScroll, onStrokes, axDelayMs = 0, frameDelayMs = 0 } = {}) {
  const log = [];
  let axCalls = 0;
  let frameCalls = 0;
  const wait = (ms) => (ms ? new Promise((ok) => setTimeout(ok, ms)) : Promise.resolve());
  return {
    log,
    get axCalls() { return axCalls; },
    get frameCalls() { return frameCalls; },
    async ax() { axCalls++; await wait(axDelayMs); return "0 window App"; },
    async frame() { frameCalls++; await wait(frameDelayMs); return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1, 0, 1, 0, 0, 0, 0]); },
    lastSize() { return { width: 256, height: 256 }; },
    async hash() { return "h"; },
    async click(app, target) { log.push(["click", target]); },
    async key(app, key) { log.push(["key", key]); },
    async type(app, text) { log.push(["type", text]); await onType?.(text, log); },
    async scroll(app, target, dir, pages) { log.push(["scroll", target, dir, pages]); await onScroll?.(pages, log); },
    async strokes(app, lines) {
      log.push(["strokes", lines]);
      await onStrokes?.(lines, log);
      return String(lines.reduce((n, l) => n + l.length - 1, 0));
    },
  };
}

test("long type without abort splits into chunks and returns one logical ok", async () => {
  const x = makeExecutor();
  const engine = new Engine(x, null);
  const text = "Hello world! This is a long sentence meant to span several typing chunks cleanly.";
  const stepsSeen = [];
  const res = await engine.plan({ app: "Notes", steps: [{ type: text }] }, { onStep: (s) => stepsSeen.push(s) });
  assert.equal(res.ok, true);
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].note, "typed");
  assert.equal(stepsSeen.length, 1, "one logical onStep event");
  const chunks = x.log.filter(([op]) => op === "type").map(([, s]) => s);
  assert.equal(chunks.length, Math.ceil(text.length / DEFAULT_TYPE_CHUNK_SIZE));
  assert.equal(chunks.join(""), text);
  assert.equal(x.axCalls, 1);
});

test("abort during a long type fails with exact landed count and preview, and skips post-plan AX", async () => {
  const ctl = new AbortController();
  const x = makeExecutor({
    onType: () => ctl.abort(new Error("steered")),
    axDelayMs: 5000,
    frameDelayMs: 5000,
  });
  const engine = new Engine(x, null, { typeChunkSize: 12 });
  const text = "Hello world! " + "x".repeat(67);
  const t0 = Date.now();
  const res = await engine.plan({ app: "Notes", steps: [{ type: text }], screenshot: true }, { signal: ctl.signal });
  assert.ok(Date.now() - t0 < 500, "did not wait for slow post-plan AX or screenshot");
  assert.equal(res.ok, false);
  assert.equal(res.failed.aborted, true);
  assert.equal(res.failed.error, 'interrupted after typing 12 of 80 characters ("Hello world!")');
  assert.deepEqual(x.log, [["type", "Hello world!"]]);
  assert.equal(x.axCalls, 0);
  assert.equal(x.frameCalls, 0);
  assert.equal(res.state, "");
  assert.equal(res.image, null);
});

test("long type never splits surrogate pairs and truncates long landed previews", async () => {
  const ctl = new AbortController();
  let calls = 0;
  const x = makeExecutor({
    onType: () => { if (++calls === 4) ctl.abort(new Error("stopped")); },
  });
  const engine = new Engine(x, null, { typeChunkSize: 12 });
  const emoji = "🎉".repeat(60);
  const res = await engine.plan({ app: "Notes", steps: [{ type: emoji }] }, { signal: ctl.signal });
  assert.equal(res.ok, false);
  assert.equal(res.failed.aborted, true);
  assert.equal(res.failed.error, `interrupted after typing 48 of 60 characters ("${"🎉".repeat(18)}…${"🎉".repeat(18)}")`);
  const landed = x.log.map(([, s]) => s).join("");
  assert.equal(Array.from(landed).length, 48);
});

test("abort between steps still stops before the next step runs", async () => {
  const ctl = new AbortController();
  const x = makeExecutor();
  const origClick = x.click.bind(x);
  x.click = async (app, t) => { await origClick(app, t); ctl.abort(new Error("steered")); };
  const engine = new Engine(x, null);
  const res = await engine.plan({ app: "Notes", steps: [{ click: 1 }, { type: "never typed" }] }, { signal: ctl.signal });
  assert.equal(res.ok, false);
  assert.equal(res.failed.i, 1);
  assert.equal(res.failed.aborted, true);
  assert.equal(res.failed.error, "steered");
  assert.deepEqual(x.log, [["click", 1]]);
  assert.equal(x.axCalls, 0);
});

test("multi-page scroll reports partial pages on abort and completes normally without abort", async () => {
  const ctl = new AbortController();
  let calls = 0;
  const x = makeExecutor({ onScroll: () => { if (++calls === 2) ctl.abort(new Error("steered")); } });
  const engine = new Engine(x, null);
  const aborted = await engine.plan({ app: "Notes", steps: [{ scroll: { target: 5, direction: "down", pages: 4 } }] }, { signal: ctl.signal });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.failed.aborted, true);
  assert.equal(aborted.failed.error, "interrupted after scrolling 2 of 4 pages down");

  const x2 = makeExecutor();
  const ok = await new Engine(x2, null).plan({ app: "Notes", steps: [{ scroll: { target: 5, direction: "down", pages: 2.5 } }] });
  assert.equal(ok.ok, true);
  assert.deepEqual(x2.log, [["scroll", 5, "down", 1], ["scroll", 5, "down", 1], ["scroll", 5, "down", 0.5]]);
});

test("multi-polyline strokes report partial segments on abort", async () => {
  const ctl = new AbortController();
  const x = makeExecutor({ onStrokes: () => ctl.abort(new Error("stopped")) });
  const lines = [[[0, 0], [10, 10], [20, 20]], [[30, 30], [40, 40], [50, 50]]];
  const res = await new Engine(x, null).plan({ app: "Freeform", steps: [{ strokes: lines }] }, { signal: ctl.signal });
  assert.equal(res.ok, false);
  assert.equal(res.failed.aborted, true);
  assert.equal(res.failed.error, "interrupted after drawing 2 of 4 segment(s)");
});

test("locate_click honours AbortSignal while vision call is in flight", async () => {
  const ctl = new AbortController();
  let seenSignal = null;
  let timer;
  const vision = {
    locate(_buf, _desc, opts) {
      seenSignal = opts?.signal ?? null;
      return new Promise((ok) => { timer = setTimeout(() => ok({ point: [10, 20], size: { width: 256, height: 256 }, ms: 5000 }), 5000); });
    },
  };
  const x = makeExecutor({ axDelayMs: 5000 });
  const t0 = Date.now();
  setTimeout(() => ctl.abort(new Error("steered")), 30);
  const res = await new Engine(x, vision).plan({ app: "Notes", steps: [{ locate_click: "Send" }] }, { signal: ctl.signal });
  clearTimeout(timer);
  assert.ok(Date.now() - t0 < 500, "aborted vision call promptly");
  assert.equal(seenSignal, ctl.signal);
  assert.equal(res.ok, false);
  assert.equal(res.failed.aborted, true);
  assert.equal(res.failed.error, "steered");
  assert.deepEqual(x.log, [], "never clicked after abort");
  assert.equal(x.axCalls, 0);
});
