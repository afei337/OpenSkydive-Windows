import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeExecutor } from "../src/executor/native.js";
import { fakeHelper, socketPath, NO_REPLY, PNG } from "./native-fake.js";

const make = (path, opts = {}, deps = {}) => new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 2000, ...opts }, () => {}, { verify: null, ...deps });

test("reads: ax, frame (with lastSize), hash, window, element", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { frame: () => ({ png: PNG.toString("base64"), width: 640, height: 480, scale: 2 }) });
  const x = make(path);
  try {
    assert.match(await x.ax("com.apple.calculator"), /17 button Description: 5, ID: Five/);
    assert.deepEqual(h.seen[0], { id: 1, op: "ax", app: "com.apple.calculator", full: true });
    assert.equal(x.lastSize("com.apple.calculator"), null);
    assert.deepEqual(await x.frame("com.apple.calculator"), PNG);
    assert.deepEqual(x.lastSize("com.apple.calculator"), { width: 640, height: 480 });
    assert.equal(await x.hash("com.apple.calculator"), "abc123");
    assert.deepEqual(await x.windowFrame("Calculator"), { x: 10, y: 20, width: 300, height: 400 });
    assert.deepEqual(await x.elementCentre("Calculator", { id: "Five", text: "5", label: "5" }), { point: [55, 66], label: "5" });
    assert.deepEqual(h.seen.at(-1), { id: 5, op: "element", app: "Calculator", want: { id: "Five", text: "5" } });
    await x.elementCentre("Calculator", 17);
    assert.equal(h.seen.at(-1).index, 17);
    assert.equal(await x.elementCentre("Calculator", { label: "nothing" }), null);
  } finally {
    await x.close();
    await h.close();
  }
});

