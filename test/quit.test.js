// Quitting an app: the helper op, the relaunch guard after a quit, the engine step (and cmd+q routed
// to it), and the built-in agent's quit_app tool, offered only when the user asks to close something.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeExecutor } from "../src/executor/native.js";
import { Quits, QUIT_MEMORY_MS } from "../src/executor/native/quits.js";
import { Engine } from "../src/engine.js";
import { toPlan, toolsFor, wantsQuit } from "../src/agent/tools.js";
import { fakeHelper, socketPath } from "./native-fake.js";

const make = (path, deps = {}) => new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 2000 }, () => {}, { canQuit: true, ...deps });

test("quit sends the op; afterwards a read of the stopped app fails instead of relaunching it", async () => {
  const path = socketPath();
  let running = true;
  const h = await fakeHelper(path, {
    quit: () => { running = false; return { state: "quit", name: "Chromium", pid: 7 }; },
    pid: () => ({ pid: running ? 7 : 0 }),
  });
  const x = make(path);
  try {
    const r = await x.quit("org.chromium.Chromium");
    assert.equal(r.state, "quit");
    assert.deepEqual(h.seen.at(-1), { id: h.seen.at(-1).id, op: "quit", app: "org.chromium.Chromium", timeout_ms: 5000 });
    const before = h.seen.length;
    await assert.rejects(x.ax("Chromium"), /Chromium is not running: it was quit 0 s ago/);
    await assert.rejects(x.frame("org.chromium.Chromium"), /not running/);
    assert.ok(h.seen.slice(before).every((s) => s.op === "pid"), "no read reached the helper, so nothing launched it");
    running = true; // open_app started it again
    assert.match(await x.ax("Chromium"), /standard window/);
    assert.equal(x.quits.since("Chromium"), null, "a running app is forgotten");
  } finally {
    await x.close();
    await h.close();
  }
});

test("an app still running after the timeout is not remembered as quit", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { quit: () => ({ state: "running", name: "Edge", pid: 9 }) });
  const x = make(path);
  try {
    assert.equal((await x.quit("Edge", 1000)).state, "running");
    assert.equal(x.quits.since("Edge"), null);
  } finally {
    await x.close();
    await h.close();
  }
});

test("quit is refused where the helper has no quit op", async () => {
  const x = make(socketPath(), { canQuit: false });
  await assert.rejects(x.quit("Safari"), /not available on this platform/);
});

test("Quits forgets an app after its memory window", () => {
  let now = 0;
  const q = new Quits({ now: () => now });
  q.remember("Safari", "com.apple.Safari");
  now = 3000;
  assert.equal(q.since("safari"), 3);
  assert.equal(q.since("com.apple.safari"), 3);
  now = QUIT_MEMORY_MS + 1;
  assert.equal(q.since("Safari"), null);
});

// An executor fake for the engine: records calls; quit stops the app.
function fakeX({ canQuit = true, state = "quit" } = {}) {
  const calls = [];
  const quits = new Quits();
  return {
    calls, canQuit, quits,
    async quit(app) { calls.push(["quit", app]); if (state !== "running") quits.remember(app); return { state, name: app }; },
    async key(app, k) { calls.push(["key", app, k]); return "ok"; },
    async ax(app) { calls.push(["ax", app]); return "0 standard window"; },
    async frame(app) { calls.push(["frame", app]); return Buffer.alloc(0); },
  };
}

test("engine: {quit} and a cmd+q key both quit, and no state or frame is read afterwards", async () => {
  for (const step of [{ quit: true }, { key: "cmd+q" }, { key: "super+Q" }]) {
    const x = fakeX();
    const r = await new Engine(x, {}).plan({ app: "Chromium", steps: [step], screenshot: true });
    assert.equal(r.ok, true, JSON.stringify(step));
    assert.deepEqual(x.calls, [["quit", "Chromium"]], JSON.stringify(step));
    assert.match(r.events[0].note, /all its windows and tabs are closed/);
    assert.equal(r.state, "Chromium is no longer running");
    assert.equal(r.image, null);
  }
});

test("engine: other chords stay keys; without quit support cmd+q stays a key and {quit} fails clearly", async () => {
  const x = fakeX();
  await new Engine(x, {}).plan({ app: "A", steps: [{ key: "cmd+w" }], state: "none" });
  assert.deepEqual(x.calls, [["key", "A", "cmd+w"]]);
  const y = fakeX({ canQuit: false });
  await new Engine(y, {}).plan({ app: "A", steps: [{ key: "cmd+q" }], state: "none" });
  assert.deepEqual(y.calls, [["key", "A", "cmd+q"]]);
  const r = await new Engine(fakeX({ canQuit: false }), {}).plan({ app: "A", steps: [{ quit: true }], state: "none" });
  assert.match(r.failed.error, /not available with this executor/);
});

test("engine: an app still running after the quit fails the step with what to do next", async () => {
  const x = fakeX({ state: "running" });
  const r = await new Engine(x, {}).plan({ app: "Edge", steps: [{ quit: true }], state: "none" });
  assert.equal(r.ok, false);
  assert.match(r.failed.error, /still running .* Observe it and answer that dialog/);
});

test("agent: quit_app exists only when the user asks to close or quit, and only where quitting works", () => {
  const user = (content) => [{ role: "user", content }];
  const names = (said, canQuit = true) => toolsFor(user(said), { canQuit }).map((t) => t.function.name);
  for (const said of ["关闭一个开了好几个标签的浏览器", "把 Chrome 关掉", "退出 Safari", "關閉瀏覽器", "close Safari", "quit Chrome"]) {
    assert.ok(wantsQuit(user(said)), said);
    assert.ok(names(said).includes("quit_app"), said);
  }
  assert.ok(!names("打开 Safari 搜索天气").includes("quit_app"));
  assert.ok(!names("关闭浏览器", false).includes("quit_app"), "no quit where the executor cannot");
  assert.deepEqual(toPlan("quit_app", { app: "Google Chrome" }), { plan: { app: "Google Chrome", steps: [{ quit: true }], state: "none" } });
});
