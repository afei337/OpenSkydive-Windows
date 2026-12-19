// resize_bar: the deciders' way to scale OpenSkydive's own command bar (openskydive://scale).
import { test } from "node:test";
import assert from "node:assert/strict";
import { barChange, scaleLink, barNote, resizeBar, wantsResize } from "../src/agent/bar.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { ALLOWED } from "../src/channel/launch.js";
import { instructions } from "../src/channel/instructions.js";
import { darwin } from "../src/platform/index.js";
import { win32Platform } from "../src/platform/win32.js";

const user = (content) => [{ role: "user", content }];
const names = (tools) => tools.map((t) => t.function.name);

test("the built-in planner gets resize_bar only once the user spoke about size", () => {
  for (const said of ["把这个页面或者是这个输入框变小一点", "输入框调大一些", "字太小了", "恢复原来的大小", "make the bar smaller", "bigger font please", "放大一点"]) {
    assert.ok(wantsResize(user(said)), said);
    assert.ok(names(toolsFor(user(said))).includes("resize_bar"), said);
  }
  for (const said of ["compute 12 + 30", "打开剪映", "切到前台"]) assert.ok(!names(toolsFor(user(said))).includes("resize_bar"), said);
});

test("resize_bar needs no app and passes its arguments on", () => {
  assert.deepEqual(toPlan("resize_bar", { change: "smaller" }), { bar: { change: "smaller" } });
});

test("arguments become a change, a reset or an exact percent", () => {
  assert.deepEqual(barChange({ change: "smaller" }), { change: "smaller", steps: 1 });
  assert.deepEqual(barChange({ change: "larger", steps: 2 }), { change: "larger", steps: 2 });
  assert.deepEqual(barChange({ change: "reset", steps: 3 }), { change: "reset" });
  assert.deepEqual(barChange({ percent: 90, change: "larger" }), { percent: 90 });
  assert.match(barChange({}).error, /change/);
  assert.match(barChange({ change: "tiny" }).error, /change/);
  assert.match(barChange({ change: "smaller", steps: 0 }).error, /steps/);
  assert.match(barChange({ change: "smaller", steps: 1.5 }).error, /steps/);
  assert.match(barChange({ percent: 40 }).error, /percent/);
  assert.match(barChange({ percent: 200 }).error, /percent/);
});

test("the link names the change for the app", () => {
  assert.equal(scaleLink({ change: "smaller", steps: 1 }), "openskydive://scale?change=smaller&steps=1");
  assert.equal(scaleLink({ change: "reset" }), "openskydive://scale?change=reset");
  assert.equal(scaleLink({ percent: 120 }), "openskydive://scale?percent=120");
  assert.match(barNote({ change: "larger", steps: 2 }), /^ok: .*2 steps \(20%\) larger/);
  assert.match(barNote({ percent: 80 }), /^ok: .*80%/);
});

test("resizeBar opens the link, and returns bad arguments to the model without opening anything", async () => {
  const opened = [];
  const open = async (link) => { opened.push(link); };
  assert.match(await resizeBar({ change: "smaller" }, open), /^ok: the command bar is one step \(10%\) smaller/);
  assert.match(await resizeBar({ change: "sideways" }, open), /^error: /);
  assert.deepEqual(opened, ["openskydive://scale?change=smaller&steps=1"]);
});

test("every MCP decider is offered resize_bar and told when to call it", () => {
  const t = CHANNEL_TOOLS.find((x) => x.name === "resize_bar");
  assert.ok(t && /command bar/.test(t.description) && t.inputSchema.properties.change);
  assert.ok(ALLOWED.includes("mcp__openskydive__resize_bar"));
  assert.match(instructions("darwin"), /call resize_bar/);
  assert.match(instructions("win32"), /call resize_bar/);
});

test("the link goes to the OpenSkydive app: open -b on macOS, the openskydive:// handler on Windows", async () => {
  const calls = [];
  await darwin.openAppLink("openskydive://scale?change=reset", (cmd, args, _o, cb) => { calls.push([cmd, ...args]); cb(null); });
  assert.deepEqual(calls, [["/usr/bin/open", "-b", "fun.brezza.openskydive.app", "openskydive://scale?change=reset"]]);
  await assert.rejects(darwin.openAppLink("x", (_c, _a, _o, cb) => cb(new Error("boom"))), /could not reach the OpenSkydive app/);
  const noApp = win32Platform({ env: {}, home: "C:\\Users\\u", user: "u", runSync: () => { throw new Error("no key"); } });
  await assert.rejects(noApp.openAppLink("x"), /the OpenSkydive app for Windows is not installed/);
});
