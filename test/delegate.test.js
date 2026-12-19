import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { DelegateRun } from "../src/agent/delegate.js";
import { modelStatus } from "../src/status.js";
import { claudeArgs, writeConfig, extractModel, configuredFull, configuredClaudeEffort } from "../src/channel/launch.js";
import { readFileSync } from "node:fs";

// A runtime whose act waits until aborted (or `release` is called), recording each call.
function fakeRuntime(agent = {}) {
  const provider = { name: "local", baseUrl: "http://127.0.0.1:1/v1", model: "m" };
  const calls = [];
  let release;
  const rt = {
    cfg: { provider, providers: [provider], agent, logDir: mkdtempSync(join(tmpdir(), "osd-")) },
    engine: { x: {} }, log() {}, calls,
    release: () => release?.(),
    async call(name, args, client, hooks = {}) {
      calls.push({ name, args, client });
      if (name !== "act") return { content: [{ type: "text", text: "1 AXButton \"7\"" }] };
      await new Promise((ok, fail) => {
        release = ok;
        hooks.signal?.addEventListener("abort", () => fail(hooks.signal.reason), { once: true });
      }).catch((e) => { throw e; });
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, state: "" }) }] };
    },
  };
  return rt;
}

function attach(runs) {
  const sent = [];
  runs.channel.bridges.push({ id: 1, client: "claude-code/test", write: (m) => sent.push(m) });
  return sent;
}

const events = (runs) => { const out = []; runs.subscribe((e) => out.push(e)); return out; };
const tick = () => new Promise((ok) => setTimeout(ok, 5));
// The channel's waits use unref'd timers; Node 20's test runner cancels a test whose only pending
// work is such a timer, so a run's end is awaited with a ref'd timer alive.
const held = async (p) => { const t = setInterval(() => {}, 1000); try { return await p; } finally { clearInterval(t); } };

test("with an attached agent, the command bar's words go to it and its reply ends the run", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const sent = attach(runs);
  const ev = events(runs);
  const run = runs.start("open Calculator", { context: { app_name: "Notes" } });
  assert.ok(run instanceof DelegateRun);
  await tick();
  assert.equal(sent[0].type, "task");
  assert.equal(sent[0].run_id, run.id);
  assert.match(sent[0].text, /\[Pointer: over Notes\]\nopen Calculator/);
  const obs = await runs.channel.call("observe", { app: "Calculator" });
  assert.equal(obs.content[0].text, "1 AXButton \"7\"");
  assert.equal(rt.calls[0].client, "claude-code-channel");
  const r = await runs.channel.call("reply", { run_id: run.id, text: "Calculator is open." });
  assert.equal(r.isError, undefined);
  await held(run.closed);
  const final = ev.find((e) => e.type === "final");
  assert.deepEqual([final.ok, final.text, final.run_id], [true, "Calculator is open.", run.id]);
  assert.ok(ev.some((e) => e.type === "tool" && e.name === "observe" && e.state === "done"));
  assert.equal(modelStatus(rt, {}, runs.channel).agent.kind, "mcp");
});

test("a steer aborts the act in flight and reaches the agent as that act's result", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  attach(runs);
  const run = runs.start("compute 100+1");
  await tick();
  const act = runs.channel.call("act", { app: "Calculator", steps: [{ type: "100+1=" }] });
  await tick();
  runs.steer(run.id, "no, 7*7 instead");
  const res = await act;
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /interrupted: steered by the user/);
  assert.match(res.content[0].text, /no, 7\*7 instead/);
  assert.equal(run.result, undefined);
});

test("a reply with unread corrections keeps the run open until the agent replies again", async () => {
  const runs = new RunManager(fakeRuntime());
  attach(runs);
  const run = runs.start("type hello");
  await tick();
  runs.steer(run.id, "make it bye");
  const first = await runs.channel.call("reply", { run_id: run.id, text: "Typed hello." });
  assert.match(first.content[0].text, /make it bye/);
  assert.equal(run.result, undefined);
  await runs.channel.call("reply", { run_id: run.id, text: "Typed bye." });
  assert.equal(run.result.text, "Typed bye.");
});

