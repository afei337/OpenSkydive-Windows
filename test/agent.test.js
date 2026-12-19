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
  // Under a full parallel test run the event loop can add ~100-200 ms before this chunk is seen;
  // 500 ms still proves it arrived before the second call (after the 300 ms wait) and stream end.
  assert.ok(got[0][1] < 500, `first call handed over at ${got[0][1]} ms, before the stream ends`);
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

test("a per-run reasoning effort overrides the provider default", async () => {
  const llm = await fakeLLM([[text("a")], [text("b")]]);
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m", extraBody: { temperature: 0 } });
  await brain.turn({ messages: [], tools: [] });
  await brain.turn({ messages: [], tools: [], reasoningEffort: "high" });
  llm.close();
  assert.ok(!("reasoning_effort" in llm.requests[0]));
  assert.equal(llm.requests[1].reasoning_effort, "high");
});

test("consecutive tool failures stop at the configured limit", async () => {
  const bad = call(0, { id: "a", function: { name: "activate_app", arguments: '{"app": "Calculator"}' } });
  const llm = await fakeLLM([[bad, finish("tool_calls")], [bad, finish("tool_calls")], [text("should not be requested")]]);
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" });
  const run = new AgentRun({ id: "r1", instruction: "compute 2+2", brain, rt: rtFor(new FakeExecutor()), emit: () => {}, failLimit: 2 });
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, false);
  assert.match(res.text, /2 tool failures in a row \(limit 2\)/);
  assert.equal(llm.requests.length, 2, "stopped right at the limit");
});

test("reasoning deltas are emitted as thought events", async () => {
  const llm = await fakeLLM([[
    { choices: [{ delta: { reasoning_content: "plan the answer" } }] },
    text("Done."),
  ]]);
  const { run, events } = runWith(llm.url, new FakeExecutor(), "hi");
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, true);
  assert.ok(events.some((e) => e.type === "thought" && e.delta === "plan the answer"));
});

test("a failed call adds a reflection nudge and blocks the exact same call again", async () => {
  const bad = call(0, { id: "a", function: { name: "activate_app", arguments: '{"app": "Calculator"}' } });
  const llm = await fakeLLM([[bad, finish("tool_calls")], [bad, finish("tool_calls")], [text("无法在后台操作。")]]);
  const { run } = runWith(llm.url, new FakeExecutor(), "compute 2+2");
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, true);
  assert.ok(llm.requests[1].messages.some((m) => m.role === "user" && typeof m.content === "string" && m.content.includes("Do not repeat the same call")), "reflection nudge after a failure");
  const tool2 = llm.requests[2].messages.filter((m) => m.role === "tool").at(-1);
  assert.match(tool2.content, /already failed earlier and was blocked/);
});

test("winget tools: search always available on Windows, install only with confirmation", () => {
  const names = (opt) => toolsFor([{ role: "user", content: "打开扫雷" }], opt).map((t) => t.function.name);
  if (process.platform === "win32") assert.ok(names().includes("search_apps"));
  assert.ok(!names({}).includes("install_app"));
  if (process.platform === "win32") assert.ok(names({ install: true }).includes("install_app"));
  assert.deepEqual(toPlan("search_apps", { query: "minesweeper" }), { searchApps: "minesweeper" });
  assert.deepEqual(toPlan("install_app", { package: "SoftwareOK.MineSweeperOK" }), { installApp: "SoftwareOK.MineSweeperOK" });
});

test("background mode hides every foreground tool", () => {
  const names = toolsFor([{ role: "user", content: "画一只猫并把画图切到前台，再打开设置" }], { canDraw: true, install: true, background: true }).map((t) => t.function.name);
  assert.ok(!names.includes("draw"));
  assert.ok(!names.includes("activate_app"));
  assert.ok(!names.includes("open_settings"));
  assert.ok(names.includes("observe"));
  const fg = toolsFor([{ role: "user", content: "把计算器切到前台" }]).map((t) => t.function.name);
  assert.ok(fg.includes("activate_app"));
});

test("on Windows the planner gets a drag tool that becomes one drag step", () => {
  if (process.platform !== "win32") return;
  assert.ok(toolsFor([]).some((t) => t.function.name === "drag"));
  assert.deepEqual(toPlan("drag", { app: "2048经典原版", x1: 10, y1: 20, x2: 30, y2: 40 }),
    { plan: { app: "2048经典原版", steps: [{ drag: { from: [10, 20], to: [30, 40] } }] } });
  assert.match(toPlan("drag", { app: "2048经典原版", x1: 10 }).error, /x1, y1, x2 and y2 are required/);
});

test("background mode blocks WeChat input plans before the foreground session starts", async () => {
  const llm = await fakeLLM([
    [call(0, { id: "c", function: { name: "click", arguments: '{"app": "微信", "x": 10, "y": 20}' } }), finish("tool_calls")],
    [text("需要切换到前台运行。")],
  ]);
  const x = new FakeExecutor();
  const events = [];
  const run = new AgentRun({ id: "r1", instruction: "点一下微信", brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt: rtFor(x), emit: (e) => events.push(e), background: true });
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, true);
  assert.ok(events.some((e) => e.type === "needs-front"), "emits needs-front so the HUD can offer switching to foreground");
  assert.equal(x.log.filter((l) => l[0] === "click").length, 0, "no click reaches the executor");
  const toolMsg = llm.requests[1].messages.filter((m) => m.role === "tool").at(-1);
  assert.match(toolMsg.content, /background mode is ON/);
});
