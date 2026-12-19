import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { STALL_TURNS } from "../src/agent/budget.js";

const app = "com.apple.calculator";
const type = (n) => tc(`c${n}`, "type_text", { app, text: String(n) });
const wrapping = (req) => /^Pause here/.test(req.messages.at(-1).content ?? "");

// The check before an answer (verify.js) has its own tests; these count turns without it.
function runWith(brain, maxTurns) {
  const x = new FakeExecutor();
  const rt = { run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r", instruction: "work", brain, rt, emit() {}, maxTurns, verify: false });
  return { run, x };
}

// An engine whose app state after each step is `state(n)` (n counts steps from 1), and whose steps
// fail when `fail` is set.
function scripted(brain, state, { fail = false, maxTurns = 40 } = {}) {
  let n = 0;
  const engine = {
    plan: async () => (++n, fail ? { ok: false, failed: { error: "no such element" }, events: [] }
      : { ok: true, events: [{ note: "clicked" }], total_ms: 1, state: state(n) }),
  };
  const run = new AgentRun({ id: "r", instruction: "work", brain, rt: { run: (fn) => fn(), engine, log() {} }, emit() {}, maxTurns });
  return { run, steps: () => n };
}
const click = (el) => tc(`k${el}`, "click", { app, element: el });
const report = (req) => (wrapping(req) ? { text: "Report." } : null);

test("a run that keeps making progress is not cut off at the old 8-turn cap", async () => {
  const brain = new ScriptBrain([(req) => (brain.requests.length <= 12 ? { calls: [type(brain.requests.length)] } : { text: "Drawn." })]);
  const { run, x } = runWith(brain, 40);
  const res = await run.start();
  assert.equal(res.ok, true);
  assert.equal(res.text, "Drawn.");
  assert.equal(x.log.length, 12);
});

test("the same call on an unchanged app pauses with the model's own progress report", async () => {
  const brain = new ScriptBrain([(req) => (wrapping(req) ? { text: "Opened Notes; the pen tool is not found yet." } : { calls: [click(4)] })]);
  const { run, steps } = scripted(brain, () => "Pen: not found");
  const res = await run.start();
  assert.equal(res.ok, false);
  assert.equal(res.state, "error");
  assert.equal(res.text, "Opened Notes; the pen tool is not found yet.");
  assert.equal(steps(), 6);
  assert.match(brain.requests.at(-1).messages.at(-1).content, /going in circles, repeating the same step/);
});

test("a cycle of several steps that keeps returning the app to the same states pauses", async () => {
  const seq = [9, 18, 18, 16, 9, 20, 20, 25];
  const brain = new ScriptBrain([(req) => report(req) ?? { calls: [click(seq[(brain.requests.length - 1) % seq.length])] }]);
  const { run, steps } = scripted(brain, (n) => `Display: ${(n - 1) % seq.length}`);
  const res = await run.start();
  assert.equal(res.text, "Report.");
  assert.equal(steps(), seq.length * 3, "three rounds of the 8-step cycle");
  assert.match(brain.requests.at(-1).messages.at(-1).content, /repeating the same 8 steps/);
});

test("repeating a call that changes the app is progress (scrolling a long list)", async () => {
  const brain = new ScriptBrain([(req) => report(req) ?? (brain.requests.length <= 20 ? { calls: [click(3)] } : { text: "Read all 20 pages." })]);
  const { run, steps } = scripted(brain, (n) => `Page ${n}`);
  const res = await run.start();
  assert.equal(res.ok, true);
  assert.equal(steps(), 20);
});

test("turns whose calls all fail pause after STALL_TURNS", async () => {
  const brain = new ScriptBrain([(req) => report(req) ?? { calls: [click(brain.requests.length)] }]);
  const { run, steps } = scripted(brain, () => "", { fail: true });
  const res = await run.start();
  assert.equal(res.text, "Report.");
  assert.equal(steps(), STALL_TURNS);
  assert.match(brain.requests.at(-1).messages.at(-1).content, /every call failed in the last 5 turns/);
});

test("at the hard cap the wrap-up never acts and falls back to a plain pause notice", async () => {
  const brain = new ScriptBrain([(req) => ({ calls: [type(brain.requests.length)] })]);
  const { run, x } = runWith(brain, 3);
  const res = await run.start();
  assert.equal(x.log.length, 3, "the wrap-up's tool call is ignored");
  assert.equal(brain.requests.length, 4);
  assert.match(res.text, /^Paused: it used its budget of 3 model turns\. Reply "continue" to resume\.$/);
  assert.equal(run.thread.log.at(-1).content, res.text, "the report joins the thread for a follow-up");
});

test("a steer starts a fresh budget", async () => {
  let run;
  const brain = new ScriptBrain([
    { calls: [type(1)] },
    () => { run.steer("also type 2"); return { calls: [type(9)] }; },
    { calls: [type(2)] },
    { text: "Typed 1 and 2." },
  ]);
  ({ run } = runWith(brain, 2));
  const res = await run.start();
  assert.equal(res.ok, true, "two turns after the steer fit a budget of 2");
  assert.equal(res.text, "Typed 1 and 2.");
});
