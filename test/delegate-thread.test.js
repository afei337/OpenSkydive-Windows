// Delegated runs on threads: what the attached agent is told, and what the thread log keeps.
// A fake channel: bridges are plain objects whose write() collects the messages; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { DelegateRun } from "../src/agent/delegate.js";

const STATE = (n) => `Window: "Calculator"\n0 standard window Calculator\n1 AXStaticText value "${n}"`;

function fakeRuntime({ contextTokens } = {}) {
  const provider = { name: "local", baseUrl: "http://127.0.0.1:1/v1", model: "m", ...(contextTokens && { contextTokens }) };
  return {
    cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) },
    engine: { x: {} }, log() {}, run: (fn) => fn(),
    state: STATE(0),
    async call(name, args) {
      if (name === "observe") return { content: [{ type: "text", text: this.state }] };
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, events: [{ note: "typed" }], total_ms: 5, state: this.state }) }] };
    },
  };
}

// A bridge whose identity (`bridge`) survives reattaches of one process.
function attach(runs, bridge = "b1") {
  const sent = [];
  runs.channel.bridges.push({ id: runs.channel.bridges.length + 1, client: "claude-code/test", bridge, write: (m) => sent.push(m) });
  return sent;
}
const detachAll = (runs) => { runs.channel.bridges = []; };
const tick = () => new Promise((ok) => setTimeout(ok, 5));

// One delegated task: the agent acts once (display shows `value`, or `value` is the whole AX state)
// and replies `answer`.
async function task(runs, rt, instruction, { value, answer, thread } = {}) {
  const run = runs.start(instruction, { thread });
  assert.ok(run instanceof DelegateRun);
  await tick();
  if (value !== undefined) {
    rt.state = typeof value === "string" ? value : STATE(value);
    await runs.channel.call("act", { app: "com.apple.calculator", steps: [{ type: "x" }] });
  }
  await runs.channel.call("reply", { run_id: run.id, text: answer ?? "done" });
  await run.closed;
  return run;
}

test("a follow-up continues the thread; an agent without it gets the earlier result", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const a = attach(runs, "A");
  const first = await task(runs, rt, "In Calculator compute 12+30", { value: 42, answer: "12 + 30 = 42" });
  assert.match(a[0].text, /^New command-bar conversation/);
  const second = await task(runs, rt, "multiply that result by 2", { value: 84, answer: "84" });
  assert.equal(second.threadId, first.threadId);
  const finals = runs.events.filter((e) => e.type === "final").map((e) => e.thread_id);
  assert.deepEqual(finals, [first.threadId, first.threadId]);
  assert.equal(a[1].thread_id, first.threadId);
  assert.match(a[1].text, /^Continuing command-bar conversation \(thread [\w-]+\)\.\n\nmultiply that result by 2$/);
  detachAll(runs);
  const b = attach(runs, "B"); // another agent session: it has never seen this thread
  await task(runs, rt, "and add 1", { answer: "85" });
  assert.match(b[0].text, /<thread-memory thread="[\w-]+">/);
  assert.match(b[0].text, /User: In Calculator compute 12\+30[\s\S]*12 \+ 30 = 42[\s\S]*User: multiply that result by 2[\s\S]*Agent: 84/);
  assert.doesNotMatch(b[0].text, /AXStaticText/); // AX states never travel, only their heads
});

test('thread "new" sends no earlier context and says so', async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const a = attach(runs);
  const first = await task(runs, rt, "compute 12+30", { value: 42, answer: "42" });
  const fresh = await task(runs, rt, "what was the last result?", { thread: "new", answer: "none" });
  assert.notEqual(fresh.threadId, first.threadId);
  assert.match(a[1].text, /^New command-bar conversation[\s\S]*Earlier command-bar tasks are not part of this one/);
  // The thread id is a random UUID, which may contain "42": only a standalone 42 is earlier context.
  assert.doesNotMatch(a[1].text, /\b42\b|thread-memory|12\+30/);
});

test("the memory block goes once per agent session, again to a new one, not on a reattach", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const a = attach(runs, "A");
  await task(runs, rt, "one", { value: 1, answer: "1" });
  await task(runs, rt, "two", { answer: "2" });
  assert.equal(a.filter((m) => /thread-memory/.test(m.text)).length, 0); // A saw the thread from its start
  detachAll(runs);
  const b = attach(runs, "B");
  await task(runs, rt, "three", { answer: "3" });
  await task(runs, rt, "four", { answer: "4" });
  assert.deepEqual(b.map((m) => /thread-memory/.test(m.text)), [true, false]);
  detachAll(runs);
  const again = attach(runs, "B"); // the same bridge process reattached (service blip)
  await task(runs, rt, "five", { answer: "5" });
  assert.doesNotMatch(again[0].text, /thread-memory/);
  detachAll(runs);
  const c = attach(runs, "C"); // a restarted session
  await task(runs, rt, "six", { answer: "6" });
  assert.match(c[0].text, /thread-memory[\s\S]*User: five/);
});

test("the observer runs on the local provider after a large delegated run, without blocking the next task", async () => {
  const rt = fakeRuntime({ contextTokens: 2000 }); // observe above 1000 unobserved tokens
  const seen = [];
  let release;
  const brain = { turn: async ({ messages }) => { seen.push(messages[1].content); await new Promise((ok) => (release = ok)); return { text: "* 🔴 (10:00) User: \"fill the form\"\n<current-task>\nPrimary: none\n</current-task>" }; } };
  const runs = new RunManager(rt, { memory: () => brain });
  attach(runs);
  const big = await task(runs, rt, "fill the form", { value: `${STATE(7)}\n${"2 AXRow value \"a long row of text\"\n".repeat(200)}`, answer: "filled" });
  await tick();
  assert.equal(seen.length, 1);
  assert.match(seen[0], /User: fill the form/);
  const next = await task(runs, rt, "next", { answer: "ok" }); // finishes while the observer still runs
  assert.equal(next.result.ok, true);
  release();
  await tick();
  const t = runs.threads.current;
  assert.equal(t.id, big.threadId);
  assert.match(t.pending?.observations ?? t.observations, /fill the form/);
});

test("a local-planner run and a delegated run on one thread keep one log", async () => {
  const rt = fakeRuntime();
  const planner = { turn: async () => ({ text: "Local answer: 42", ms: 1 }) };
  const runs = new RunManager(rt, { planner: () => planner, memory: () => null });
  const local = runs.start("compute 12+30", { provider: "local" });
  await local.closed;
  const a = attach(runs);
  const delegated = await task(runs, rt, "multiply that by 2", { value: 84, answer: "84" });
  assert.equal(delegated.threadId, local.threadId);
  assert.match(a[0].text, /thread-memory[\s\S]*User: compute 12\+30[\s\S]*Agent: Local answer: 42/);
  const t = runs.threads.current;
  const said = t.log.filter((m) => m.role === "user").map((m) => m.content);
  assert.deepEqual(said, ["compute 12+30", "multiply that by 2"]);
  assert.deepEqual(t.log.filter((m) => m.meta?.kind === "answer").map((m) => m.content), ["Local answer: 42", "84"]);
  const steerThread = runs.steer(delegated.id, "and then by 3");
  assert.equal(steerThread.threadId, local.threadId); // a finished delegated run continues its thread
  await runs.channel.call("reply", { run_id: steerThread.id, text: "252" });
  await steerThread.closed;
});
