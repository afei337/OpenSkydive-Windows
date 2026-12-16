import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain } from "./fake-brain.js";
import { Engine, penLines } from "../src/engine.js";
import { toolsFor, toPlan, wantsDraw } from "../src/agent/tools.js";
import { RunManager } from "../src/agent/runs.js";
import { DelegateRun } from "../src/agent/delegate.js";

const LINES = [[[10, 10], [20, 30], [40, 30]], [[0, 0], [5, 5]]];
const user = (content) => [{ role: "user", content }];
const names = (tools) => tools.map((t) => t.function.name);

test("penLines keeps valid polylines and refuses nothing to draw or too many points", () => {
  assert.deepEqual(penLines([...LINES, [[1, 1]], "x", [[1, "a"], [2, 2]]]), LINES);
  assert.throws(() => penLines([]), /draw needs polylines/);
  assert.throws(() => penLines([Array.from({ length: 8001 }, (_, i) => [i, i])]), /at most 8000/);
});

test("a draw step hands window pixels to the executor's real-mouse drawing", async () => {
  const x = new FakeExecutor();
  const got = [];
  x.drawFront = async (app, lines) => { got.push([app, lines]); return 3; };
  const steps = [];
  const res = await new Engine(x, null).plan({ app: "Notes", steps: [{ draw: LINES }] }, { onStep: (s) => steps.push(s) });
  assert.equal(res.ok, true);
  assert.deepEqual(got, [["Notes", LINES]]);
  assert.match(res.events[0].note, /^drew 3 segment\(s\) with the real mouse/);
  assert.deepEqual([steps[0].action, steps[0].point, steps[0].label], ["draw", [10, 10], "2 stroke(s)"]);
});

test("an executor without real-mouse drawing fails the step instead of tapping", async () => {
  const res = await new Engine(new FakeExecutor(), null).plan({ app: "Notes", steps: [{ draw: LINES }] });
  assert.equal(res.ok, false);
  assert.match(res.failed.error, /drawing is not available/);
});

test("the draw tool exists only for a planner that can draw, once the user asked for a picture", () => {
  assert.equal(wantsDraw(user("帮我打开备忘录，用画笔画一个鹈鹕骑自行车。")), true);
  assert.equal(wantsDraw(user("Sketch a cat in Freeform")), true);
  assert.equal(wantsDraw(user("compute 12 + 30")), false);
  assert.ok(names(toolsFor(user("画一只猫"), { canDraw: true })).includes("draw"));
  assert.ok(!names(toolsFor(user("画一只猫"), { canDraw: false })).includes("draw"), "a local planner never gets it");
  assert.ok(!names(toolsFor(user("compute 12 + 30"), { canDraw: true })).includes("draw"));
  assert.ok(names(toolsFor(user("continue"), { canDraw: true, drawing: true })).includes("draw"), "continue keeps a drawing task");
});

test("draw tool calls become one draw step with a screenshot, or a tool error", () => {
  assert.deepEqual(toPlan("draw", { app: "Notes", lines: LINES }), { plan: { app: "Notes", steps: [{ draw: LINES }], screenshot: true } });
  assert.match(toPlan("draw", { app: "Notes", lines: [] }).error, /draw needs polylines/);
});

function manager(provider, planner) {
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null), log() {} };
  return new RunManager(rt, { planner: () => planner });
}

