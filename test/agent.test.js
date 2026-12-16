import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, text, call, finish, FakeExecutor } from "./fake-llm.js";
import { ChatBrain, stripThought, retryDelay } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { toPlan, toolsFor } from "../src/agent/tools.js";
import { Engine } from "../src/engine.js";

const APP = '{"app": "com.apple.calculator", ';
const rtFor = (x) => ({ run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} });

function runWith(url, x, instruction = "type 42") {
  const events = [];
  const run = new AgentRun({ id: "r1", instruction, brain: new ChatBrain({ name: "fake", baseUrl: url, model: "m" }), rt: rtFor(x), emit: (e) => events.push(e) });
  return { run, events };
}

test("a fragmented tool call is handed over before the stream ends", async () => {
  const llm = await fakeLLM([[
    call(0, { id: "a", function: { name: "press_key", arguments: APP.slice(0, 10) } }),
    call(0, { function: { arguments: APP.slice(10) + '"key": "Escape"}' } }),
    { wait: 300 },
    call(1, { id: "b", function: { name: "type_text", arguments: APP + '"text": "42"}' } }),
    finish("tool_calls"),
  ]]);
  const got = [];
  const t0 = Date.now();
  const r = await new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }).turn({ messages: [], tools: [], onToolCall: (c) => got.push([c.function.name, Date.now() - t0]) });
  llm.close();
  assert.deepEqual(got.map((g) => g[0]), ["press_key", "type_text"]);
  assert.ok(got[0][1] < 250, `first call handed over at ${got[0][1]} ms, before the 300 ms gap`);
  assert.equal(r.toolCalls.length, 2);
  assert.equal(JSON.parse(r.toolCalls[0].function.arguments).key, "Escape");
});

test("a run executes tools, records results by id, and ends on a plain answer", async () => {
  const llm = await fakeLLM([
    [text("Typing."), call(0, { id: "k", function: { name: "press_key", arguments: APP + '"key": "Escape"}' } }),
      call(1, { id: "t", function: { name: "type_text", arguments: APP + '"text": "42"}' } }), finish("tool_calls")],
    [call(0, { id: "c", function: { name: "click", arguments: APP + '"x": 176, "y": 530}' } }),
      call(1, { id: "e", function: { name: "click", arguments: APP + '"element": 17}' } }), finish("tool_calls")],
    [text("The display shows 42.")],
  ]);
  const x = new FakeExecutor();
  const { run, events } = runWith(llm.url, x);
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, true);
  assert.equal(res.text, "The display shows 42.");
  assert.deepEqual(x.log, [["key", "Escape"], ["type", "42"], ["click", [176, 530]], ["click", 17]]);
  const second = llm.requests[1].messages;
  assert.deepEqual(second.filter((m) => m.role === "tool").map((m) => m.tool_call_id), ["k", "t"]);
  assert.match(second.at(-1).content, /Value: 42/, "the last result carries the app state");
  const step = events.find((e) => e.type === "step" && e.action === "click");
  assert.deepEqual(step.point, [-1642, 984], "window pixels converted to screen points");
  const el = events.filter((e) => e.type === "step" && e.action === "click")[1];
  assert.deepEqual([el.label, el.point], ["5", [-1642, 984]], "element clicks carry the element's label and centre");
  assert.deepEqual(events.filter((e) => e.type === "status").map((e) => e.state).at(-1), "done");
  assert.equal(events.filter((e) => e.type === "final").length, 1);
});

test("invalid arguments go back to the model and never reach the executor", async () => {
  const llm = await fakeLLM([
    [call(0, { id: "bad", function: { name: "click", arguments: APP + '"element": 3, "description": "five"}' } })],
    [text("Gave up.")],
  ]);
  const x = new FakeExecutor();
  const { run } = runWith(llm.url, x);
  await run.start();
  llm.close();
  assert.deepEqual(x.log, []);
  assert.match(llm.requests[1].messages.find((m) => m.role === "tool").content, /exactly one of/);
});

