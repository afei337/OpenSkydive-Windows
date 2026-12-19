import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor, fakeLLM, text, call, finish } from "./fake-llm.js";
import { tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { ChatBrain, LIVE_FRAME_NOTE } from "../src/agent/chat.js";
import { RealtimeBrain, VIDEO_NOTE, VIDEO_TURN } from "../src/agent/realtime.js";
import { VideoPump, videoFor } from "../src/agent/video.js";
import { limitsFor } from "../src/agent/projection.js";
import { Engine } from "../src/engine.js";
import { RunManager } from "../src/agent/runs.js";

const CALC = "com.apple.calculator";
const manual = () => ({ setInterval: () => ({}), clearInterval() {} }); // ticks are driven by the test

test("the pump sends a frame only when it changed, follows the newest app and stops cleanly", async () => {
  const frames = { a: ["A1", "A1", "A2"], b: ["B1"] };
  const sent = [];
  const resets = [];
  const p = new VideoPump({
    send: (png) => { sent.push(png); return true; },
    capture: async (app) => frames[app].shift() ?? "same",
    reset: async (app) => { resets.push(app); },
    timers: manual(),
  });
  p.watch("a"); await p.tick(); // watch() already started a tick, so this one is skipped as busy
  await new Promise((r) => setImmediate(r));
  await p.tick();
  await p.tick();
  assert.deepEqual(sent, ["A1", "A2"], "the unchanged A1 is not sent twice");
  p.watch("b");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, ["A1", "A2", "B1"]);
  await p.stop();
  await p.tick();
  assert.equal(sent.length, 3, "no frame after stop");
  assert.deepEqual(resets.sort(), ["a", "b"], "every watched app is reset");
  assert.equal(p.sent, 3);
});

test("a frame the session could not take is sent again on the next tick", async () => {
  let open = false;
  const sent = [];
  const p = new VideoPump({ send: (png) => (open ? (sent.push(png), true) : false), capture: async () => "F", timers: manual() });
  p.watch("a");
  await new Promise((r) => setImmediate(r));
  open = true;
  await p.tick();
  assert.deepEqual(sent, ["F"]);
});

test("a failing capture is logged once and never throws", async () => {
  const logs = [];
  const p = new VideoPump({ send: () => true, capture: async () => { throw new Error("no window"); }, log: (m) => logs.push(m), timers: manual() });
  p.watch("a");
  await p.tick();
  await p.tick();
  assert.equal(logs.length, 1);
  assert.match(logs[0], /no window/);
});

test("sendFrame writes realtimeInput video into an open session only", () => {
  const b = new RealtimeBrain({ name: "rt", model: "m" });
  assert.equal(b.sendFrame("QUJD"), false);
  const out = [];
  b.ws = { readyState: 1, send: (m) => out.push(JSON.parse(m)) };
  assert.equal(b.sendFrame("QUJD"), true);
  assert.deepEqual(out, [{ realtimeInput: { video: { data: "QUJD", mimeType: "image/png" } } }]);
  assert.deepEqual(new RealtimeBrain({ name: "rt", model: "m", video: { fps: 2, maxWidth: 800 } }).video, { fps: 2, maxWidth: 800 });
  assert.equal(new RealtimeBrain({ name: "rt", model: "m", video: false }).video, null);
});

async function setupOf(cfg) {
  const sent = [];
  const saved = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor() { this.readyState = 1; setImmediate(() => this.onopen?.()); }
    send(m) { sent.push(JSON.parse(m)); setImmediate(() => this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) })); }
    close() {}
  };
  try {
    const b = new RealtimeBrain({ name: "rt", model: "m", ...cfg });
    await b.connect([{ role: "system", content: "SYS" }], []);
    b.close();
    return sent[0].setup;
  } finally { globalThis.WebSocket = saved; }
}

test("with video the session gets a sliding context window and the video note; without, neither", async () => {
  const on = await setupOf({});
  assert.deepEqual(on.contextWindowCompression, { slidingWindow: {} });
  assert.equal(on.systemInstruction.parts[0].text, `SYS\n\n${VIDEO_NOTE}`);
  const off = await setupOf({ video: false });
  assert.equal(off.contextWindowCompression, undefined);
  assert.equal(off.systemInstruction.parts[0].text, "SYS");
});

class FrameExecutor extends FakeExecutor {
  constructor() { super(); this.concurrent = true; this.frames = 0; this.resets = []; }
  async op(op, args) { assert.equal(op, "frame"); assert.equal(args.max_width, 1024); return { png: `P${++this.frames}` }; }
  async reset(app) { if (app) this.resets.push(app); }
}

test("videoFor needs a brain with video and an executor that captures alongside other requests", () => {
  const rt = (x) => ({ engine: { x }, log() {} });
  assert.ok(videoFor(new RealtimeBrain({ name: "rt", model: "m" }), rt(new FrameExecutor())));
  assert.equal(videoFor(new RealtimeBrain({ name: "rt", model: "m", video: false }), rt(new FrameExecutor())), null);
  assert.equal(videoFor(new RealtimeBrain({ name: "rt", model: "m" }), rt(new FakeExecutor())), null, "no op/concurrent: no video");
  assert.equal(videoFor({ turn() {} }, rt(new FrameExecutor())), null, "a chat brain takes no frames");
});