test("on a local model a drawing task is told to say it cannot draw; a hosted one gets the tool", async () => {
  const local = new ScriptBrain([{ text: "画图需要更强的模型。" }]);
  await manager({ name: "q", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" }, local).start("画一个鹈鹕骑自行车").closed;
  assert.match(local.requests[0].messages[0].content, /cannot design one/);
  assert.ok(!local.requests[0].tools.includes("draw"));

  const hosted = new ScriptBrain([{ text: "ok" }]);
  await manager({ name: "h", baseUrl: "https://api.example.com/v1", model: "big" }, hosted).start("draw a pelican on a bicycle in Notes").closed;
  assert.match(hosted.requests[0].messages[0].content, /design the whole figure as polylines/);
  assert.ok(hosted.requests[0].tools.includes("draw"));
});

test("a delegated run refuses draw unless the user asked for a picture", async () => {
  const calls = [];
  const rt = { call: async (name, args) => { calls.push(args); return { content: [{ type: "text", text: "{}" }] }; } };
  const act = { app: "Notes", steps: [{ draw: LINES }] };
  const plain = new DelegateRun({ id: "a", instruction: "open Notes", hub: {}, rt, emit() {} });
  const r1 = await plain.call("act", act);
  assert.equal(r1.isError, true);
  assert.match(r1.content[0].text, /only when the user asks for a drawing/);
  const asked = new DelegateRun({ id: "b", instruction: "在备忘录画一只鹈鹕", hub: {}, rt, emit() {} });
  await asked.call("act", act);
  assert.deepEqual(calls, [act]);
  for (const r of [plain, asked]) clearTimeout(r.idle);
});

test("a drawing waits for the window to leave the Stage Manager strip and stop moving", async () => {
  const { settledFrame } = await import("../src/executor/pen.js");
  const full = { x: 436, y: 31, width: 1268, height: 1302 };
  const seq = [null, { x: 553, y: 30, width: 82, height: 83 }, { x: -586, y: 31, width: 1268, height: 1302 }, full, full, full];
  let i = 0;
  const f = await settledFrame("Notes", { frameOf: async () => seq[Math.min(i++, seq.length - 1)], after: 0 });
  assert.deepEqual(f, full);
  assert.equal(i, 6, "three equal reads of the full-size window");
  assert.equal(await settledFrame("Notes", { frameOf: async () => seq[1], timeoutMs: 400, after: 0 }), null, "a small window never counts");
});

test("a stroke over a list row, a button or another app is refused before anything is pressed", async () => {
  const { checkTargets } = await import("../src/executor/pen.js");
  const canvas = { win: 7, roles: ["AXTextArea", "AXGroup", "AXGroup"] }; // PaperKitExtension: no AXWindow above
  const row = { win: 7, roles: ["AXStaticText", "AXCell", "AXRow", "AXOutline"] };
  const lines = [[[10, 10], [20, 20], [30, 30]]];
  assert.equal(await checkTargets(lines, 7, async (pts) => pts.map(() => canvas)), 3);
  const fast = { gapMs: 0 };
  await assert.rejects(checkTargets(lines, 7, async (pts) => pts.map((_, i) => (i === 1 ? row : canvas)), fast), /point 20,20 is on AXCell/);
  await assert.rejects(checkTargets(lines, 7, async (pts) => pts.map(() => ({ ...canvas, win: 9 })), fast), /not on the app's window/);
  let calls = 0;
  const menuFirst = async (pts) => (++calls === 1 ? pts.map(() => ({ win: 7, roles: ["AXMenuBar", "AXApplication"] })) : pts.map(() => canvas));
  assert.equal(await checkTargets(lines, 7, menuFirst, fast), 3, "a transient menu-bar answer right after activation is retried");
});

test("a failed draw step reports its error first and does not echo every point", async () => {
  const x = new FakeExecutor();
  x.drawFront = async () => { throw new Error("nothing drawn: test"); };
  const res = await new Engine(x, null).plan({ app: "Notes", steps: [{ draw: LINES }] });
  assert.deepEqual(Object.keys(res.failed).slice(0, 2), ["i", "error"]);
  assert.deepEqual(res.failed.step, { draw: "2 stroke(s)" });
  assert.match(res.failed.error, /nothing drawn: test/);
});

test("a stroke over a text area that holds text (a text note) is refused", async () => {
  const { checkTargets } = await import("../src/executor/pen.js");
  const note = { win: 7, roles: ["AXTextArea", "AXScrollArea"], text: 812 };
  await assert.rejects(checkTargets([[[1, 1], [2, 2]]], 7, async (pts) => pts.map(() => note), { gapMs: 0 }), /text area with 812 character/);
});

test("after the user stops a delegated run, its agent's calls are refused instead of run", async () => {
  const { Channel } = await import("../src/agent/channel.js");
  const calls = [];
  const rt = { call: async (name) => { calls.push(name); return { content: [{ type: "text", text: "ran" }] }; }, log() {} };
  const runs = { runs: new Map(), active: null };
  const ch = new Channel(rt, runs);
  const run = new DelegateRun({ id: "s", instruction: "画一只鹈鹕", hub: {}, rt, emit() {} });
  run.stopped = true;
  run.result = { ok: false, state: "stopped" };
  runs.active = run;
  const r = await ch.call("act", { app: "Notes", steps: [{ draw: LINES }] });
  assert.match(r.content[0].text, /The user stopped this task/);
  run.stopped = false;
  assert.match((await ch.call("observe", { app: "Notes" })).content[0].text, /has ended/);
  runs.active = null;
  assert.match((await ch.call("act", { app: "Notes", steps: [{ draw: LINES }] })).content[0].text, /needs a command-bar task/);
  assert.equal((await ch.call("observe", { app: "Notes" })).content[0].text, "ran", "with no command-bar task, plain calls still run");
  assert.deepEqual(calls, ["observe"]);
});

test("the native executor draws through pen.js in pixels of its last frame", async () => {
  const { NativeExecutor } = await import("../src/executor/native.js");
  const x = new NativeExecutor({}, () => {}, { client: { connected: false, close() {} } });
  assert.equal(typeof x.drawFront, "function");
  x.sizes.set("Notes", { width: 2536, height: 2604 });
  assert.deepEqual(x.lastSize("Notes"), { width: 2536, height: 2604 });
});

test("a drawing targets the window the screenshot shows, not the app's largest window", async () => {
  const { sameShape, settledFrame } = await import("../src/executor/pen.js");
  const shot = { width: 2536, height: 1386 }; // a 1268x693 pt note window at 2x
  assert.equal(sameShape(shot, { width: 1268, height: 693 }), true);
  assert.equal(sameShape(shot, { width: 1268, height: 1302 }), false, "the main window has another shape");
  const ids = [];
  const note = { x: 556, y: 570, width: 1268, height: 693, id: 4242 };
  const f = await settledFrame("Notes", { id: 4242, frameOf: async (app) => { ids.push(app); return note; }, after: 0 });
  assert.deepEqual(f, note);
  const { NativeExecutor } = await import("../src/executor/native.js");
  const client = { connected: true, close() {}, call: async () => ({ png: "", width: 2536, height: 1386, window: note }) };
  const x = new NativeExecutor({}, () => {}, { client });
  await x.frame("com.apple.Notes");
  assert.deepEqual(x.windows.get("com.apple.Notes"), note, "the frame's window is kept for drawing");
});
