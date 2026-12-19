import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor, fakeLLM, text, call, finish } from "./fake-llm.js";
import { AgentRun } from "../src/agent/loop.js";
import { ChatBrain } from "../src/agent/chat.js";
import { VideoPump } from "../src/agent/video.js";
import { limitsFor, tokens, STATE_SUPERSEDED, SCREENSHOT_DROPPED } from "../src/agent/projection.js";
import { Engine } from "../src/engine.js";

const manual = () => ({ setInterval: () => ({}), clearInterval() {} });

// ChatBrain with live frames on an executor that streams frames and can drag.
class FrameExecutor extends FakeExecutor {
  constructor() { super(); this.concurrent = true; this.seq = 0; }
  async op(op) { assert.equal(op, "frame"); return { seq: ++this.seq, data: `F${this.seq}`, mime: "image/png" }; }
  async reset() {}
  async drag(app, from, to) { this.log.push(["drag", app, from, to]); }
}

const reply = (i, name, args) => [call(0, { id: `c${i}`, function: { name, arguments: args } }), finish("tool_calls")];

async function runWith(t, replies, { video = true, x = new FrameExecutor() } = {}) {
  const llm = await fakeLLM(replies);
  t.after(() => llm.close());
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m", ...(video ? { video: true } : {}) });
  const rt = { run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  const res = await new AgentRun({ id: "r", instruction: "go", brain, rt, emit() {}, limits: limitsFor(4000), verify: false, system: "S" }).start();
  return { res, llm, x };
}

test("a drag with live video skips the AX dump; without video it keeps it", async (t) => {
  const drag = '{"app":"game","x1":1,"y1":2,"x2":3,"y2":4}';
  const replies = [reply(0, "drag", drag), [text("done")]];
  const on = await runWith(t, replies);
  assert.equal(on.res.ok, true, JSON.stringify(on.res));
  assert.ok(on.x.log.some((l) => l[0] === "drag"), "the drag ran");
  const tool = on.llm.requests[1].messages.find((m) => m.role === "tool");
  assert.doesNotMatch(tool.content ?? "", /App state now/);
  const off = await runWith(t, replies, { video: false });
  assert.equal(off.res.ok, true, JSON.stringify(off.res));
  const plain = off.llm.requests[1].messages.find((m) => m.role === "tool");
  assert.match(plain.content, /App state now/);
});

const bigTree = (n) => `0 standard window Game\n` +
  Array.from({ length: 160 }, (_, i) => `\t${i} button Row ${n} ${i} ${"x".repeat(20)}`).join("\n");

class BigExecutor extends FrameExecutor {
  constructor() { super(); this.dumps = 0; }
  async ax() { return bigTree(++this.dumps); }
}

test("with live video every request keeps only the newest state, the last two screenshots and bounded tokens", async (t) => {
  const turns = ["observe", "click", "observe", "click", "observe", "click", "observe"];
  const replies = turns.map((name, i) => name === "observe"
    ? reply(i, "observe", '{"app":"game","screenshot":true}')
    : reply(i, "click", '{"app":"game","x":10,"y":10}'));
  replies.push([text("done")]);
  const { res, llm } = await runWith(t, replies, { x: new BigExecutor() });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(llm.requests.length, 8);
  const last = llm.requests.at(-1).messages;
  const tools = last.filter((m) => m.role === "tool" && typeof m.content === "string");
  const full = tools.filter((m) => /App state now/.test(m.content));
  assert.equal(full.length, 1, "only the newest state stays whole");
  assert.match(full[0].content, /Row 7 /);
  assert.equal(tools.filter((m) => m.content.endsWith(STATE_SUPERSEDED)).length, 6, "older states are placeholders");
  const shots = last.filter((m) => Array.isArray(m.content) && m.content.some((c) => c.type === "text" && /^Screenshot of the window/.test(c.text)));
  assert.equal(shots.length, 2, "the last two screenshots stay");
  assert.ok(last.some((m) => m.content === SCREENSHOT_DROPPED), "older screenshots are dropped");
  const est = last.reduce((n, m) => n + tokens(m), 0);
  assert.ok(est < 9000, `estimated ${est} tokens`);
});

test("refresh waits for an in-flight capture, then captures the post-action frame", async () => {
  const sent = [];
  let release;
  let calls = 0;
  const p = new VideoPump({
    send: (f) => (sent.push(f), true),
    capture: () => (++calls === 1 ? new Promise((r) => (release = () => r("OLD"))) : Promise.resolve("NEW")),
    timers: manual(),
  });
  p.watch("a");
  const done = p.refresh();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [], "waits for the capture that predates the action");
  release();
  await done;
  assert.deepEqual(sent, ["OLD", "NEW"]);
});

