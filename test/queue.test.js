// Multi-agent queueing: lanes drop a request whose client left, name who runs and waits; the desk
// orders foreground actions across processes; element indices another agent renumbered are refused;
// bringing an app to the front waits for a drawing in progress.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lanes } from "../src/lanes.js";
import { Runtime } from "../src/tools.js";
import { holdDesk, deskStatus } from "../src/desk.js";
import { deskLines, laneLines } from "../src/queue-view.js";
import { DelegateRun } from "../src/agent/delegate.js";
import { gate } from "./fake-brain.js";

const tick = () => new Promise((ok) => setTimeout(ok, 5));
const deskDir = () => mkdtempSync(join(tmpdir(), "osd-desk-"));

test("lanes: a waiting request whose client went away leaves without running", async () => {
  const lanes = new Lanes();
  const g = gate();
  const ran = [];
  const p1 = lanes.run("calc", async () => { await g.p; ran.push(1); }, { label: "a act Calculator" });
  const ctl = new AbortController();
  const p2 = lanes.run("calc", async () => { ran.push(2); }, { label: "b act Calculator", signal: ctl.signal });
  const p3 = lanes.run("calc", async ({ waitedMs }) => { ran.push(3); return waitedMs; }, { label: "c act Calculator" });
  await tick();
  const d = lanes.detail();
  assert.deepEqual(d.running.map((r) => r.label), ["a act Calculator"]);
  assert.deepEqual(d.waiting.map((r) => [r.lane, r.label]), [["calc", "b act Calculator"], ["calc", "c act Calculator"]]);
  ctl.abort();
  await assert.rejects(p2, /cancelled while queued/);
  g.open();
  await p1;
  assert.ok((await p3) >= 0);
  assert.deepEqual(ran, [1, 3]);
  assert.deepEqual(lanes.detail(), { running: [], waiting: [] });
  const gone = new AbortController();
  gone.abort();
  await assert.rejects(lanes.run("calc", async () => ran.push(4), { signal: gone.signal }), /cancelled/);
  assert.deepEqual(ran, [1, 3]);
});

test("desk: first come, first served across holders; a waiter can give up its turn", async () => {
  const dir = deskDir();
  const first = await holdDesk("agent-a act Notes (foreground)", { dir, pollMs: 5 });
  const order = [];
  const second = holdDesk("agent-b open_app Safari (foreground)", { dir, pollMs: 5 }).then((h) => { order.push("b"); return h; });
  const ctl = new AbortController();
  const third = holdDesk("agent-c act Paint (foreground)", { dir, pollMs: 5, signal: ctl.signal });
  await tick();
  assert.deepEqual(order, []);
  const st = deskStatus(dir);
  assert.equal(st.holder.label, "agent-a act Notes (foreground)");
  assert.equal(st.waiting.length, 2);
  assert.match(deskLines(st).join("\n"), /held .* agent-a act Notes[\s\S]*waiting 1 .* agent-b/);
  ctl.abort();
  await assert.rejects(third, /cancelled while waiting for the desk/);
  first.release();
  const b = await second;
  assert.match(b.behind, /agent-a act Notes \(foreground\) \(pid \d+\)/);
  b.release();
  assert.deepEqual(deskStatus(dir), { holder: null, waiting: [] });
});

class Fake {
  constructor() { this.concurrent = true; this.log = []; this.gates = new Map(); }
  laneKey(app) { return Promise.resolve(`pid:${app.toLowerCase()}`); }
  async ax(app) { return `0 window ${app}`; }
  async click(app, t) { this.log.push(`click ${app} ${t}`); await this.gates.get(app)?.p; }
  async raise(app) { this.log.push(`raise ${app}`); return true; }
  async reset() {}
  lastSize() { return null; }
}
const rtWith = (x, deps = {}) => new Runtime({ pollMs: 5 }, { executor: x, vision: {}, log() {}, ...deps });

