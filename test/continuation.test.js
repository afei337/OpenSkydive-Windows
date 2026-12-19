import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc, gate } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { AgentRun } from "../src/agent/loop.js";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { Thread } from "../src/agent/thread.js";
import { limitsFor } from "../src/agent/projection.js";
import { agentRoute } from "../src/agent/http.js";
import { Engine } from "../src/engine.js";

const CALC = "com.apple.calculator";
const typeTurn = (id, text) => ({ calls: [tc(id, "type_text", { app: CALC, text })] });
const lookTurn = (id) => ({ calls: [tc(id, "observe", { app: CALC, screenshot: true })] }); // the check before an answer
const OBS = { text: "* 🔴 (10:00) User asked to type 42\n* ✅ (10:01) Display shows 42\n<current-task>\nPrimary: none: the last task is finished\n</current-task>" };

function manager({ planner, memory, contextTokens = 32768, logDir = mkdtempSync(join(tmpdir(), "osd-")) }) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m", contextTokens };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  return new RunManager(rt, { planner: () => planner, memory: memory && (() => memory) });
}

const users = (req) => req.messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);

test("below the threshold a follow-up continues the thread with raw history and no observer call", async () => {
  const planner = new ScriptBrain([typeTurn("a", "42"), lookTurn("v"), { text: "Display shows 42." }, { text: "It was 42." }]);
  const memory = new ScriptBrain([OBS]);
  const runs = manager({ planner, memory });
  const r1 = runs.start("type 42");
  await r1.closed;
  const r2 = runs.steer(r1.id, "what did it show?");
  await r2.closed;
  assert.notEqual(r2.id, r1.id);
  assert.equal(r2.threadId, r1.threadId, "a follow-up joins the same thread");
  const last = planner.requests.at(-1);
  assert.deepEqual(users(last), ["type 42", "what did it show?"]);
  assert.ok(last.messages.some((m) => m.role === "assistant" && m.content === "Display shows 42."), "the earlier answer is in the request");
  assert.equal(memory.requests.length, 0);
});

test("a follow-up after a large run carries observations instead of the observed messages", async () => {
  const planner = new ScriptBrain([
    { calls: [tc("o", "observe", { app: CALC, screenshot: true })] }, typeTurn("a", "42"), lookTurn("v"), { text: "Display shows 42." }, { text: "Now 7." },
  ]);
  const memory = new ScriptBrain([OBS]);
  const runs = manager({ planner, memory, contextTokens: 1500 });
  const r1 = runs.start("type 42");
  await r1.closed;
  await runs.threads.current.observing;
  const r2 = runs.steer(r1.id, "now type 7");
  await r2.closed;
  const req = planner.requests.at(-1);
  assert.match(req.messages[0].content, /<observations>\nDate: [\d-]+\n\* 🔴 \(10:00\) User asked to type 42/);
  assert.match(req.messages[0].content, /<current-task>\nPrimary: none/);
  assert.deepEqual(users(req), ["now type 7"], "observed messages left the request");
  const info = runs.threadInfo();
  assert.equal(info.thread_id, r1.threadId);
  assert.ok(info.observed_until > 0 && info.raw_messages > info.observed_until);
});

test("a steer arriving while the observer runs is not blocked; the observation lands on a later run", async () => {
  const hold = gate();
  const planner = new ScriptBrain([{ calls: [tc("o", "observe", { app: CALC, screenshot: true })] }, { text: "Done." }]);
  const memory = new ScriptBrain([async () => { await hold.p; return OBS; }]);
  const runs = manager({ planner, memory, contextTokens: 1500 });
  const r1 = runs.start("look at Calculator");
  await r1.closed;
  assert.ok(runs.threads.current.observing, "observer is running");
  const r2 = runs.steer(r1.id, "and again");
  const res = await Promise.race([r2.closed.then(() => "done"), new Promise((ok) => setTimeout(() => ok("blocked"), 1000))]);
  assert.equal(res, "done");
  assert.doesNotMatch(planner.requests.at(-1).messages[0].content, /<observations>/);
  assert.ok(users(planner.requests.at(-1)).includes("look at Calculator"), "raw history meanwhile");
  hold.open();
  await runs.threads.current.observing;
  const r3 = runs.steer(r2.id, "one more");
  await r3.closed;
  assert.match(planner.requests.at(-1).messages[0].content, /<observations>/);
  assert.equal(r3.threadId, r1.threadId);
});

test("a new instruction stops the run in progress and waits for it before touching the log", async () => {
  const planner = new ScriptBrain([
    (req, signal) => new Promise((_, fail) => signal.addEventListener("abort", () => fail(signal.reason))),
    { text: "Switched." },
  ]);
  const runs = manager({ planner });
  const r1 = runs.start("open Notes and write a poem");
  await new Promise((ok) => setTimeout(ok, 20));
  const r2 = runs.start("no, compute 2+2 instead");
  await r2.closed;
  assert.equal(r1.result.state, "stopped");
  assert.equal(r2.threadId, r1.threadId);
  const msgs = planner.requests.at(-1).messages.slice(1).map((m) => [m.role, m.content]);
  assert.deepEqual(msgs, [["user", "open Notes and write a poem"], ["assistant", "(Stopped by the user before finishing.)"], ["user", "no, compute 2+2 instead"]]);
  const mem = runs.memory.load();
  assert.deepEqual(mem.map((r) => r.state), ["stopped", "done"], "stopped runs are remembered");
});

