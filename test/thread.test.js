import { test } from "node:test";
import assert from "node:assert/strict";
import { Thread, renderContext, withContext } from "../src/agent/thread.js";
import { record } from "../src/agent/record.js";
import { limitsFor, tokens, SCREENSHOT_DROPPED, STATE_SUPERSEDED } from "../src/agent/projection.js";
import { scheduleObservation, transcript, parseObservations } from "../src/agent/observer.js";
import { ScriptBrain, tc } from "./fake-brain.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x30, 0x01, 0xcc, 0, 0, 0]);
const big = (app, n) => Array.from({ length: 40 }, (_, k) => `\t${k} button Description: ${app} key ${k} turn ${n}`).join("\n");

// One instruction, then `turns` tool turns alternating two apps, each with an AX state and a screenshot.
function busyThread(turns) {
  const t = new Thread();
  const seen = new Map();
  t.push({ role: "user", content: "do the thing" }, { kind: "instruction" });
  for (let n = 0; n < turns; n++) {
    const app = n % 2 ? "Notes" : "Calculator";
    record(t, "", [{ call: tc(`c${n}`, "observe", { app, screenshot: true }), app, text: "ok", state: big(app, n), image: JPEG }], seen, "r");
  }
  return t;
}

// Every assistant tool call is followed at once by its results, in order.
function assertPairs(messages) {
  messages.forEach((m, i) => {
    if (!m.tool_calls?.length) return;
    const ids = messages.slice(i + 1, i + 1 + m.tool_calls.length).map((x) => x.role === "tool" && x.tool_call_id);
    assert.deepEqual(ids, m.tool_calls.map((c) => c.id), `results of message ${i}`);
  });
}

test("below the threshold the request is the raw log", () => {
  const t = busyThread(3);
  const limits = limitsFor(32768);
  assert.equal(t.prune("sys", limits), 0);
  const req = t.project("sys");
  assert.equal(req.length, 1 + t.log.length);
  assert.equal(req.filter((m) => Array.isArray(m.content)).length, 3, "all screenshots are sent");
  assert.ok(!JSON.stringify(req).includes('"meta"'), "metadata never reaches a request");
});

test("above the threshold pruning keeps pairs, the last two screenshots and the newest state per app", () => {
  const t = busyThread(12);
  const limits = limitsFor(12000);
  const before = tokens(JSON.stringify(t.project("sys")));
  assert.ok(t.prune("sys", limits) > 0);
  const req = t.project("sys");
  assert.ok(tokens(JSON.stringify(req)) < before);
  assertPairs(req);
  assert.equal(req.length, 1 + t.log.length, "no message is removed");
  assert.equal(req.filter((m) => Array.isArray(m.content)).length, 2, "the last two screenshots stay");
  assert.ok(req.some((m) => m.content === SCREENSHOT_DROPPED));
  const states = req.filter((m) => m.role === "tool" && m.content.includes("App state now"));
  assert.deepEqual(states.map((m) => m.tool_call_id), ["c10", "c11"], "only the newest state of each app stays");
  assert.ok(req.some((m) => m.role === "tool" && m.content.endsWith(STATE_SUPERSEDED)));
  // The prefix is stable: another small turn below the high-water mark prunes nothing.
  record(t, "", [{ call: tc("x", "press_key", { app: "Calculator", key: "Escape" }), app: "Calculator", text: "ok" }], new Map(), "r");
  assert.equal(t.prune("sys", limits), 0);
  assert.deepEqual(t.project("sys").slice(0, req.length), req);
});

test("the observer sees no images, trees or indices; activation replaces the observed prefix", async () => {
  const t = busyThread(10);
  t.push({ role: "assistant", content: "Done: 42." }, { kind: "answer" });
  t.push({ role: "user", content: "now 7" }, { kind: "instruction" });
  t.push({ role: "assistant", content: "Typed 7." }, { kind: "answer" });
  const brain = new ScriptBrain([{ text: "Date: x\n* 🔴 (10:00) User asked: \"do the thing\" on element 17\n* ✅ (10:01) Result 42\n<current-task>\nPrimary: type 7\n</current-task>" }]);
  const limits = limitsFor(8000);
  await scheduleObservation(t, brain, limits);
  const sent = brain.requests[0].messages[1].content;
  assert.doesNotMatch(sent, /App state now|base64|key 3 turn/);
  assert.match(sent, /on screen now: button Description: Calculator key 0 turn 2;/);
  assert.doesNotMatch(sent, /"element":\s*\d/);
  assert.ok(t.pending);
  assert.equal(t.activate(), true);
  assert.equal(t.log[t.observedUntil].content, "now 7", "cut at an instruction, the tail stays raw");
  assert.doesNotMatch(t.observations, /element 17/, "indices are stripped");
  assert.match(t.observations, /^Date: \d{4}-\d\d-\d\d\n\* 🔴/);
  assert.equal(t.currentTask, "Primary: type 7");
  const req = t.project("sys");
  assert.match(req[0].content, /<observations>[\s\S]*Result 42[\s\S]*<current-task>/);
  assert.deepEqual(req.slice(1).map((m) => m.content), ["now 7", "Typed 7."]);
  assert.equal(t.log.slice(0, t.observedUntil).filter((m) => Array.isArray(m.content)).length, 0, "observed images are freed");
});

test("a failed, empty or stale observation keeps raw history", async () => {
  const limits = limitsFor(8000);
  const t = busyThread(10);
  assert.equal(await scheduleObservation(t, new ScriptBrain([() => { throw new Error("down"); }]), limits), undefined);
  await scheduleObservation(t, new ScriptBrain([{ text: "nothing useful" }]), limits);
  assert.equal(t.pending, null);
  await scheduleObservation(t, new ScriptBrain([{ text: "* 🟡 (10:00) fact" }]), limits);
  t.observations = "changed meanwhile";
  assert.equal(t.activate(), false);
  assert.equal(t.observedUntil, 0);
  const small = busyThread(1);
  const brain = new ScriptBrain([{ text: "* x" }]);
  assert.equal(scheduleObservation(small, brain, limitsFor(32768)), null);
  assert.equal(brain.requests.length, 0, "no observer call below the threshold");
});

test("observer output parsing and transcript shape", () => {
  assert.equal(parseObservations("no lines"), null);
  assert.deepEqual(parseObservations("* a\n   -> b\nnoise\n<current-task>\nPrimary: x\n</current-task>"), { lines: ["* a", "   -> b"], currentTask: "Primary: x" });
  const t = new Thread();
  t.push({ role: "user", content: "hi" }, { kind: "instruction", at: Date.parse("2026-12-15T10:05:00") });
  assert.match(transcript(t.log, 0, 1), /^\(10:05\) User: hi$/);
});

test("the HUD context renders as one line before the user's words", () => {
  const c = { pointer: { x: 812.4, y: 430 }, app: "com.apple.calculator", app_name: "Calculator", window_title: "Calculator", element: { role: "AXButton", label: "AC" } };
  assert.equal(renderContext(c), '[Pointer: over Calculator (com.apple.calculator), AXButton "AC", window "Calculator", at screen (812, 430)]');
  assert.equal(withContext("clear this", { pointer: { x: 1, y: 2 } }), "[Pointer: at screen (1, 2)]\nclear this");
  assert.equal(withContext("hi", {}), "hi");
  assert.equal(withContext("hi", undefined), "hi");
  assert.equal(renderContext({ element: { label: 'a "b"\n[c]', value: "3" } }), `[Pointer: "a 'b' c" value "3"]`);
});
