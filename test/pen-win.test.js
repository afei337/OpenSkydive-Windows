import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { drawFrontWin } from "../src/executor/pen-win.js";
import { NativeExecutor } from "../src/executor/native.js";
import { win32 } from "../src/platform/win32.js";
import { Runtime } from "../src/tools.js";

const WINDOW = { id: 4242, x: 100, y: 50, width: 1200, height: 800 };
const SIZE = { width: 1200, height: 800 };

// A fake execFile: records the call and the job file, answers with `out`.
const fake = (out, seen) => (cmd, args, opts, cb) => {
  const file = args.at(-1);
  seen.push({ cmd, args, script: readFileSync(args.at(-2), "utf8"), job: JSON.parse(readFileSync(file, "utf8")), file });
  setImmediate(() => cb(null, out, ""));
  return { kill() {} };
};

test("pen-win draws in one PowerShell process from a job file with the window, the frame size and rounded lines", async () => {
  const seen = [];
  const r = await drawFrontWin("mspaint.exe", [[[10.4, 20.6], [30, 40]]], { size: SIZE, window: WINDOW, run: fake('noise\n{"segments":1,"total":1,"where":"window 4242"}\n', seen) });
  assert.deepEqual(r, { segments: 1, where: "window 4242" });
  const s = seen[0];
  assert.equal(s.cmd, "powershell.exe");
  assert.ok(s.args.includes("-File"));
  assert.deepEqual(s.job, { hwnd: 4242, size: SIZE, lines: [[[10, 21], [30, 40]]] });
  assert.ok(s.script.startsWith("﻿"));
  assert.match(s.script, /SendInput/);
  assert.match(s.script, /SetCursorPos\(\$c\.X, \$c\.Y\)/); // the cursor comes back
  assert.ok(!existsSync(s.file)); // the job's temp folder is removed
});

test("pen-win reports the script's refusal and a partial drawing", async () => {
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, run: fake('{"error":"nothing drawn: point 1,1 is not on the app\'s window","segments":0,"total":1}', []) }),
    /nothing drawn: point 1,1 is not on the app's window$/);
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, run: fake('{"error":"the window lost the front","segments":3,"total":9}', []) }),
    /lost the front \(3 of 9 segment\(s\) drawn\)/);
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: {} }), /no window of mspaint\.exe/);
});

test("on Windows the native executor draws with pen-win in the window of the last frame", async () => {
  assert.equal(win32.draw, true);
  const calls = [];
  const x = new NativeExecutor({}, () => {}, {
    draw: true,
    pen: async (app, lines, o) => { calls.push({ app, lines, ...o }); return { segments: 1, where: "w" }; },
    client: { connected: false, call: async () => ({}) },
  });
  x.sizes.set("mspaint.exe", SIZE);
  x.windows.set("mspaint.exe", WINDOW);
  assert.deepEqual(await x.drawFront("mspaint.exe", [[[1, 1], [2, 2]]]), { segments: 1, where: "w" });
  assert.deepEqual(calls[0].window, WINDOW);
  assert.deepEqual(calls[0].size, SIZE);
});

test("on Windows open_app front: true raises the app's own window by the helper's window id", async () => {
  const raised = [];
  const x = new NativeExecutor({}, () => {}, {
    raiseWin: async (hwnd) => { raised.push(hwnd); return true; },
    client: { connected: true, call: async (op, args) => (op === "window" ? { x: 0, y: 0, width: 10, height: 10, windowId: 77, app: args.app } : {}) },
  });
  assert.equal(await x.raise("mspaint.exe"), true);
  assert.deepEqual(raised, [77]);
});

test("on Windows an app name the helper cannot launch is found in the Start menu and asked again", async () => {
  const sent = [];
  const x = new NativeExecutor({}, () => {}, {
    findApp: async (name) => (name === "剪映" ? "C:\\Apps\\JianyingPro.exe" : null),
    client: { connected: true, call: async (op, args) => { sent.push(args.app); if (args.app === "剪映") throw new Error("not-found: no running app or program named 剪映"); return { text: "Window: ok" }; } },
  });
  assert.equal(await x.ax("剪映"), "Window: ok");
  assert.equal(await x.ax("剪映"), "Window: ok"); // remembered: no second miss
  assert.deepEqual(sent, ["剪映", "C:\\Apps\\JianyingPro.exe", "JianyingPro.exe"]);
});

test("on Windows a remembered image that is not running sends the name back to the Start menu; a launcher's elevated moment is waited out", async () => {
  const sent = [];
  let running = false;
  let launches = 0;
  const x = new NativeExecutor({}, () => {}, {
    findApp: async (name) => (name === "剪映" ? "C:\\Apps\\JianyingPro.exe" : null),
    client: { connected: true, call: async (op, args) => {
      sent.push(args.app);
      if (args.app === "C:\\Apps\\JianyingPro.exe") { launches++; running = true; throw new Error("permission: elevated (jianyingpro.exe)"); }
      if (!running || args.app === "剪映") throw new Error(`not-found: no running app or program named ${args.app}`);
      return { text: "Window: ok" };
    } },
  });
  x.settleMs = 1;
  x.found.set("剪映", "JianyingPro.exe"); // remembered from an earlier launch; the app has quit since
  assert.equal(await x.ax("剪映"), "Window: ok");
  assert.equal(launches, 1);
  assert.deepEqual(sent, ["JianyingPro.exe", "C:\\Apps\\JianyingPro.exe", "JianyingPro.exe"]);
});

test("an app's screenshots keep the max_width last asked for it", () => {
  const keep = Runtime.prototype.keepWidth;
  const rt = {};
  assert.deepEqual(keep.call(rt, "act", { app: "mspaint.exe", steps: [] }), { app: "mspaint.exe", steps: [] });
  keep.call(rt, "observe", { app: "mspaint.exe", screenshot: true, max_width: 1000 });
  assert.equal(keep.call(rt, "act", { app: "mspaint.exe", steps: [] }).max_width, 1000);
  assert.equal(keep.call(rt, "observe", { app: "剪映" }).max_width, undefined);
  assert.equal(keep.call(rt, "act", { app: "mspaint.exe", max_width: 1280 }).max_width, 1280);
  assert.equal(keep.call(rt, "observe", { app: "mspaint.exe" }).max_width, 1280);
});