test("activate_app is judged from the current run's words, not the thread history", async () => {
  const planner = new ScriptBrain([{ text: "Done." }]);
  const runs = manager({ planner });
  await runs.start("switch to Safari").closed;
  await runs.start("compute 2+2").closed;
  assert.ok(planner.requests[0].tools.includes("activate_app"));
  assert.ok(!planner.requests[1].tools.includes("activate_app"));
});

test("observations survive a restart; an idle or new thread starts over", async () => {
  const logDir = mkdtempSync(join(tmpdir(), "osd-"));
  const planner = new ScriptBrain([{ calls: [tc("o", "observe", { app: CALC, screenshot: true })] }, { text: "Done." }]);
  const a = manager({ planner, memory: new ScriptBrain([OBS]), contextTokens: 1500, logDir });
  const r1 = a.start("type 42");
  await r1.closed;
  await a.threads.current.observing;
  await a.steer(r1.id, "again").closed; // activates the observation and saves it
  const b = manager({ planner, logDir });
  assert.equal(b.threadInfo().thread_id, r1.threadId);
  assert.match(b.threadInfo().observations, /Display shows 42/);
  assert.equal(b.start("next").threadId, r1.threadId);
  await b.active.closed;
  b.threads.current.lastActive -= 16 * 60 * 1000;
  const r3 = b.start("unrelated");
  assert.notEqual(r3.threadId, r1.threadId, "idle for more than 15 min");
  await r3.closed;
  assert.notEqual(b.start("fresh", { thread: "new" }).threadId, r3.threadId);
  await b.active.closed;
  b.resetMemory();
  assert.equal(b.threadInfo().thread_id, null);
});

test("a realtime brain gets this run's raw messages, append-only, with observations in its system prompt", async () => {
  class FakeRealtime extends RealtimeBrain {
    constructor() { super({ name: "rt", model: "m" }); this.seen = []; }
    async turn({ messages, onToolCall }) {
      this.seen.push(messages.map((m) => JSON.stringify(m)));
      if (this.seen.length === 1) { const c = tc("o", "observe", { app: CALC, screenshot: true }); onToolCall(c); return { text: "", toolCalls: [c], ms: 1 }; }
      return { text: "Done.", toolCalls: [], ms: 1 };
    }
    close() {}
  }
  const thread = new Thread({ observations: "* 🔴 (09:00) earlier goal" });
  thread.push({ role: "user", content: "earlier task" }, { kind: "instruction" });
  thread.push({ role: "assistant", content: "earlier answer" }, { kind: "answer" });
  const brain = new FakeRealtime();
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r", instruction: "look", brain, rt, emit() {}, thread, limits: limitsFor(500) });
  await run.start();
  const [first, second] = brain.seen;
  assert.match(JSON.parse(first[0]).content, /earlier goal/);
  assert.deepEqual(first.slice(1).map((m) => JSON.parse(m).content), ["look"]);
  assert.deepEqual(second.slice(0, first.length), first, "earlier indices never change");
  assert.ok(second.some((m) => m.includes("image_url")), "no pruning for a stateful session");
});

test("stop during the last turn reports Stopped", async () => {
  let run;
  const brain = new ScriptBrain([(req, signal) => { run.stop(); return new Promise((_, fail) => (signal.aborted ? fail(signal.reason) : null)); }]);
  run = new AgentRun({ id: "r", instruction: "x", brain, rt: { run: (fn) => fn(), log() {} }, emit() {}, maxTurns: 1 });
  const res = await run.start();
  assert.equal(res.state, "stopped");
  assert.equal(res.text, "Stopped.");
});

test("HTTP: context renders into the user line; thread ids and GET /agent/thread", async () => {
  const planner = new ScriptBrain([{ text: "Cleared." }]);
  const runs = manager({ planner });
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const context = { pointer: { x: 812, y: 430 }, app: CALC, app_name: "Calculator", window_title: "Calculator", element: { role: "AXButton", label: "AC" } };
  const a = await (await post("/agent", { instruction: "press this", context })).json();
  assert.ok(a.run_id && a.thread_id);
  await runs.active.closed;
  assert.equal(users(planner.requests[0])[0], '[Pointer: over Calculator (com.apple.calculator), AXButton "AC", window "Calculator", at screen (812, 430)]\npress this');
  const b = await (await post("/agent/steer", { run_id: a.run_id, text: "and this", context: { app_name: "Notes" } })).json();
  assert.equal(b.thread_id, a.thread_id);
  assert.notEqual(b.run_id, a.run_id);
  await runs.active.closed;
  assert.equal(users(planner.requests[1]).at(-1), "[Pointer: over Notes]\nand this");
  const info = await (await fetch(`${base}/agent/thread`)).json();
  assert.equal(info.thread_id, a.thread_id);
  assert.equal(info.raw_messages, 4);
  assert.equal(info.observed_until, 0);
  assert.equal((await post("/agent", { instruction: "x", thread: "bogus" })).status, 400);
  assert.deepEqual(await (await post("/agent/memory/reset", {})).json(), { reset: true });
  assert.equal((await (await fetch(`${base}/agent/thread`)).json()).thread_id, null);
  srv.closeAllConnections(); srv.close();
});