test("stop ends the run and refuses the agent's later calls for it", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  attach(runs);
  const run = runs.start("long task");
  await tick();
  const act = runs.channel.call("act", { app: "Calculator", steps: [] });
  await tick();
  runs.stop(run.id);
  assert.equal(run.result.state, "stopped");
  assert.match((await act).content[0].text, /stopped this task/);
  const again = await runs.channel.call("reply", { run_id: run.id, text: "done" });
  assert.equal(again.isError, true);
});

test("decider: auto without an agent and local use the built-in planner; mcp without an agent fails clearly", async () => {
  const auto = new RunManager(fakeRuntime());
  auto.reach.mark(auto.rt.cfg.provider, true); // its local model server is running
  assert.equal(auto.channel.delegates({}), false);
  assert.equal(new RunManager(fakeRuntime()).channel.delegates({ decider: "local" }), false);
  const strict = new RunManager(fakeRuntime({ decider: "mcp" }));
  const run = strict.start("anything");
  assert.ok(run instanceof DelegateRun);
  await held(run.closed);
  assert.match(run.result.text, /No agent is connected/);
});

test("openskydive claude loads only the channel bridge and pre-allows its tools", () => {
  const a = claudeArgs("/x/mcp.json", ["--model", "opus"]);
  assert.deepEqual(a.slice(0, 5), ["--mcp-config", "/x/mcp.json", "--strict-mcp-config", "--dangerously-load-development-channels", "server:openskydive"]);
  assert.match(a[6], /mcp__openskydive__act/);
  assert.deepEqual(a.slice(-2), ["--model", "opus"]);
});

test("a call that starts while a correction is unread is not run and returns the correction", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  attach(runs);
  const run = runs.start("compute 100+1");
  await tick();
  runs.steer(run.id, "7*7 instead");
  const res = await runs.channel.call("act", { app: "Calculator", steps: [] });
  assert.equal(rt.calls.length, 0);
  assert.match(res.content[0].text, /not run: the user spoke before this act started[\s\S]*7\*7 instead/);
});

test("a run that starts while the bridge reattaches waits for it instead of falling back", async () => {
  const runs = new RunManager(fakeRuntime());
  runs.channel.lastDetach = Date.now();
  assert.equal(runs.channel.delegates({}), true);
  const run = runs.start("open Notes");
  assert.ok(run instanceof DelegateRun);
  await tick();
  const sent = [];
  const req = { on() {} };
  const res = { writeHead() {}, write: (s) => { if (s.startsWith("data:")) sent.push(JSON.parse(s.slice(5))); } };
  runs.channel.attach(req, res, new URL("http://h/channel/attach?client=claude-code/x"));
  await tick();
  assert.deepEqual([sent[0]?.type, sent[0]?.run_id], ["task", run.id]);
});

test("a restarted service waits for a bridge that was live a moment ago", async () => {
  const rt = fakeRuntime();
  const first = new RunManager(rt);
  first.channel.attach({ on() {} }, { writeHead() {}, write() {} }, new URL("http://h/channel/attach"));
  const restarted = new RunManager(rt); // same logDir: channel-alive was just touched
  assert.equal(restarted.channel.attached(), null);
  assert.equal(restarted.channel.delegates({}), true);
  const plain = new RunManager(fakeRuntime());
  plain.reach.mark(plain.rt.cfg.provider, true); // a running local planner keeps its tasks
  assert.equal(plain.channel.delegates({}), false);
});

test("a delegated run fails soon when its agent disconnects for good", async () => {
  const runs = new RunManager(fakeRuntime());
  let close;
  runs.channel.attach({ on: (_, fn) => (close = fn) }, { writeHead() {}, write() {} }, new URL("http://h/channel/attach"));
  const run = runs.start("long task");
  await tick();
  const t0 = Date.now();
  close();
  await held(run.closed);
  assert.match(run.result.text, /disconnected/);
  assert.ok(Date.now() - t0 < 6000);
});

