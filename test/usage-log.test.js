import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actionRecord, runRecord, errorCode, appId, sourceOf, plannerOf } from "../src/telemetry/record.js";
import { UsageLog, MAX_QUEUE } from "../src/telemetry/usage.js";
import { AccountStore } from "../src/account/store.js";
import { Runtime } from "../src/tools.js";
import { FakeExecutor } from "./fake-llm.js";

const SECRETS = ["hunter2", "王小明", "/Users/alice", "secret.docx", "Invoice", "Send to Alice", "Quarterly"];
const DEVICE = { app_version: "test", platform: "darwin", os_version: "27.2", arch: "arm64", executor: "native", locale: "en" };

function signedIn({ token = "osd_test", usage_log } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-usage-"));
  const store = new AccountStore(join(dir, "account.json"));
  store.save({ token, account: { user_id: "u1" }, ...(usage_log !== undefined && { usage_log }) });
  const account = { store, get token() { return store.load().token ?? null; }, api: { base: "https://example.invalid" } };
  return { dir, account, file: join(dir, "usage-queue.jsonl") };
}

function fakeFetch(statuses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const s = statuses.length > 1 ? statuses.shift() : statuses[0];
    if (s === "throw") throw new Error("network down");
    return { ok: s >= 200 && s < 300, status: s };
  };
  fn.calls = calls;
  return fn;
}

test("usage log: error text becomes a code, never text", () => {
  assert.equal(errorCode('no element "Invoice for 王小明" in Mail'), "not_found");
  assert.equal(errorCode("native click timed out after 5000 ms"), "timeout");
  assert.equal(errorCode('condition {"ax_contains":"E2E-x"} not met in 1500 ms (3 polls)'), "timeout");
  assert.equal(errorCode("interrupted after typing 3 of 9 characters"), "aborted");
  assert.equal(errorCode("Mail is not running: it was quit 3 s ago"), "app_not_running");
  assert.equal(errorCode("vision could not place \"the blue button\" (none)"), "vision");
  assert.equal(errorCode("nothing drawn: macOS dropped the mouse events because this service process"), "permission");
  assert.equal(errorCode("Mail's element indices may have changed: another agent read it"), "renumbered");
  assert.equal(errorCode("something odd"), "other");
});

test("usage log: apps, sources and planners keep only identifier characters", () => {
  assert.equal(appId("/Applications/Microsoft Excel.app"), "microsoft-excel");
  assert.equal(appId("C:\\Program Files\\JianyingPro\\JianyingPro.exe"), "jianyingpro.exe");
  assert.equal(appId("com.apple.calculator"), "com.apple.calculator");
  assert.equal(appId("Quarterly report — 王小明.xlsx"), "other");
  assert.equal(sourceOf("claude-code"), "mcp:claude-code");
  assert.equal(sourceOf("resident"), "resident");
  assert.equal(sourceOf("claude-code-channel"), "channel");
  assert.equal(sourceOf("my client <script>"), "mcp:other");
  assert.equal(plannerOf("hosted:Mars-1.8 Ember"), "hosted:mars-1.8-ember");
  assert.equal(plannerOf("hosted:王"), "byok");
});

test("usage log: an action keeps step kinds, not their values", () => {
  const r = actionRecord({
    tool: "act", app: "Mail", client: "codex", at: 0, ms: 12.4, ok: false,
    steps: [{ type: "hunter2" }, { click: { id: "Send to Alice" } }, { key: "cmd+s" }],
    failed: { i: 1, error: 'no element "Send to Alice" in /Users/alice/secret.docx', step: { click: { id: "Send to Alice" } } },
  });
  assert.deepEqual(Object.keys(r).sort(), ["app", "at", "error_code", "failed_step", "id", "kind", "ms", "ok", "primitives", "source", "steps", "tool"]);
  assert.deepEqual(r.primitives, ["type", "click", "key"]);
  assert.equal(r.failed_step, 1);
  assert.equal(r.error_code, "not_found");
  assert.equal(r.ms, 12);
  for (const s of SECRETS) assert.ok(!JSON.stringify(r).includes(s), s);
});

test("usage log: a run records its outcome and counts", () => {
  const r = runRecord({ result: { ok: false, state: "error", turns: 4, tool_calls: 7, ms: 900 }, message: "paused: every call failed", apps: ["Mail", "/Applications/Numbers.app", "Mail"], planner: "local", at: 0 });
  assert.equal(r.outcome, "paused");
  assert.deepEqual(r.apps, ["mail", "numbers"]);
  assert.equal(r.source, "agent");
  const stopped = runRecord({ result: { ok: false, state: "stopped", ms: 5 }, planner: "byok", at: 0 });
  assert.equal(stopped.error_code, "aborted");
  const done = runRecord({ result: { ok: true, state: "done", ms: 5 }, planner: "byok", at: 0 });
  assert.equal(done.error_code, null);
});

test("usage log: a failed MCP act through the runtime queues no user text", async () => {
  const x = new (class extends FakeExecutor {
    async ax() { return "0 window Quarterly report — 王小明.xlsx"; }
    async click() { throw new Error('no element "Send to Alice" in /Users/alice/Invoice secret.docx'); }
    async reset() {}
  })();
  const rt = new Runtime({ pollMs: 5 }, { executor: x, vision: {}, log() {} });
  const { account, file } = signedIn();
  rt.usage = new UsageLog({ account, file, device: () => DEVICE, deps: { fetch: fakeFetch([200]) } });
  const res = await rt.call("act", { app: "/Applications/Numbers.app", steps: [{ type: "hunter2" }, { click: [10, 10] }], state: "none" }, "claude-code");
  assert.equal(res.isError, true);
  const raw = readFileSync(file, "utf8");
  for (const s of SECRETS) assert.ok(!raw.includes(s), `${s} leaked into the queue`);
  const [r] = rt.usage.read();
  assert.equal(r.app, "numbers");
  assert.equal(r.source, "mcp:claude-code");
  assert.equal(r.ok, false);
  assert.equal(r.error_code, "not_found");
});

