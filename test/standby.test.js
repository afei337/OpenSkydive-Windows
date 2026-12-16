import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";

// A runtime whose tools answer at once, recording each call.
function fakeRuntime() {
  const provider = { name: "local", baseUrl: "http://127.0.0.1:1/v1", model: "m" };
  const calls = [];
  return {
    cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) },
    engine: { x: {} }, log() {}, calls,
    async call(name, args) {
      calls.push({ name, args });
      return { content: [{ type: "text", text: name === "act" ? JSON.stringify({ ok: true, state: "" }) : "1 AXButton \"7\"" }] };
    },
  };
}

function attach(runs) {
  const sent = [];
  runs.channel.bridges.push({ id: 1, client: "claude-code/test", bridge: "b1", write: (m) => sent.push(m) });
  return sent;
}

const tick = (ms = 5) => new Promise((ok) => setTimeout(ok, ms));

test("a standby reply ends the task, then returns the user's next words instead of a channel push", async () => {
  const runs = new RunManager(fakeRuntime());
  const sent = attach(runs);
  const first = runs.start("move the music 10 s later");
  await tick();
  assert.equal(sent.length, 1);
  const waiting = runs.channel.call("reply", { run_id: first.id, text: "Moved it 10 s later.", standby: true });
  await tick();
  assert.equal(first.result.text, "Moved it 10 s later.");
  const next = runs.steer(first.id, "5 s more"); // the HUD continues a finished run
  const res = await waiting;
  assert.equal(sent.length, 1, "no channel push while the agent stands by");
  assert.match(res.content[0].text, /^Shown to the user\./);
  assert.match(res.content[0].text, new RegExp(`<channel source="openskydive" run_id="${next.id}" kind="task"[^>]*>[\\s\\S]*5 s more`));
  const act = await runs.channel.call("act", { app: "CapCut", steps: [] });
  assert.equal(act.isError, undefined);
  await runs.channel.call("reply", { run_id: next.id, text: "Moved 5 s more." });
  assert.equal(next.result.text, "Moved 5 s more.");
});

test("standby gives up when its caller goes away, and the next task is pushed again", async () => {
  const runs = new RunManager(fakeRuntime());
  const sent = attach(runs);
  const first = runs.start("open Notes");
  await tick();
  const ctl = new AbortController();
  const waiting = runs.channel.call("reply", { run_id: first.id, text: "Open.", standby: true }, ctl.signal);
  await tick();
  ctl.abort();
  assert.match((await waiting).content[0].text, /Standby ended/);
  runs.start("open Calculator", { thread: "new" });
  await tick();
  assert.deepEqual(sent.map((m) => m.type), ["task", "task"]);
});

test("a correction pushed while the agent was deciding stops its next call, once, without repeating the words", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const sent = attach(runs);
  const run = runs.start("move the music 10 s later");
  await tick();
  run.steer("no, 10 s earlier");
  run.hub.send({ type: "steer", run_id: run.id, text: run.takeInbox() }); // what the 4 s push does
  const stale = await runs.channel.call("act", { app: "CapCut", steps: [{ drag: { from: [1, 1], to: [2, 1] } }] });
  assert.equal(rt.calls.length, 0);
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /not run: the user spoke after your last tool result/);
  assert.doesNotMatch(stale.content[0].text, /10 s earlier/);
  assert.equal(sent.at(-1).type, "steer");
  await runs.channel.call("act", { app: "CapCut", steps: [] });
  assert.equal(rt.calls.length, 1);
});

test("a reply with a pushed, unseen correction stays open; a reply to the task just pushed does not wait for itself", async () => {
  const runs = new RunManager(fakeRuntime());
  attach(runs);
  const run = runs.start("type hello");
  await tick();
  run.steer("make it bye");
  run.hub.send({ type: "steer", run_id: run.id, text: run.takeInbox() });
  const early = await runs.channel.call("reply", { run_id: run.id, text: "Typed hello.", standby: true });
  assert.match(early.content[0].text, /not shown as final/);
  assert.equal(run.result, undefined);
  await runs.channel.call("reply", { run_id: run.id, text: "Typed bye." });
  assert.equal(run.result.text, "Typed bye.");

  const quick = runs.start("what time is it?", { thread: "new" });
  await tick();
  const ctl = new AbortController();
  const waiting = runs.channel.call("reply", { run_id: quick.id, text: "Noon.", standby: true }, ctl.signal);
  await tick();
  assert.equal(quick.result.text, "Noon.");
  assert.equal(runs.channel.standby.waiting, true);
  ctl.abort();
  await waiting;
});

test("notes of runs the service handled itself go with the agent's next task, once", async () => {
  const runs = new RunManager(fakeRuntime());
  const sent = attach(runs);
  const first = runs.start("move the music 10 s later");
  await tick();
  await runs.channel.call("reply", { run_id: first.id, text: "Moved." });
  const t = runs.threads.current;
  t.localNotes = ["moved the music 5 s later (fast path)"];
  runs.steer(first.id, "now make it louder");
  await tick();
  assert.match(sent.at(-1).text, /Done by the command bar without you[\s\S]*- moved the music 5 s later[\s\S]*now make it louder/);
  assert.deepEqual(t.localNotes, []);
});

test("standby as the string \"false\" (an agent with an older tool schema) does not wait", async () => {
  const runs = new RunManager(fakeRuntime());
  attach(runs);
  const run = runs.start("open Notes");
  await tick();
  const res = await runs.channel.call("reply", { run_id: run.id, text: "Open.", standby: "false" });
  assert.equal(res.content[0].text, "Shown to the user.");
  assert.equal(runs.channel.standby.waiting, false);
});

test("a reply for a run lost in a service restart still reaches the command bar as that run's final event", async () => {
  const runs = new RunManager(fakeRuntime());
  attach(runs);
  const out = [];
  runs.subscribe((e) => out.push(e));
  const res = await runs.channel.call("reply", { run_id: "lost-run", text: "背景音乐已往后挪 10 秒。", standby: true });
  assert.equal(res.isError, undefined);
  assert.match(res.content[0].text, /restarted/);
  assert.deepEqual(out.filter((e) => e.run_id === "lost-run").map((e) => e.type), ["final", "status"]);
  assert.equal(runs.channel.standby.waiting, false);
});