test("actions send the contract's arguments; strokes become one drag per segment", async () => {
  const path = socketPath();
  const h = await fakeHelper(path);
  const x = make(path);
  try {
    assert.equal(await x.click("A", 17), "ok");
    await x.click("A", [12, 34]);
    await x.type("A", "你好 🙂\n");
    await x.key("A", "super+a");
    await x.drag("A", [1, 2], [3, 4]);
    await x.scroll("A", 5, "up", 2);
    assert.equal(Number(await x.strokes("A", [[[0, 0], [1, 1], [2, 2]], [[5, 5], [6, 6]]])), 3);
    const strip = ({ id, ...r }) => r;
    assert.deepEqual(h.seen.slice(0, 6).map(strip), [
      { op: "click", app: "A", target: 17 },
      { op: "click", app: "A", target: [12, 34] },
      { op: "type", app: "A", text: "你好 🙂\n" },
      { op: "key", app: "A", key: "super+a" },
      { op: "drag", app: "A", from: [1, 2], to: [3, 4] },
      { op: "scroll", app: "A", target: 5, direction: "up", pages: 2 },
    ]);
    assert.deepEqual(h.seen.slice(6).map((r) => [r.from, r.to]), [[[0, 0], [1, 1]], [[1, 1], [2, 2]], [[5, 5], [6, 6]]]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("helper errors surface as errors; windowFrame and elementCentre turn them into null", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, {
    click: () => { throw new Error("needs-focus: the button only reacts to a key window"); },
    ax: () => { throw new Error("permission: accessibility"); },
    window: () => { throw new Error("no window"); },
    element: () => { throw new Error("not found"); },
  });
  const x = make(path);
  try {
    await assert.rejects(x.click("A", 3), /native click: needs-focus: the button only reacts/);
    await assert.rejects(x.ax("A"), (e) => e.native === "permission: accessibility");
    assert.equal(await x.windowFrame("A"), null);
    assert.equal(await x.elementCentre("A", { id: "x" }), null);
  } finally {
    await x.close();
    await h.close();
  }
});

test("a call times out on its own; the connection keeps serving and drops the late reply", async () => {
  const path = socketPath();
  let late;
  const h = await fakeHelper(path, {
    hash: (req, c) => { late = () => c.write(`${JSON.stringify({ id: req.id, ok: true, hash: "late" })}\n`); return NO_REPLY; },
  });
  const x = make(path, { timeoutMs: 150 });
  try {
    await assert.rejects(x.hash("A"), (e) => e.code === "ETIMEDOUT" && /hash timed out after 150 ms/.test(e.message));
    late();
    assert.match(await x.ax("A"), /Calculator/);
  } finally {
    await x.close();
    await h.close();
  }
});

test("a dropped connection: reads retry once on a new connection, actions fail without a retry", async () => {
  const path = socketPath();
  let axCalls = 0;
  let clicks = 0;
  const h = await fakeHelper(path, {
    ax: (req, c) => { if (++axCalls === 1) { c.destroy(); return NO_REPLY; } return { text: "tree" }; },
    click: (req, c) => { clicks++; c.destroy(); return NO_REPLY; },
  });
  const x = make(path);
  try {
    assert.equal(await x.ax("A"), "tree");
    assert.equal(axCalls, 2);
    await assert.rejects(x.click("A", 1), /connection closed/);
    assert.equal(clicks, 1);
    assert.equal(await x.hash("A"), "abc123"); // reconnects for the next call
  } finally {
    await x.close();
    await h.close();
  }
});

test("absent socket: the helper is launched once, then the call goes through", async () => {
  const path = socketPath();
  let h;
  const launched = [];
  const x = make(path, { nativeApp: "/X/OpenSkydiveNative.app" }, {
    findHelper: (explicit) => explicit,
    launchHelper: async (app) => { launched.push(app); setTimeout(async () => { h = await fakeHelper(path); }, 100); },
  });
  try {
    const [a, b] = await Promise.all([x.ax("A"), x.hash("A")]);
    assert.match(a, /Calculator/);
    assert.equal(b, "abc123");
    assert.deepEqual(launched, ["/X/OpenSkydiveNative.app"]);
  } finally {
    await x.close();
    await h?.close();
  }
});

test("absent socket and no helper app: the error names where it looked", async () => {
  const x = make(socketPath(), { nativeApp: "/nowhere/OpenSkydiveNative.app" });
  await assert.rejects(x.ax("A"), /(OpenSkydiveNative\.app|openskydive-native\.exe) not found \(looked in \/nowhere\/OpenSkydiveNative\.app\)/);
});

test("a helper that never opens its socket fails after launchWaitMs", async () => {
  const x = make(socketPath(), { launchWaitMs: 300 }, { findHelper: () => "/X.app", launchHelper: async () => {} });
  await assert.rejects(x.ax("A"), /did not open .* within 300 ms after launch/);
});

test("reset: sent while connected, never launches the helper, and failures are only logged", async () => {
  let launches = 0;
  const path = socketPath();
  const idle = make(path, {}, { findHelper: () => "/X.app", launchHelper: async () => { launches++; } });
  await idle.reset();
  assert.equal(launches, 0);

  const logs = [];
  const h = await fakeHelper(path, { reset: () => { throw new Error("busy"); } });
  const x = new NativeExecutor({ socket: path, timeoutMs: 2000 }, (m) => logs.push(m));
  try {
    await x.ax("A");
    await x.reset();
    assert.equal(h.ops().at(-1), "reset");
    assert.ok(logs.some((l) => /reset failed: native reset: busy/.test(l)));
  } finally {
    await x.close();
    await h.close();
  }
  assert.equal(h.ops().filter((o) => o === "reset").length, 2); // close() resets too
});

test("coordinate input names the window and size of the last frame; element indices do not", async () => {
  const path = socketPath();
  const note = { x: 587, y: 424, width: 1268, height: 693, id: 93761 };
  const h = await fakeHelper(path, { frame: () => ({ png: PNG.toString("base64"), width: 2536, height: 1386, scale: 2, window: note }) });
  const x = make(path);
  try {
    await x.click("Notes", [2211, 52]); // before any frame: the helper picks the window itself
    await x.frame("Notes");
    await x.click("Notes", [2211, 52]);
    await x.click("Notes", 24);
    await x.drag("Notes", [10, 10], [20, 20]);
    await x.scroll("Notes", [5, 5], "down", 1);
    await x.reset(); // the window the model saw outlives the request
    await x.click("Notes", [1, 2]);
    const strip = ({ id, op, app, ...r }) => r;
    const size = { width: 2536, height: 1386 };
    assert.deepEqual(h.seen.filter((r) => r.op !== "frame" && r.op !== "reset").map(strip), [
      { target: [2211, 52] },
      { target: [2211, 52], window: 93761, size },
      { target: 24 },
      { from: [10, 10], to: [20, 20], window: 93761, size },
      { target: [5, 5], direction: "down", pages: 1, window: 93761, size },
      { target: [1, 2], window: 93761, size },
    ]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("a click step's hold_ms reaches the helper as hold_ms; out-of-range values are refused", async () => {
  const path = socketPath();
  const h = await fakeHelper(path);
  const x = make(path);
  const { Engine } = await import("../src/engine.js");
  const engine = new Engine(x, null);
  try {
    await engine.act("Hub", { click: [10, 20], hold_ms: 80 });
    await engine.act("Hub", { click: [10, 20] });
    await assert.rejects(engine.act("Hub", { click: [10, 20], hold_ms: 9000 }), /hold_ms must be 0-5000/);
    const clicks = h.seen.filter((r) => r.op === "click").map(({ id, op, app, ...r }) => r);
    assert.deepEqual(clicks, [{ target: [10, 20], hold_ms: 80 }, { target: [10, 20] }]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("click and drag modifiers reach the helper; without them nothing is sent (the helper picks its default)", async () => {
  const path = socketPath();
  const h = await fakeHelper(path);
  const x = make(path);
  const { Engine } = await import("../src/engine.js");
  const engine = new Engine(x, null);
  try {
    await engine.act("Hub", { click: [10, 20], modifiers: ["cmd"] });
    await engine.act("Hub", { click: [10, 20], modifiers: [] });
    await engine.act("Hub", { drag: { from: [1, 2], to: [3, 4] }, modifiers: ["shift"] });
    await engine.act("Hub", { drag: { from: [1, 2], to: [3, 4] } });
    await assert.rejects(engine.act("Hub", { click: [10, 20], modifiers: ["fn"] }), /modifiers must be a list/);
    const sent = h.seen.filter((r) => r.op === "click" || r.op === "drag").map(({ id, app, ...r }) => r);
    assert.deepEqual(sent, [
      { op: "click", target: [10, 20], modifiers: ["cmd"] },
      { op: "click", target: [10, 20], modifiers: [] },
      { op: "drag", from: [1, 2], to: [3, 4], modifiers: ["shift"] },
      { op: "drag", from: [1, 2], to: [3, 4] },
    ]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("laneKey: the app's process when running (cached), its name otherwise; reset(app) names the app", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { pid: (req) => ({ pid: /calc/i.test(req.app) ? 501 : 0 }) });
  const x = make(path, {}, { concurrent: true });
  try {
    assert.equal(x.concurrent, true);
    assert.equal(await x.laneKey("Calculator"), "pid:501");
    assert.equal(await x.laneKey("Calculator"), "pid:501");
    assert.equal(h.ops().filter((o) => o === "pid").length, 1, "a running app's pid is cached");
    assert.equal(await x.laneKey("TextEdit"), "textedit");
    await x.reset("Calculator");
    assert.deepEqual(h.seen.at(-1), { id: h.seen.at(-1).id, op: "reset", app: "Calculator" });
    await x.reset();
    assert.deepEqual(Object.keys(h.seen.at(-1)).sort(), ["id", "op"]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("laneKey: a helper without the pid op keys on the name", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { pid: () => { throw new Error("unknown op: pid"); } });
  const x = make(path);
  try {
    assert.equal(await x.laneKey("Calculator"), "calculator");
  } finally {
    await x.close();
    await h.close();
  }
});

test("lastBlank: true after a frame the helper marked blank, false after the next one with content", async () => {
  const path = socketPath();
  let blank = true;
  const h = await fakeHelper(path, { frame: () => ({ png: PNG.toString("base64"), width: 640, height: 480, ...(blank && { blank: true }) }) });
  const x = make(path);
  try {
    assert.equal(x.lastBlank("mspaint.exe"), false);
    await x.frame("mspaint.exe");
    assert.equal(x.lastBlank("mspaint.exe"), true);
    assert.deepEqual(x.lastSize("mspaint.exe"), { width: 640, height: 480 });
    blank = false;
    await x.frame("mspaint.exe");
    assert.equal(x.lastBlank("mspaint.exe"), false);
  } finally {
    await x.close();
    await h.close();
  }
});
