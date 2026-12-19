// The check before an answer (src/agent/verify.js) and the 413 fallback (projection.js shrinkOn413).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Verifier, MAX_ASKS, LOOK_FIRST } from "../src/agent/verify.js";
import { Engine } from "../src/engine.js";

const SET = "System Settings";
const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const asks = (req) => req.messages.filter((m) => m.role === "user" && typeof m.content === "string" && m.content.startsWith("Before you answer"));
const runOf = (brain, extra = {}) => new AgentRun({ id: "r", instruction: "Turn on Dark Mode.", brain, rt: rt(), emit() {}, ...extra });

test("an answer right after an action sends the planner back to observe the app it changed", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, x: 800, y: 90 })] },
    { text: "Dark Mode has been turned on." }, // claimed without looking
    { calls: [tc("o", "observe", { app: SET, screenshot: true })] },
    { text: "Dark Mode is still off: the Light appearance is selected." },
  ]);
  const res = await runOf(brain).start();
  assert.equal(brain.requests.length, 4);
  const [ask] = asks(brain.requests[2]);
  assert.match(ask.content, /you changed "System Settings" and have not looked at it since/);
  assert.match(ask.content, /observe with screenshot true/);
  assert.equal(res.text, "Dark Mode is still off: the Light appearance is selected.", "the answer comes after the check");
});

test("an answer after the planner already looked again is accepted at once", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, element: 7 })] },
    { calls: [tc("o", "observe", { app: SET })] },
    { text: "Dark Mode is on." },
  ]);
  const res = await runOf(brain).start();
  assert.equal(brain.requests.length, 3);
  assert.equal(asks(brain.requests.at(-1)).length, 0);
  assert.equal(res.ok, true);
});

test("the planner is asked at most MAX_ASKS times, then its answer stands", async () => {
  const brain = new ScriptBrain([{ calls: [tc("t", "type_text", { app: SET, text: "dark" })] }, { text: "Done." }]);
  const res = await runOf(brain).start();
  assert.equal(brain.requests.length, 2 + MAX_ASKS);
  assert.equal(res.text, "Done.");
});

test("a question that changes nothing, a run without observe, or verify off is never held up", () => {
  const v = new Verifier();
  const observe = [{ function: { name: "observe" } }];
  assert.equal(v.ask(observe), null, "no action yet");
  v.note([{ call: tc("q", "quit_app", { app: SET }), text: "ok" }, { call: tc("w", "open_app", { app: SET }), text: "ok" }]);
  assert.equal(v.ask(observe), null, "opening or quitting an app is not a change to check");
  v.note([{ call: tc("k", "press_key", { app: SET, key: "Return" }), text: "ok: pressed" }]);
  assert.equal(v.ask([{ function: { name: "click" } }]), null, "nothing to check with");
  assert.match(v.ask(observe), /"System Settings"/);
  const off = new Verifier({ enabled: false });
  off.note([{ call: tc("k", "press_key", { app: SET, key: "Return" }), text: "ok" }]);
  assert.equal(off.ask(observe), null);
});

test("a failed observe does not count as a check; wait_for on the same app does", () => {
  const v = new Verifier();
  const observe = [{ function: { name: "observe" } }];
  v.note([{ call: tc("c", "click", { app: "TextEdit", element: 3 }), text: "ok" }, { call: tc("o", "observe", { app: "TextEdit" }), text: "error: no window" }]);
  assert.match(v.ask(observe), /"TextEdit"/);
  v.note([{ call: tc("w", "wait_for", { app: "textedit", contains: "fish.html" }), text: "ok: held after 1 poll(s)" }]);
  assert.equal(v.ask(observe), null, "app names compare without case");
});