test("openskydive claude is lean by default: no settings, skills, built-in tools or default prompt", () => {
  const a = claudeArgs("/x/mcp.json", []);
  const at = (f) => a[a.indexOf(f) + 1];
  assert.equal(at("--setting-sources"), "");
  assert.equal(at("--tools"), "");
  assert.ok(a.includes("--disable-slash-commands"));
  assert.match(at("--system-prompt"), /OpenSkydive command-bar decider/);
  assert.equal(JSON.parse(at("--settings")).skipDangerousModePermissionPrompt, true);
  assert.equal(a.filter((x) => x === "--system-prompt").length, 1);
  const own = claudeArgs("/x/mcp.json", ["--system-prompt", "mine"]);
  assert.deepEqual(own.filter((x) => x === "--system-prompt").length, 1);
  assert.equal(own.at(-1), "mine");
  const full = claudeArgs("/x/mcp.json", [], { full: true });
  assert.ok(!full.includes("--setting-sources") && !full.includes("--tools") && !full.includes("--system-prompt"));
  assert.equal(configuredFull({ OPENSKYDIVE_CLAUDE_FULL: "1" }), true);
  assert.equal(configuredFull({ OPENSKYDIVE_CLAUDE_FULL: "0" }), false);
});

test("openskydive claude passes the configured effort unless extra names one", () => {
  const e = (extra, effort) => { const a = claudeArgs("/x/mcp.json", extra, { model: "opus", effort }); return a.filter((x, i) => a[i - 1] === "--effort"); };
  assert.deepEqual(e([], "low"), ["low"]);
  assert.deepEqual(e(["--effort", "high"], "low"), ["high"]);
  assert.deepEqual(e(["--effort=max"], "low"), []);
  assert.deepEqual(e([], "default"), []);
  assert.deepEqual(e([], ""), []);
  assert.equal(configuredClaudeEffort({ OPENSKYDIVE_CLAUDE_EFFORT: "medium" }), "medium");
});

test("openskydive claude --args quotes each flag for a shell", async () => {
  const { shellQuote } = await import("../src/channel/launch.js");
  assert.equal(shellQuote("server:openskydive"), "server:openskydive");
  assert.equal(shellQuote("/a b/mcp.json"), "'/a b/mcp.json'");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
});

test("openskydive claude forwards configured model to args and bridge mcp.json without duplicating --model", () => {
  assert.deepEqual(claudeArgs("/x/mcp.json", [], { model: "sonnet" }).slice(-2), ["--model", "sonnet"]);
  assert.deepEqual(claudeArgs("/x/mcp.json", ["--model", "haiku"], { model: "sonnet" }).filter((x) => x === "--model").length, 1);
  assert.equal(extractModel(["--model=sonnet"]), "sonnet");
  const dir = mkdtempSync(join(tmpdir(), "osd-claude-"));
  const cfg = JSON.parse(readFileSync(writeConfig(dir, { model: "sonnet" }), "utf8"));
  assert.equal(cfg.mcpServers.openskydive.env.OPENSKYDIVE_CLAUDE_MODEL, "sonnet");
});

test("multiple attached bridges report their models and setDecider switches between bridges and local planner", () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const req = { on() {} };
  const res = { writeHead() {}, write() {} };
  runs.channel.attach(req, res, new URL("http://h/channel/attach?client=claude-code/2&model=opus"));
  runs.channel.attach(req, res, new URL("http://h/channel/attach?client=claude-code/2&model=sonnet"));
  assert.equal(runs.channel.label(), "claude-code/2 (sonnet)");
  assert.equal(runs.deciderInfo().bridges.length, 2);
  const firstId = runs.deciderInfo().bridges[0].id;
  runs.setDecider({ bridge_id: firstId });
  assert.equal(runs.channel.label(), "claude-code/2 (opus)");
  const info = runs.setDecider({ decider: "local", provider: "local", claude_model: "sonnet" });
  assert.equal(info.decider, "local");
  assert.equal(info.delegating, false);
  assert.equal(info.claude_model, "sonnet");
  assert.equal(modelStatus(rt, {}, runs.channel).agent.kind, "local");
});
