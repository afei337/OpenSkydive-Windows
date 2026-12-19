import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLLM, text, call, FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { Engine } from "../src/engine.js";
import { elementLine } from "../src/agent/tasks.js";

async function service(llmUrl, { providers } = {}) {
  const provider = { name: "fake", baseUrl: llmUrl, model: "m" };
  const x = new FakeExecutor();
  const rt = { cfg: { provider, providers: providers ?? [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  const runs = new RunManager(rt);
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-openskydive-client": "Tester" }, body: JSON.stringify(body) });
  const read = async (id) => (await fetch(`${base}/agent/task?run_id=${id}`)).json();
  const until = async (id, ok) => { for (let i = 0; i < 200; i++) { const t = await read(id); if (ok(t)) return t; await new Promise((r) => setTimeout(r, 20)); } throw new Error("timed out"); };
  return { base, post, read, until, x, runs, close: () => { srv.closeAllConnections(); srv.close(); } };
}

const typeCall = (app = "Calculator") => [call(0, { id: "t", function: { name: "type_text", arguments: JSON.stringify({ app, text: "42" }) } })];
const TASK = { instruction: "type 42", apps: ["Calculator"] };

test("an input step waits for approval and runs once allowed", async () => {
  const llm = await fakeLLM([typeCall(), [text("Typed 42.")]]);
  const s = await service(llm.url);
  const { run_id } = await (await s.post("/agent/task", TASK)).json();
  const held = await s.until(run_id, (t) => t.pending.length === 1);
  assert.equal(held.client, "Tester");
  assert.equal(held.pending[0].name, "type_text");
  assert.deepEqual(s.x.log, []);
  const ok = await s.post("/agent/task/approve", { run_id, approval_id: held.pending[0].approval_id, allow: true });
  assert.equal(ok.status, 200);
  const done = await s.until(run_id, (t) => t.state !== "running");
  s.close(); llm.close();
  assert.equal(done.state, "done");
  assert.equal(done.text, "Typed 42.");
  assert.deepEqual(s.x.log, [["type", "42"]]);
  assert.equal(done.steps.at(-1).state, "done");
  // The planner saw only the task tools: nothing that moves focus, quits or opens settings.
  const offered = llm.requests[0].tools.map((t) => t.function.name).sort();
  assert.deepEqual(offered, ["click", "observe", "open_app", "press_key", "scroll", "type_text", "wait_for"]);
});

test("a denied step does not run, and the planner learns why", async () => {
  const llm = await fakeLLM([typeCall(), [text("The user declined.")]]);
  const s = await service(llm.url);
  const { run_id } = await (await s.post("/agent/task", TASK)).json();
  const held = await s.until(run_id, (t) => t.pending.length === 1);
  await s.post("/agent/task/approve", { run_id, approval_id: held.pending[0].approval_id, allow: false, reason: "the user said no" });
  const done = await s.until(run_id, (t) => t.state !== "running");
  s.close(); llm.close();
  assert.deepEqual(s.x.log, []);
  assert.match(JSON.stringify(llm.requests[1].messages), /the step was not run: the user said no/);
  assert.equal(done.steps.at(-1).state, "failed");
});

test("an app outside the task's list is refused without asking", async () => {
  const llm = await fakeLLM([typeCall("Terminal"), [text("Not allowed.")]]);
  const s = await service(llm.url);
  const { run_id } = await (await s.post("/agent/task", TASK)).json();
  const done = await s.until(run_id, (t) => t.state !== "running");
  s.close(); llm.close();
  assert.deepEqual(s.x.log, []);
  assert.match(done.steps[0].note, /may only use Calculator/);
});

test("a task never stops the run in progress, and the user's own run stops a task", async () => {
  const llm = await fakeLLM([typeCall(), [text("ok")]]);
  const s = await service(llm.url);
  const { run_id } = await (await s.post("/agent/task", TASK)).json();
  await s.until(run_id, (t) => t.pending.length === 1);
  const busy = await s.post("/agent/task", TASK);
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).run_id, run_id);
  await s.post("/agent", { instruction: "something else" });
  const stopped = await s.until(run_id, (t) => t.state !== "running");
  s.close(); llm.close();
  assert.equal(stopped.state, "stopped");
  assert.deepEqual(stopped.pending, []);
  assert.deepEqual(s.x.log.filter(([k]) => k === "type"), []);
});

test("bad bodies, unknown tasks and a missing planner get clear answers", async () => {
  const s = await service("http://127.0.0.1:9/v1", { providers: [] });
  assert.equal((await s.post("/agent/task", { instruction: "x" })).status, 400);
  assert.equal((await s.post("/agent/task", { ...TASK, max_turns: 99 })).status, 400);
  assert.equal((await s.post("/agent/task", { ...TASK, approve: "never" })).status, 400);
  const none = await s.post("/agent/task", TASK);
  assert.equal(none.status, 503);
  assert.equal((await none.json()).reason, "no_planner");
  assert.equal((await fetch(`${s.base}/agent/task?run_id=nope`)).status, 404);
  assert.equal((await s.post("/agent/task/approve", { run_id: "nope", approval_id: "x", allow: true })).status, 404);
  s.close();
});

test("elementLine names the element a click targets", () => {
  const state = "0 standard window Calculator\n\t7 text Description: Edit field, Value: 0\n\t17 button Description: 5, ID: Five";
  assert.equal(elementLine(state, 17), "17 button Description: 5, ID: Five");
  assert.equal(elementLine(state, 3), null);
  assert.equal(elementLine(null, 1), null);
});