test("usage log: nothing is recorded signed out or turned off", () => {
  const off = signedIn({ usage_log: false });
  const log = new UsageLog({ account: off.account, file: off.file, device: () => DEVICE });
  log.action({ tool: "act", app: "Mail", ok: true, at: 0, ms: 1, client: "x" });
  assert.equal(existsSync(off.file), false);
  const out = signedIn({ token: null });
  const log2 = new UsageLog({ account: out.account, file: out.file, device: () => DEVICE });
  log2.action({ tool: "act", app: "Mail", ok: true, at: 0, ms: 1, client: "x" });
  assert.equal(existsSync(out.file), false);
});

test("usage log: a batch is sent once and leaves the queue", async () => {
  const { account, file } = signedIn();
  const fetch = fakeFetch([200]);
  const log = new UsageLog({ account, file, device: () => DEVICE, deps: { fetch } });
  for (let i = 0; i < 3; i++) log.action({ tool: "observe", app: "Mail", ok: true, at: 0, ms: 1, client: "x" });
  assert.deepEqual(await log.flush(), { sent: 3 });
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, "https://example.invalid/api/openskydive/usage");
  assert.equal(fetch.calls[0].init.headers.authorization, "Bearer osd_test");
  assert.deepEqual(fetch.calls[0].body.device, DEVICE);
  assert.equal(fetch.calls[0].body.records.length, 3);
  assert.equal(log.size(), 0);
});

test("usage log: a 5xx keeps the batch and backs off; a 401 clears; a 404 drops", async () => {
  let now = 0;
  const { account, file } = signedIn();
  const fetch = fakeFetch([503, 503, 200]);
  const log = new UsageLog({ account, file, device: () => DEVICE, deps: { fetch, now: () => now } });
  log.action({ tool: "act", app: "Mail", ok: true, at: 0, ms: 1, client: "x" });
  await log.flush();
  assert.equal(log.size(), 1);
  assert.equal(log.retryAt, 30_000);
  await log.flush(); // still backing off: no call
  assert.equal(fetch.calls.length, 1);
  now = 30_000;
  await log.flush();
  assert.equal(log.retryAt, 90_000); // doubled
  now = 90_000;
  assert.deepEqual(await log.flush(), { sent: 1 });

  const b = signedIn();
  const gone = new UsageLog({ account: b.account, file: b.file, device: () => DEVICE, deps: { fetch: fakeFetch([401]) } });
  gone.action({ tool: "act", app: "Mail", ok: true, at: 0, ms: 1, client: "x" });
  await gone.flush();
  assert.equal(existsSync(b.file), false);

  const c = signedIn();
  const old = new UsageLog({ account: c.account, file: c.file, device: () => DEVICE, deps: { fetch: fakeFetch([404]) } });
  old.action({ tool: "act", app: "Mail", ok: true, at: 0, ms: 1, client: "x" });
  await old.flush();
  assert.equal(old.size(), 0);
});

test("usage log: the queue keeps the newest records; turning it off deletes them", () => {
  const { account, file } = signedIn();
  const log = new UsageLog({ account, file, device: () => DEVICE, deps: { fetch: fakeFetch(["throw"]) } });
  log.flush = async () => ({ sent: 0 }); // keep this test offline and synchronous
  for (let i = 0; i < MAX_QUEUE + 501; i++) log.action({ tool: "act", app: `app${i}`, ok: true, at: 0, ms: 1, client: "x" });
  const kept = log.read();
  assert.equal(kept.length, MAX_QUEUE);
  assert.equal(kept.at(-1).app, `app${MAX_QUEUE + 500}`);
  log.setEnabled(false);
  assert.equal(existsSync(file), false);
  assert.deepEqual(log.status(), { usage_log: false, usage_queued: 0 });
});

test("usage log: a built-in run records each action and the run, with no words", async () => {
  const { fakeLLM, call, text } = await import("./fake-llm.js");
  const { RunManager } = await import("../src/agent/runs.js");
  const { Engine } = await import("../src/engine.js");
  const llm = await fakeLLM([
    [call(0, { id: "t", function: { name: "type_text", arguments: '{"app": "Calculator", "text": "hunter2"}' } })],
    [text("Done: typed hunter2 for 王小明.")],
  ]);
  const provider = { name: "fake", baseUrl: llm.url, model: "m" };
  const got = [];
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  rt.usage = { action: (f) => got.push(actionRecord(f)), run: (f) => got.push(runRecord(f)) };
  const runs = new RunManager(rt);
  const run = runs.start("type hunter2 into Calculator");
  await run.closed;
  llm.close?.();
  const [action, done] = got;
  assert.equal(action.kind, "action");
  assert.equal(action.source, "agent");
  assert.equal(action.app, "calculator");
  assert.deepEqual(action.primitives, ["type"]);
  assert.equal(done.kind, "run");
  assert.equal(done.outcome, "done");
  assert.deepEqual(done.apps, ["calculator"]);
  assert.equal(done.planner, "local"); // the fake model listens on 127.0.0.1
  for (const s of SECRETS) assert.ok(!JSON.stringify(got).includes(s), s);
});