test("a realtime run streams the app it observed, counts the frames and resets the app at the end", async () => {
  class FakeLive extends RealtimeBrain {
    constructor() { super({ name: "rt", model: "m" }); this.frames = []; this.n = 0; }
    sendFrame(png) { this.frames.push(png); return true; }
    async turn({ onToolCall }) {
      if (++this.n === 1) { const c = tc("o", "observe", { app: CALC }); onToolCall(c); return { text: "", toolCalls: [c], ms: 1 }; }
      await new Promise((r) => setTimeout(r, 30)); // the model "watches" for a moment
      return { text: "Done.", toolCalls: [], ms: 1 };
    }
    close() {}
  }
  const x = new FrameExecutor();
  const brain = new FakeLive();
  const rt = { run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r", instruction: "look", brain, rt, emit() {}, limits: limitsFor(4000) });
  const res = await run.start();
  assert.ok(brain.frames.length >= 1, "at least the first frame after observe");
  assert.equal(brain.frames[0], "P1");
  assert.equal(res.video_frames, brain.frames.length);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(x.resets.filter((a) => a === CALC).length >= 1, true, "the watched app is reset when the run ends");
});

test("flush waits for the first frame of a newly watched app, and is free once one was sent", async () => {
  let release;
  const sent = [];
  let captures = 0;
  const p = new VideoPump({
    send: (png) => { sent.push(png); return true; },
    capture: () => { captures++; return captures === 1 ? new Promise((r) => (release = () => r("F1"))) : Promise.resolve("F1"); },
    timers: manual(),
  });
  p.watch("a");
  const done = p.flush();
  let flushed = false;
  done.then(() => (flushed = true));
  await new Promise((r) => setImmediate(r));
  assert.equal(flushed, false, "flush waits for the capture in flight");
  release();
  await done;
  assert.deepEqual(sent, ["F1"]);
  await p.flush();
  assert.equal(captures, 1, "no capture once the app has a frame");
});

// A brain with an open fake session: records what it sends and ends each turn with a reply.
function liveWith(reply = "ok") {
  const b = new RealtimeBrain({ name: "rt", model: "m" });
  b.out = [];
  b.ws = { readyState: 1, send: (m) => { b.out.push(JSON.parse(m)); if (JSON.parse(m).clientContent || JSON.parse(m).toolResponse) setImmediate(() => b.handlers?.({ serverContent: { outputTranscription: { text: reply }, turnComplete: true } })); } };
  b.names = { c1: "observe" };
  b.sent = 2;
  return b;
}
const toolTurn = [{ role: "system", content: "S" }, { role: "user", content: "look" }, { role: "tool", tool_call_id: "c1", content: "ok: state" }];

test("tool responses after new frames are followed by a user turn that carries the newest frame", async () => {
  const b = liveWith();
  b.sendFrame("F1", "image/jpeg");
  b.sendFrame("F2", "image/jpeg");
  await b.turn({ messages: toolTurn, tools: [] });
  const kinds = b.out.map((m) => Object.keys(m)[0]);
  assert.deepEqual(kinds, ["realtimeInput", "realtimeInput", "toolResponse", "clientContent"]);
  assert.deepEqual(b.out[3].clientContent.turns[0].parts, [{ text: VIDEO_TURN }, { inlineData: { mimeType: "image/jpeg", data: "F2" } }]);
  assert.equal(b.frameAt, null);
});

test("without a new frame, tool responses go alone", async () => {
  const b = liveWith();
  await b.turn({ messages: toolTurn, tools: [] });
  assert.deepEqual(b.out.map((m) => Object.keys(m)[0]), ["toolResponse"]);
});

test("from a helper stream the pump sends each new seq once, skips unchanged and passes the mime", async () => {
  const replies = [{ seq: 1, data: "J1", mime: "image/jpeg" }, { seq: 1, unchanged: true }, { seq: 2, data: "J2", mime: "image/jpeg" }, { seq: 0, data: "P0" }];
  const sent = [];
  const afters = [];
  const p = new VideoPump({ send: (d, m) => { sent.push([d, m]); return true; }, capture: async (_a, _w, after) => { afters.push(after); return replies.shift(); }, timers: manual() });
  p.watch("a");
  await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 3; i++) await p.tick();
  assert.deepEqual(sent, [["J1", "image/jpeg"], ["J2", "image/jpeg"], ["P0", "image/png"]]);
  assert.deepEqual(afters, [undefined, 1, 1, 2], "each pull names the last seq it has");
  assert.equal(p.streamed, 2);
});

