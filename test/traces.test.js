import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TraceLog, dayOf } from "../src/telemetry/traces.js";
import { Lifecycle, permissionsOf } from "../src/telemetry/lifecycle.js";
import { UsageLog } from "../src/telemetry/usage.js";
import { eventRecord, runRecord } from "../src/telemetry/record.js";
import { AccountStore } from "../src/account/store.js";
import { tracesCommand, findTrace } from "../src/telemetry/cli.js";

const SECRETS = ["删除相册最后一张照片", "王小明", "/Users/alice", "hunter2", "Invoice"];
const tick = () => new Promise((r) => setImmediate(r));
const jsonl = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const ID = "11111111-2222-4333-8444-555555555555";

function account(token = "osd_t") {
  const dir = mkdtempSync(join(tmpdir(), "osd-tr-"));
  const store = new AccountStore(join(dir, "account.json"));
  if (token) store.save({ token });
  return { dir, account: { store, get token() { return store.load().token ?? null; }, api: { base: "https://example.invalid" } } };
}

// One built-in run as RunManager.publish sends it.
function play(tr, run) {
  const e = (x) => tr.event({ run_id: run.id, t: Date.now(), ...x });
  e({ type: "status", state: "planning" });
  e({ type: "text", delta: "先看看 " });
  e({ type: "text", delta: "Photos" });
  e({ type: "tool", name: "observe", args: { app: "com.apple.Photos" }, state: "started" });
  e({ type: "tool", name: "observe", state: "done", ms: 120, note: "ok: state of Photos follows 王小明" });
  e({ type: "turn", n: 1, ms: 900, first_token_ms: 300, tool_calls: ["observe"] });
  e({ type: "tool", name: "press_key", args: { app: "com.apple.Photos", key: "cmd+Delete" }, state: "started" });
  e({ type: "tool", name: "press_key", state: "failed", ms: 40, note: "error: no element \"Invoice\" in /Users/alice" });
  e({ type: "turn", n: 2, ms: 700, first_token_ms: 200, tool_calls: ["press_key"] });
  run.result = { ok: true, state: "done", turns: 3, tool_calls: 2, ms: 2500 };
  e({ type: "final", ok: true, text: "已删除 hunter2", turns: 3, tool_calls: 2, ms: 2500 });
}

test("traces: a run's events, header and index land locally with the user's words", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-traces-"));
  const run = { id: ID, instruction: SECRETS[0], provider: "openskydive-cloud", threadId: "t1" };
  const tr = new TraceLog({ dir, lookup: (id) => id === ID ? { instruction: run.instruction, provider: run.provider, model: "Mars-1.8 Ember", thread_id: "t1", kind: "agent", result: run.result } : null, info: { app_version: "9.9.9" } });
  play(tr, run);
  await tick();
  const [index] = jsonl(join(dir, "index.jsonl"));
  assert.equal(index.run_id, ID);
  assert.equal(index.instruction, SECRETS[0]);
  assert.deepEqual(index.apps, ["com.apple.Photos"]);
  const lines = jsonl(join(dir, index.file));
  assert.equal(lines[0].type, "run_start");
  assert.equal(lines[0].instruction, SECRETS[0]);
  assert.equal(lines[0].model, "Mars-1.8 Ember");
  assert.ok(lines.some((l) => l.type === "text" && l.text === "先看看 Photos" && l.turn === 1));
  assert.ok(lines.some((l) => l.type === "tool" && l.state === "failed" && /Invoice/.test(l.note)));
  assert.equal(lines.at(-1).type, "final");
  assert.equal(findTrace(dir, ID.slice(0, 8)), join(dir, index.file));
  const out = [];
  assert.equal(tracesCommand({ traces: dir }, ["show", ID.slice(0, 8)], (s) => out.push(s)), 0);
  assert.ok(out.some((s) => /press_key failed/.test(s)));
});

test("traces: the uploaded run carries the trajectory as codes only, under the run's id", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-traces-"));
  const { account: acc, dir: adir } = account();
  const run = { id: ID };
  const tr = new TraceLog({ dir, lookup: () => ({ instruction: SECRETS[0], kind: "agent", result: run.result }) });
  const usage = new UsageLog({ account: acc, file: join(adir, "q.jsonl"), device: () => ({}), traces: tr });
  play(tr, run);
  usage.run({ result: run.result, message: "", apps: ["com.apple.Photos"], planner: "hosted:Mars-1.8 Ember", at: Date.now() });
  const [rec] = usage.read();
  assert.equal(rec.id, ID);
  assert.deepEqual(rec.trace, [
    { t: "tool", n: 1, tool: "observe", app: "com.apple.photos", ok: true, error_code: null, ms: 120 },
    { t: "turn", n: 1, model_ms: 900, first_token_ms: 300, calls: 1 },
    { t: "tool", n: 2, tool: "press_key", app: "com.apple.photos", ok: false, error_code: "not_found", ms: 40 },
    { t: "turn", n: 2, model_ms: 700, first_token_ms: 200, calls: 1 },
  ]);
  const body = JSON.stringify(rec);
  for (const s of SECRETS) assert.ok(!body.includes(s), `leaked ${s}`);
  assert.ok(!body.includes("cmd+Delete"));
});