test("steer during the model stream cancels the turn and replans with the new message", async () => {
  const llm = await fakeLLM([
    [text("Let me think"), ...Array(50).fill(text(" ...")), text("done")],
    [text("Switched to 7.")],
  ], 20);
  const { run, events } = runWith(llm.url, new FakeExecutor());
  const p = run.start();
  setTimeout(() => run.steer("no, type 7 instead"), 120);
  const res = await p;
  llm.close();
  assert.equal(res.text, "Switched to 7.");
  assert.equal(llm.requests[1].messages.at(-1).content, "no, type 7 instead");
  assert.ok(events.some((e) => e.type === "turn" && e.interrupted));
});

test("steer during a tool cancels the step and keeps the history valid", async () => {
  const llm = await fakeLLM([
    [call(0, { id: "w", function: { name: "wait_for", arguments: APP + '"contains": "never", "timeout_ms": 20000}' } }),
      call(1, { id: "t", function: { name: "type_text", arguments: APP + '"text": "1"}' } })],
    [text("OK.")],
  ]);
  const x = new FakeExecutor();
  const { run } = runWith(llm.url, x);
  const t0 = Date.now();
  const p = run.start();
  setTimeout(() => run.steer("stop waiting"), 300);
  await p;
  llm.close();
  assert.ok(Date.now() - t0 < 3000, "the 20 s wait was interrupted");
  const msgs = llm.requests[1].messages;
  const ids = msgs.find((m) => m.role === "assistant").tool_calls.map((c) => c.id);
  assert.deepEqual(msgs.filter((m) => m.role === "tool").map((m) => m.tool_call_id), ids, "every call has a result");
  assert.match(msgs.find((m) => m.tool_call_id === "t").content, /cancelled/);
  assert.deepEqual(x.log, [], "the queued type never ran");
});

test("stop ends the run promptly", async () => {
  const llm = await fakeLLM([[...Array(100).fill(text("."))]], 20);
  const { run, events } = runWith(llm.url, new FakeExecutor());
  const t0 = Date.now();
  const p = run.start();
  setTimeout(() => run.stop(), 100);
  const res = await p;
  llm.close();
  assert.equal(res.state, "stopped");
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(events.filter((e) => e.type === "status").at(-1).state, "stopped");
});

test("thought tags never reach the answer", () => {
  assert.equal(stripThought("</thought>144 divided by 12 is 12."), "144 divided by 12 is 12.");
  assert.equal(stripThought("<thought>plan</thought>Done."), "Done.");
});

test("a rate-limited turn waits and retries", async () => {
  const llm = await fakeLLM([{ status: 429 }, [text("ok")]]);
  const retries = [];
  const r = await new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }).turn({ messages: [], tools: [], onRetry: (x) => retries.push(x) });
  llm.close();
  assert.equal(r.text, "ok");
  assert.deepEqual(retries.map((x) => x.status), [429]);
  assert.equal(retryDelay(null, '"retryDelay": "17s"', 0), 17000);
  assert.equal(retryDelay(null, "", 2), 8000);
});

test("activate_app is offered only after the user asks for the front", () => {
  const names = (...said) => toolsFor(said.map((content) => ({ role: "user", content }))).map((t) => t.function.name);
  assert.ok(!names("Clear Calculator, then compute 8 × 7 + 6.").includes("activate_app"));
  assert.ok(!names("打开计算器算 6 × 7").includes("activate_app"));
  for (const s of ["把计算器切到前台", "切换到 Safari", "Bring Calculator to the front", "switch to Notes"]) assert.ok(names(s).includes("activate_app"), s);
  assert.ok(names("compute 2+2", "now bring it to the front").includes("activate_app"), "a later message can ask");
  assert.deepEqual(toPlan("activate_app", { app: "Calculator" }), { open: "Calculator", front: true });
  assert.deepEqual(toPlan("open_app", { app: "Calculator" }), { open: "Calculator" });
});

test("an unrequested activate_app is refused and never runs", async () => {
  const llm = await fakeLLM([
    [call(0, { id: "a", function: { name: "activate_app", arguments: '{"app": "com.apple.calculator"}' } }), finish("tool_calls")],
    [text("Done.")],
  ]);
  const { run } = runWith(llm.url, new FakeExecutor(), "compute 6 × 7");
  await run.start();
  llm.close();
  const tool = llm.requests[1].messages.find((m) => m.role === "tool");
  assert.match(tool.content, /^error: the user did not ask/);
  assert.ok(!llm.requests[0].tools.some((t) => t.function.name === "activate_app"), "not offered to the model");
});
