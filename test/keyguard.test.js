import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { Engine } from "../src/engine.js";
import { guardedApp, keyboardRefusal, needsFront } from "../src/keyguard.js";
import { canFront } from "../src/frontplan.js";
import { laneOf } from "../src/tools.js";

test("WeChat is recognised by bundle id, name and app path", () => {
  for (const app of ["com.tencent.xinWeChat", "WeChat", "微信", "Weixin", "/Applications/WeChat.app"]) {
    assert.equal(guardedApp(app), "WeChat", app);
  }
  for (const app of ["Notes", "com.apple.Notes", "WeChatHelperTool", "", undefined]) assert.equal(guardedApp(app), null, String(app));
});

test("without a foreground route every input step is refused in a guarded app", () => {
  assert.equal(keyboardRefusal("Notes", [{ click: [1, 2] }, { type: "hi" }, { key: "Return" }]), null);
  assert.equal(keyboardRefusal("WeChat", [{ wait: { ax_contains: "x" } }]), null);
  assert.equal(keyboardRefusal("WeChat", []), null);
  for (const step of [{ click: [1, 2] }, { scroll: { target: [1, 1], direction: "down" } }, { type: "你好" },
    { key: "cmd+v" }, { drag: { from: [1, 1], to: [2, 2] } }, { locate_click: "Send" }]) {
    const r = keyboardRefusal("com.tencent.xinWeChat", [{ wait: { screen_changed: true } }, step]);
    assert.equal(r?.i, 1, JSON.stringify(step));
    assert.match(r.error, /only reads WeChat/);
  }
});

test("with a foreground route WeChat takes pixel clicks, vision clicks, text and keys only", () => {
  const ok = [{ click: [10, 20] }, { locate_click: "Search" }, { type: "文件传输助手" }, { key: "Return" }, { wait: { screen_changed: true }, timeout_ms: 500 }];
  assert.equal(keyboardRefusal("WeChat", ok, { front: true }), null);
  for (const step of [{ click: 7 }, { click: [1, 2], modifiers: ["cmd"] }, { click: [1, 2], hold_ms: 900 },
    { scroll: { target: [1, 1], direction: "down" } }, { drag: { from: [1, 1], to: [2, 2] } }, { draw: [[[1, 1], [2, 2]]] }, { quit: true }]) {
    const r = keyboardRefusal("WeChat", [{ click: [1, 2] }, step], { front: true });
    assert.equal(r?.i, 1, JSON.stringify(step));
    assert.match(r.error, /takes only/);
  }
});

test("a WeChat input plan holds the desk; a read-only one and other apps do not", () => {
  assert.equal(needsFront("WeChat", [{ wait: { screen_changed: true } }]), false);
  assert.equal(laneOf("act", { app: "WeChat", steps: [{ click: [1, 2] }, { type: "hi" }] }).exclusive, true);
  assert.equal(laneOf("act", { app: "WeChat", steps: [{ wait: { screen_changed: true } }] }).exclusive, false);
  assert.equal(laneOf("act", { app: "Notes", steps: [{ type: "hi" }] }).exclusive, false);
});

// A fake executor with its own foreground route; the session records what it was asked to post.
function frontFake() {
  const x = new FakeExecutor();
  const calls = [];
  for (const m of ["click", "type", "key"]) x[m] = async (...a) => { calls.push(["background", m, a[1]]); };
  x.frontSession = async (app) => {
    calls.push(["start", app]);
    return {
      click: async (p) => { calls.push(["front", "click", p]); },
      type: async (t) => { calls.push(["front", "type", t]); },
      key: async (k) => { calls.push(["front", "key", k]); },
      end: async () => { calls.push(["end"]); },
    };
  };
  return { x, calls };
}

test("a WeChat plan sends its input through one foreground session and never in the background", async () => {
  const { x, calls } = frontFake();
  assert.equal(canFront(x), true);
  const steps = [{ wait: { screen_changed: true } }, { click: [346, 2020] }, { type: "OpenSkydive 测试" }, { key: "Return" }];
  x.hash = (() => { let n = 0; return async () => `h${n++}`; })();
  const res = await new Engine(x, null, { pollMs: 1 }).plan({ app: "WeChat", steps, state: "none" });
  assert.equal(res.ok, true, JSON.stringify(res.failed));
  assert.deepEqual(calls, [["start", "WeChat"], ["front", "click", [346, 2020]], ["front", "type", "OpenSkydive 测试"], ["front", "key", "Return"], ["end"]]);
  assert.match(res.foreground, /was in front/);
});

test("a WeChat plan with a step the foreground route cannot run sends nothing at all", async () => {
  const { x, calls } = frontFake();
  const res = await new Engine(x, null).plan({ app: "WeChat", steps: [{ click: [1, 2] }, { type: "hi" }, { scroll: { target: [1, 1], direction: "down" } }] });
  assert.equal(res.ok, false);
  assert.equal(res.failed.i, 2);
  assert.deepEqual(calls, []);
});

test("a read-only WeChat plan never takes the front, and a Notes plan stays in the background", async () => {
  const { x, calls } = frontFake();
  await new Engine(x, null).plan({ app: "Notes", steps: [{ click: [3, 4] }, { type: "x" }], state: "none" });
  assert.deepEqual(calls, [["background", "click", [3, 4]], ["background", "type", "x"]]);
  calls.length = 0;
  x.ax = async () => "0 standard window Weixin\n\t3 text 文件传输助手";
  const res = await new Engine(x, null).plan({ app: "WeChat", steps: [{ wait: { ax_contains: "文件传输助手" } }], state: "none" });
  assert.equal(res.ok, true);
  assert.deepEqual(calls, []);
});

test("the foreground session ends even when a step fails", async () => {
  const { x, calls } = frontFake();
  const orig = x.frontSession;
  x.frontSession = async (app) => ({ ...(await orig(app)), key: async () => { throw new Error("another app took the front before the key Return; it was not sent"); } });
  const res = await new Engine(x, null).plan({ app: "WeChat", steps: [{ type: "hi" }, { key: "Return" }], state: "none" });
  assert.equal(res.ok, false);
  assert.match(res.failed.error, /another app took the front/);
  assert.deepEqual(calls.at(-1), ["end"]);
});

test("a plan aimed at a WeChat window by title takes only text, keys and waits, and names the window to its session", async () => {
  assert.equal(keyboardRefusal("WeChat", [{ type: "hi" }, { key: "Return" }, { wait: { screen_changed: true } }], { front: true, window: "File Transfer" }), null);
  for (const step of [{ click: [1, 2] }, { locate_click: "Send" }]) {
    assert.match(keyboardRefusal("WeChat", [{ type: "hi" }, step], { front: true, window: "File Transfer" }).error, /takes only \{type\}, \{key\} and \{wait\}/);
  }
  assert.match(keyboardRefusal("Notes", [{ type: "hi" }], { front: true, window: "x" }).error, /aims at a WeChat chat window/);
  const { x, calls } = frontFake();
  const orig = x.frontSession;
  x.frontSession = async (app, opts) => { calls.push(["window", opts?.window]); return orig(app); };
  const res = await new Engine(x, null).plan({ app: "WeChat", window: "File Transfer", steps: [{ type: "你好" }, { key: "Return" }], state: "none" });
  assert.equal(res.ok, true, JSON.stringify(res.failed));
  assert.deepEqual(calls.slice(0, 2), [["window", "File Transfer"], ["start", "WeChat"]]);
  const bad = await new Engine(x, null).plan({ app: "WeChat", window: "File Transfer", steps: [{ click: [1, 2] }] });
  assert.equal(bad.ok, false);
});