test("traces: trajectory entries are rebuilt from allowed fields only", () => {
  const r = runRecord({ result: { ok: false, state: "error" }, at: Date.now(), id: "not-a-uuid", trace: [
    { t: "tool", n: 0, tool: "x" }, { t: "tool", n: 1, tool: "rm -rf /", app: "王小明的 Mac", ok: false, error: "hunter2 timed out", ms: 5, extra: "x" }, { t: "weird", text: "hunter2" }] });
  assert.notEqual(r.id, "not-a-uuid");
  assert.deepEqual(r.trace, [{ t: "tool", n: 1, tool: "other", app: "other", ok: false, error_code: "timeout", ms: 5 }]);
});

test("traces: MCP actions go to the day's mcp.jsonl; a run's own actions do not", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-traces-"));
  const { account: acc } = account(null);
  const usage = new UsageLog({ account: acc, file: join(dir, "q.jsonl"), device: () => ({}), traces: new TraceLog({ dir }) });
  usage.action({ tool: "act", app: "com.apple.calculator", steps: [{ type: "12" }], ok: true, at: Date.now(), ms: 3, client: "claude-code" });
  usage.action({ tool: "act", app: "x", steps: [], ok: true, at: Date.now(), ms: 3, client: "agent" });
  const lines = jsonl(join(dir, dayOf(new Date()), "mcp.jsonl"));
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].steps, [{ type: "12" }]);
  assert.equal(usage.read().length, 0); // signed out: nothing queued
});

test("install path: events wait while signed out and join the queue at sign-in", () => {
  const { account: acc, dir } = account(null);
  const usage = new UsageLog({ account: acc, file: join(dir, "q.jsonl"), device: () => ({}), pending: join(dir, "pending.jsonl") });
  usage.event(eventRecord({ name: "install" }));
  usage.event(eventRecord({ name: "launch", ax: false, screen: true, helper: true }));
  assert.equal(usage.read().length, 0);
  acc.store.save({ token: "osd_t" });
  usage.signedIn();
  const q = usage.read();
  assert.deepEqual(q.map((r) => r.name), ["install", "launch", "sign_in"]);
  assert.equal(q[1].ok, false);
  assert.equal(q[1].error_code, "permission");
  assert.ok(!existsSync(join(dir, "pending.jsonl")));
  // Turned off: nothing is queued or held.
  acc.store.update({ usage_log: false });
  usage.event(eventRecord({ name: "permission", ax: true }));
  assert.equal(usage.read().length, 3);
});

test("install path: install, update, launch and a permission change", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-lc-"));
  const sent = [];
  let lines = ["executor[native, active]  helper answers", "executor[native, active]  accessibility: ok", "executor[native, active]  screen recording: NOT GRANTED (permission: screen)"];
  const mk = (version) => new Lifecycle({ usage: { event: (r) => sent.push(r) }, file: join(dir, "install.json"), version, check: async () => lines,
    deps: { setTimeout: () => null, setInterval: () => null } });
  const a = mk("0.1.1");
  a.start();
  await a.runCheck(true);
  await a.runCheck(false); // unchanged: nothing
  lines = lines.map((l) => l.replace(/NOT GRANTED.*/, "ok"));
  await a.runCheck(false);
  const b = mk("0.1.2");
  b.start();
  assert.deepEqual(sent.map((r) => r.name), ["install", "launch", "permission", "update"]);
  assert.deepEqual([sent[1].ax, sent[1].screen, sent[1].helper, sent[1].error_code], [true, false, true, "permission"]);
  assert.equal(sent[2].ok, true);
  assert.equal(sent[3].from_version, "0.1.1");
});

test("install path: doctor lines become booleans, the inactive backend ignored", () => {
  assert.deepEqual(permissionsOf(["executor[chatgpt]  computer-use runtime found", "executor[native, active]  NOT READY: OpenSkydiveNative.app not found"]), { ax: null, screen: null, helper: false });
  assert.deepEqual(permissionsOf(["executor[native, active]  helper answers", "executor[native, active]  accessibility: NOT GRANTED (permission: accessibility)", "executor[native, active]  screen recording: ok"]), { ax: false, screen: true, helper: true });
});

test("traces: old day folders are pruned", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-traces-"));
  for (const d of ["2020-01-01", dayOf(new Date())]) { mkdirSync(join(dir, d)); writeFileSync(join(dir, d, "x.jsonl"), "{}\n"); }
  new TraceLog({ dir }).prune();
  assert.deepEqual(readdirSync(dir), [dayOf(new Date())]);
});

test("traces: the status after final stays in the run's file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-traces-"));
  const run = { id: ID };
  const tr = new TraceLog({ dir, lookup: () => ({ instruction: "x", result: run.result }) });
  play(tr, run);
  tr.event({ run_id: ID, t: Date.now(), type: "status", state: "done" });
  await tick();
  const files = readdirSync(join(dir, dayOf(new Date())));
  assert.equal(files.length, 1);
  assert.equal(jsonl(join(dir, dayOf(new Date()), files[0])).at(-1).state, "done");
  assert.equal(jsonl(join(dir, "index.jsonl")).length, 1);
});

test("usage log: executor answers seen in real runs get their codes", async () => {
  const { errorCode } = await import("../src/telemetry/record.js");
  assert.equal(errorCode("failed: native type: screen-locked: the Mac's screen is locked; unlock it"), "permission");
  assert.equal(errorCode("error: native ax: not-found: no accessible window for Numbers"), "not_found");
  assert.equal(errorCode("native click: broken pipe somewhere"), "executor");
});
