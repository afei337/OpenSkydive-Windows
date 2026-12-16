import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { Engine } from "../src/engine.js";
import { guardedApp, keyboardRefusal } from "../src/keyguard.js";

test("WeChat is recognised by bundle id, name and app path", () => {
  for (const app of ["com.tencent.xinWeChat", "WeChat", "微信", "Weixin", "/Applications/WeChat.app"]) {
    assert.equal(guardedApp(app), "WeChat", app);
  }
  for (const app of ["Notes", "com.apple.Notes", "WeChatHelperTool", "", undefined]) assert.equal(guardedApp(app), null, String(app));
});

test("every input step is refused in a guarded app; waits and other apps are not", () => {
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

test("a WeChat plan runs no step at all, not even the clicks before its typing", async () => {
  const x = new FakeExecutor();
  const calls = [];
  for (const m of ["click", "type", "key"]) {
    const orig = x[m]?.bind(x);
    x[m] = async (...a) => { calls.push(m); return orig ? orig(...a) : "ok"; };
  }
  const steps = [{ click: [346, 2020] }, { click: [1500, 2560] }, { type: "你好" }, { key: "Return" }];
  const res = await new Engine(x, null).plan({ app: "WeChat", steps });
  assert.equal(res.ok, false);
  assert.equal(res.failed.i, 0);
  assert.match(res.failed.error, /sends no clicks, scrolls or keys/);
  assert.deepEqual(calls, []);
});

test("a click-only WeChat plan is refused too, and a Notes plan still runs", async () => {
  const x = new FakeExecutor();
  let clicks = 0;
  const orig = x.click?.bind(x);
  x.click = async (...a) => { clicks++; return orig ? orig(...a) : "ok"; };
  const refused = await new Engine(x, null).plan({ app: "WeChat", steps: [{ click: [346, 2020] }] });
  assert.equal(refused.ok, false);
  assert.equal(clicks, 0);
  const res = await new Engine(x, null).plan({ app: "Notes", steps: [{ click: [346, 2020] }] });
  assert.equal(res.ok, true);
  assert.equal(clicks, 1);
});