test("runtime: element indices read by one agent are refused to another until it reads again", async () => {
  const x = new Fake();
  const rt = rtWith(x);
  const click = (owner, i) => rt.call("act", { app: "Notes", steps: [{ click: i }], state: "none" }, owner.split(":")[1], { owner });
  assert.equal((await rt.call("observe", { app: "Notes" }, "a", { owner: "session:a" })).isError, undefined);
  assert.equal((await click("session:a", 3)).isError, false, "its own read");
  assert.equal((await rt.call("observe", { app: "Notes" }, "b", { owner: "session:b" })).isError, undefined);
  const r = await click("session:a", 3);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /another agent \(b observe Notes\) read or changed it.*nothing ran.*Observe Notes again/);
  assert.deepEqual(x.log, ["click Notes 3"], "the refused click never reached the app");
  const xy = await rt.call("act", { app: "Notes", steps: [{ click: [5, 5] }], state: "none" }, "a", { owner: "session:a" });
  assert.equal(xy.isError, false, "pixel clicks do not depend on indices");
  assert.equal((await click("session:a", 3)).isError, false, "after its own call the app is its own again");
});

test("runtime: the service's foreground request holds the host-wide desk; background requests do not", async () => {
  const dir = deskDir();
  const x = new Fake();
  const rt = rtWith(x, { desk: "front", deskDir: dir });
  const other = await holdDesk("another process draws", { dir, pollMs: 5 });
  const order = [];
  const front = rt.run(async () => order.push("front"), { exclusive: true, label: "a open_app Safari (foreground)" });
  await tick();
  await rt.run(async () => order.push("background"), { app: "Notes" });
  assert.deepEqual(order, ["background"], "background work runs while the foreground request waits for the other process");
  other.release();
  await front;
  assert.deepEqual(order, ["background", "front"]);
  assert.deepEqual(deskStatus(dir), { holder: null, waiting: [] });
});

test("runtime: a stand-alone Runtime runs one request at a time and holds the desk for each", async () => {
  const dir = deskDir();
  const x = new Fake();
  const rt = rtWith(x, { desk: "all", deskDir: dir });
  x.gates.set("Notes", gate());
  const p1 = rt.call("act", { app: "Notes", steps: [{ click: [1, 1] }], state: "none" }, "a");
  const p2 = rt.call("act", { app: "TextEdit", steps: [{ click: [2, 2] }], state: "none" }, "a");
  await tick();
  assert.deepEqual(x.log, ["click Notes 1,1"], "different apps still wait in a stand-alone Runtime");
  assert.match(deskStatus(dir).holder.label, /a act Notes/);
  x.gates.get("Notes").open();
  await Promise.all([p1, p2]);
  assert.deepEqual(x.log, ["click Notes 1,1", "click TextEdit 2,2"]);
});

test("delegate: bringing an app to the front waits for a drawing in progress", async () => {
  const x = new Fake();
  const rt = rtWith(x);
  rt.engine.x = x;
  const g = gate();
  const draw = rt.run(async () => { x.log.push("draw start"); await g.p; x.log.push("draw end"); }, { exclusive: true, label: "a act Notes (foreground)" });
  const run = Object.assign(Object.create(DelegateRun.prototype), { rt });
  const open = run.open({ app: "Safari", front: true });
  await tick();
  assert.deepEqual(x.log, ["draw start"]);
  assert.match(rt.lanes.detail().waiting[0].label, /open_app Safari \(foreground\)/);
  g.open();
  await Promise.all([draw, open]);
  assert.deepEqual(x.log, ["draw start", "draw end", "raise Safari"]);
});

test("queue view: lane rows name the lane, its age and the request", () => {
  const now = new Date().toISOString();
  assert.deepEqual(laneLines({ running: [], waiting: [] }), ["service lanes: idle"]);
  const lines = laneLines({ running: [{ lane: "pid:7", label: "claude-code act Notes", since: now }], waiting: [{ lane: "exclusive", label: "codex act Paint (foreground)", since: now }] });
  assert.match(lines[0], /running .*\[pid:7\]  claude-code act Notes/);
  assert.match(lines[1], /waiting 1 .*\[exclusive\]  codex act Paint \(foreground\)/);
});
