// open_settings: the deciders' way to show OpenSkydive's own Settings window (openskydive://settings).
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolsFor, toPlan, wantsSettings } from "../src/agent/tools.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { darwin } from "../src/platform/index.js";
import { win32Platform } from "../src/platform/win32.js";

const user = (content) => [{ role: "user", content }];
const names = (tools) => tools.map((t) => t.function.name);

test("the built-in planner gets open_settings only once the user named settings", () => {
  for (const said of ["打开设置界面", "open settings", "show the preferences", "打开 OpenSkydive 的设置"]) {
    assert.ok(wantsSettings(user(said)), said);
    assert.ok(names(toolsFor(user(said))).includes("open_settings"), said);
  }
  assert.ok(!names(toolsFor(user("compute 12 + 30"))).includes("open_settings"));
  assert.ok(!wantsSettings(user("reset the calculator")), "\"set\" inside a word is not settings");
});

test("open_settings needs no app and becomes a settings action", () => {
  assert.deepEqual(toPlan("open_settings", {}), { settings: true });
  assert.deepEqual(toPlan("click", {}), { error: "app is required" });
});

test("the MCP decider (channel) is offered open_settings", () => {
  const t = CHANNEL_TOOLS.find((x) => x.name === "open_settings");
  assert.ok(t && /OpenSkydive's own Settings/.test(t.description));
});

test("on macOS open_settings sends openskydive://settings to the OpenSkydive app", async () => {
  const calls = [];
  const run = (cmd, args, _o, cb) => { calls.push([cmd, ...args]); cb(null); };
  const open = darwin.openSettings;
  assert.equal(typeof open, "function");
  await open(run);
  assert.deepEqual(calls, [["/usr/bin/open", "-b", "fun.brezza.openskydive.app", "openskydive://settings"]]);
  await assert.rejects(open((_c, _a, _o, cb) => cb(new Error("boom"))), /could not open OpenSkydive Settings/);
});

test("Windows opens Settings through the app's openskydive:// handler, and says when the app is missing", async () => {
  const noApp = win32Platform({ env: {}, home: "C:\\Users\\u", user: "u", runSync: () => { throw new Error("no key"); } });
  await assert.rejects(noApp.openSettings(), /could not open OpenSkydive Settings: the OpenSkydive app for Windows is not installed/);
});