test("videoFor pulls stream frames and falls back to a helper's png", async () => {
  const calls = [];
  const x = { concurrent: true, async reset() {}, async op(op, args) { calls.push(args); return calls.length === 1 ? { seq: 3, data: "J", mime: "image/jpeg" } : { png: "P" }; } };
  const pump = videoFor(new RealtimeBrain({ name: "rt", model: "m" }), { engine: { x }, log() {} });
  assert.deepEqual(await pump.capture("a", 1024), { seq: 3, data: "J", mime: "image/jpeg" });
  assert.equal(await pump.capture("a", 1024, 3), "P");
  assert.deepEqual(calls[1], { app: "a", max_width: 1024, stream: true, fps: 1, after: 3 });
});

test("videoFor scales a streamless helper's full frame down to maxWidth without touching x.capture", async () => {
  const calls = [];
  const x = {
    concurrent: true,
    async reset() {},
    async op(op, args) { calls.push(args); return { png: Buffer.from("PNG").toString("base64"), width: 2000, height: 1000 }; },
    async scaleDown(buf, w) { calls.push(["scale", buf.toString(), w]); return Buffer.from("SMALL"); },
  };
  const pump = videoFor(new RealtimeBrain({ name: "rt", model: "m" }), { engine: { x }, log() {} });
  assert.equal(await pump.capture("a", 1024), Buffer.from("SMALL").toString("base64"));
  assert.deepEqual(calls[1], ["scale", "PNG", 1024]);
});

test("a realtime provider is enabled from the run's fresh agent settings, not only the startup config", () => {
  const m = Object.create(RunManager.prototype);
  m.brains = {};
  m.rt = { cfg: { agent: { realtime: false } } };
  const p = { name: "live", model: "m", realtime: "gemini-live" };
  assert.ok(m.brain(p, { realtime: true }) instanceof RealtimeBrain, "a Settings toggle applies without a restart");
  assert.throws(() => m.brain(p, { realtime: false }), /enable agent.realtime/);
});

test("a realtime brain uses the Gemini Live endpoint unless baseUrl is a WebSocket URL", () => {
  assert.match(new RealtimeBrain({ name: "rt", model: "m", baseUrl: "http://127.0.0.1:3071/v1" }).url, /^wss:\/\/generativelanguage/);
  assert.equal(new RealtimeBrain({ name: "rt", model: "m", baseUrl: "ws://127.0.0.1:9/ws" }).url, "ws://127.0.0.1:9/ws");
});

test("a ChatBrain with video attaches the newest frame to every request; without video it ignores frames", async () => {
  const llm = await fakeLLM([[text("one")], [text("two")]]);
  const b = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m", video: true });
  assert.deepEqual(b.video, { fps: 1, maxWidth: 1024 });
  assert.equal(b.sendFrame("QUJD", "image/png"), true);
  await b.turn({ messages: [{ role: "user", content: "hi" }], tools: [] });
  await b.turn({ messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "one" }, { role: "user", content: "again" }], tools: [] });
  llm.close();
  for (const req of llm.requests) {
    const last = req.messages[req.messages.length - 1];
    assert.equal(last.role, "user");
    assert.equal(last.content[0].image_url.url, "data:image/png;base64,QUJD");
    assert.equal(last.content[1].text, LIVE_FRAME_NOTE);
  }
  const off = new ChatBrain({ name: "fake", baseUrl: "http://127.0.0.1:1/v1", model: "m" });
  assert.equal(off.video, null);
  assert.equal(off.sendFrame("QUJD"), false);
  assert.equal(off.liveFrame, null);
});

class ChatVideoExecutor extends FakeExecutor {
  constructor() { super(); this.concurrent = true; this.seq = 0; }
  async op(op, args) { assert.equal(op, "frame"); return { seq: ++this.seq, data: `F${this.seq}`, mime: "image/png" }; }
  async reset() {}
}

test("a ChatBrain run with video pushes frames after observe and carries one into the next request", async () => {
  const llm = await fakeLLM([
    [call(0, { id: "o", function: { name: "observe", arguments: '{"app":"notepad","screenshot":true}' } }),
      call(1, { id: "t", function: { name: "type_text", arguments: '{"app":"notepad","text":"hi"}' } }), finish("tool_calls")],
    [text("done")],
  ]);
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m", video: true });
  const x = new ChatVideoExecutor();
  const rt = { run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r", instruction: "look", brain, rt, emit() {}, limits: limitsFor(4000), verify: false });
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.text, "done");
  const last = llm.requests[1].messages.at(-1);
  assert.equal(last.role, "user");
  assert.match(last.content[0].image_url.url, /^data:image\/png;base64,F\d+$/);
  assert.equal(last.content[1].text, LIVE_FRAME_NOTE);
  assert.ok(res.video_frames >= 1, "final event counts the pushed frames");
});

test("sendFrame passes the frame's mime type", () => {
  const b = new RealtimeBrain({ name: "rt", model: "m" });
  const out = [];
  b.ws = { readyState: 1, send: (m) => out.push(JSON.parse(m)) };
  b.sendFrame("SlBH", "image/jpeg");
  assert.equal(out[0].realtimeInput.video.mimeType, "image/jpeg");
});