test("HTTP 413: the request is sent again with older screenshots dropped, then none", async () => {
  const images = (req) => req.messages.filter((m) => Array.isArray(m.content) && m.content.some((c) => c.type === "image_url")).length;
  const sizes = [];
  const brain = new ScriptBrain([
    { calls: [tc("o1", "observe", { app: SET, screenshot: true })] },
    { calls: [tc("o2", "observe", { app: SET, screenshot: true })] },
    (req) => { sizes.push(images(req)); if (images(req) > 0) throw new Error('openskydive-cloud: HTTP 413 {"error":"payload_too_large"}'); return { text: "Seen." }; },
  ]);
  const res = await runOf(brain, { instruction: "what does it show?" }).start();
  assert.deepEqual(sizes, [2, 1, 0], "two screenshots, then the newest, then none");
  assert.equal(res.ok, true);
  assert.equal(res.text, "Seen.");
});

test("an HTTP 413 with no screenshot left to drop ends the run with the server's error", async () => {
  const brain = new ScriptBrain([() => { throw new Error('fake: HTTP 413 {"error":"payload_too_large"}'); }]);
  const res = await runOf(brain, { instruction: "hi" }).start();
  assert.equal(res.ok, false);
  assert.match(res.text, /HTTP 413/);
  assert.equal(brain.requests.length, 1);
});

test("judge: a NOT DONE verdict sends the run back; a later DONE lets the answer stand", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, element: 7 })] },
    { calls: [tc("o", "observe", { app: SET, screenshot: true })] },
    { text: "Dark Mode is on." },
    { text: "NOT DONE: the Light appearance is still selected" }, // verdict
    { calls: [tc("c2", "click", { app: SET, element: 9 })] },
    { calls: [tc("o2", "observe", { app: SET, screenshot: true })] },
    { text: "Dark Mode is on now." },
    { text: "DONE" }, // verdict
  ]);
  const res = await runOf(brain, { judge: true }).start();
  assert.equal(brain.requests.length, 8);
  assert.match(brain.requests[3].messages.at(-1).content, /^Review the result as a strict checker/);
  assert.match(brain.requests[4].messages.at(-1).content, /says the task is not done: the Light appearance is still selected/);
  assert.equal(res.ok, true);
  assert.equal(res.text, "Dark Mode is on now.");
});

test("judge: still NOT DONE after MAX_VERDICTS ends the run as not done, not with the claim", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("t", "type_text", { app: "Mail", text: "team@example.com" })] },
    { calls: [tc("o", "observe", { app: "Mail", screenshot: true })] },
    { text: "I have written the email." },
    { text: "NOT DONE: no compose window is open" },
    { calls: [tc("t2", "type_text", { app: "Mail", text: "x" })] },
    { calls: [tc("o2", "observe", { app: "Mail" })] },
    { text: "I have written the email." },
    { text: "NOT DONE: no compose window is open\nmore" },
  ]);
  const res = await runOf(brain, { judge: true, instruction: "write an email" }).start();
  assert.equal(res.ok, false);
  assert.equal(res.text, "Not done: no compose window is open");
});

test("judge: no verdict for a run that changed nothing, and none without judge", async () => {
  const look = new ScriptBrain([{ calls: [tc("o", "observe", { app: SET })] }, { text: "Light is selected." }]);
  await runOf(look, { judge: true, instruction: "which appearance?" }).start();
  assert.equal(look.requests.length, 2);
  const off = new ScriptBrain([{ calls: [tc("c", "click", { app: SET, element: 7 })] }, { calls: [tc("o", "observe", { app: SET })] }, { text: "On." }]);
  await runOf(off).start();
  assert.equal(off.requests.length, 3);
});

test("a 'blocked' answer before any look in this run is sent back once to observe; after a look it stands", async () => {
  const observe = [{ function: { name: "observe" } }];
  const v = new Verifier();
  assert.equal((await v.review(observe, null, "The Mac's screen is locked. Please unlock it.")).push, LOOK_FIRST);
  assert.equal(await v.review(observe, null, "The Mac's screen is locked."), null, "asked once only");
  const seen = new Verifier();
  seen.note([{ call: tc("o", "observe", { app: SET }), text: "ok: state of System Settings follows" }]);
  assert.equal(await seen.review(observe, null, "I cannot find the setting."), null, "it looked, so its answer stands");
  assert.equal(await new Verifier().review(observe, null, "It is 3 PM."), null, "an answer that claims no blocker is not held up");
  assert.equal(await new Verifier().review([], null, "Unable to do that."), null, "nothing to look with");
});
