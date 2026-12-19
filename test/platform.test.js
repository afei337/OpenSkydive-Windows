import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { win32Platform, parseNetstat, windowsAppId, appHandler } from "../src/platform/win32.js";
import { darwin } from "../src/platform/darwin.js";
import { sessionLines } from "../src/executor/native/doctor.js";
import { axIsThin } from "../src/screentext.js";
import { parseAxLine } from "../src/executor/axframe.js";
import { restart } from "../src/restart.js";

const ENV = { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", APPDATA: "C:\\Users\\u\\AppData\\Roaming" };
const win = (deps = {}) => win32Platform({ env: ENV, home: "C:\\Users\\u", user: "u", ...deps });

test("Windows: config in APPDATA, state in LOCALAPPDATA, the helper on a per-user pipe", () => {
  const w = win();
  assert.equal(w.configFile(), "C:\\Users\\u\\AppData\\Roaming\\OpenSkydive\\config.json");
  assert.equal(w.configFile({ OPENSKYDIVE_CONFIG: "D:\\c.json" }), "D:\\c.json");
  assert.equal(w.stateDir(), "C:\\Users\\u\\AppData\\Local\\OpenSkydive");
  assert.equal(w.defaultSocket(), "\\\\.\\pipe\\openskydive-native-u");
  assert.equal(w.approvalsPath(), "C:\\Users\\u\\AppData\\Local\\OpenSkydive\\approvals.json");
  assert.equal(win32Platform({ env: {}, home: "C:\\Users\\v", user: "v" }).stateDir(), "C:\\Users\\v\\AppData\\Local\\OpenSkydive");
  assert.equal(w.heldSeparator, ";");
  assert.equal(darwin.heldSeparator, ":");
});

test("Windows: helper discovery is the explicit path, else the repo build, else the per-user install", () => {
  const w = win();
  assert.deepEqual(w.helperCandidates("D:\\h.exe", "C:\\src\\osd"), ["D:\\h.exe"]);
  assert.deepEqual(w.helperCandidates(undefined, "C:\\src\\osd"), [
    "C:\\src\\osd\\native-win\\target\\release\\openskydive-native.exe",
    "C:\\Users\\u\\AppData\\Local\\Programs\\OpenSkydive\\openskydive-native.exe",
  ]);
});

test("Windows: the helper is spawned detached, hidden and unref'd; a custom pipe goes in its env", async () => {
  const spawned = [];
  const spawn = (exe, args, opts) => {
    const c = new EventEmitter();
    c.unref = () => spawned.at(-1).push("unref");
    spawned.push([exe, args, opts]);
    setImmediate(() => (exe.includes("missing") ? c.emit("error", new Error("ENOENT")) : c.emit("spawn")));
    return c;
  };
  const w = win({ spawn });
  await w.launchHelper("C:\\h.exe", { socket: "\\\\.\\pipe\\openskydive-native-u" });
  await w.launchHelper("C:\\h.exe", { socket: "\\\\.\\pipe\\test" });
  const [[exe, args, opts, un], [, , opts2]] = spawned;
  assert.deepEqual([exe, args, un], ["C:\\h.exe", [], "unref"]);
  assert.deepEqual([opts.detached, opts.windowsHide, opts.stdio], [true, true, "ignore"]);
  assert.equal(opts.env.OPENSKYDIVE_NATIVE_SOCK, undefined, "the default pipe needs no override");
  assert.equal(opts2.env.OPENSKYDIVE_NATIVE_SOCK, "\\\\.\\pipe\\test");
  await assert.rejects(w.launchHelper("C:\\missing.exe"), /could not launch C:\\missing\.exe: ENOENT/);
});

test("Windows: the port's listener comes from netstat; restart asks the app that hosts the service", async () => {
  const out = [
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    127.0.0.1:18790        127.0.0.1:50000        ESTABLISHED     11",
    "  TCP    127.0.0.1:18790        0.0.0.0:0              LISTENING       4242",
  ].join("\r\n");
  assert.equal(parseNetstat(out, 18790), 4242);
  assert.equal(parseNetstat(out, 1879), null);
  const REG = '\r\nHKEY_CURRENT_USER\\Software\\Classes\\openskydive\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Apps\\OpenSkydive\\OpenSkydive.exe" "%1"\r\n';
  let registered = true;
  const runSync = (cmd) => Buffer.from(cmd === "reg" ? (registered ? REG : "") : out);
  const spawned = [];
  const spawn = (exe, args, opts) => { spawned.push([exe, args, opts.detached]); const c = new EventEmitter(); c.unref = () => {}; queueMicrotask(() => c.emit("spawn")); return c; };
  const w = win({ runSync, spawn });
  assert.equal(w.listener(18790), 4242);
  assert.equal(appHandler(runSync), "C:\\Apps\\OpenSkydive\\OpenSkydive.exe");
  assert.equal(w.restartHost, "OpenSkydive.exe");
  const err = console.error;
  const said = [];
  console.error = (m) => said.push(m);
  // No service ever answers on the port in this test: restart asks, waits, and says so.
  try { assert.equal(await restart(18790, { os: w, waitMs: 300 }), 1); } finally { console.error = err; }
  assert.deepEqual(spawned[0], ["C:\\Apps\\OpenSkydive\\OpenSkydive.exe", ["openskydive://restart?port=18790"], true]);
  assert.match(said[0], /asked pid 4242 to stop.*is OpenSkydive\.exe running and hosting the service/);
  // Settings and the other app links go the same way; without the app installed they fail plainly.
  await w.openSettings();
  await w.openAppLink("openskydive://set?language=en");
  assert.deepEqual(spawned.slice(1).map((s) => s[1][0]), ["openskydive://settings", "openskydive://set?language=en"]);
  registered = false;
  await assert.rejects(w.openSettings(), /could not open OpenSkydive Settings: the OpenSkydive app for Windows is not installed/);
});

test("Windows: process start times are read once per pid", () => {
  let calls = 0;
  const w = win({ runSync: (cmd, args) => { calls++; assert.equal(cmd, "powershell.exe"); assert.match(args.at(-1), /Get-Process -Id 77 /); return Buffer.from("2026-12-16T01:02:03.0000000Z\r\n"); } });
  assert.equal(w.processStart(77), "2026-12-16T01:02:03.0000000Z");
  assert.equal(w.processStart(77), "2026-12-16T01:02:03.0000000Z");
  assert.equal(calls, 1);
  assert.equal(win({ runSync: () => { throw new Error("gone"); } }).processStart(5), null);
});

test("Windows app ids: AUMID as given, else the lower-case image name with .exe", () => {
  assert.equal(windowsAppId("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"), "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
  assert.equal(windowsAppId("notepad"), "notepad.exe");
  assert.equal(windowsAppId("CalculatorApp.exe"), "calculatorapp.exe");
  assert.equal(windowsAppId("C:\\Program Files\\App\\Tool.EXE"), "tool.exe");
  assert.throws(() => windowsAppId("a|b"), /neither an image name/);
});

test("Windows: background open is left to the helper; front opens through the shell", async () => {
  const ran = [];
  const w = win({ run: (cmd, args, _o, cb) => { ran.push([cmd, ...args]); cb(null); } });
  await w.openApp("notepad");
  assert.deepEqual(ran, []);
  await w.openApp("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", { front: true });
  await w.openApp("it's.exe", { front: true });
  assert.deepEqual(ran[0], ["explorer.exe", "shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]);
  assert.equal(ran[1].at(-1), "Start-Process -FilePath 'it''s.exe'");
});

test("doctor: an interactive medium-integrity helper is ready; session 0 or elevated is called out", () => {
  const t = "executor[native, active]";
  assert.deepEqual(sessionLines(t, { interactive: true, session: 1, integrity: "medium" }),
    [`${t}  desktop session: interactive (session 1)`, `${t}  integrity: medium`]);
  const bad = sessionLines(t, { interactive: false, session: 0, integrity: "high" }).join("\n");
  assert.match(bad, /NOT READY: desktop session not interactive \(session 0\); start the helper from the signed-in desktop/);
  assert.match(bad, /integrity: high \(elevated; users run at medium/);
});

// The contract's AX sample (docs/windows-executor.md), with a title bar and a pane.
const CALC = [
  'Window: "Calculator", App: CalculatorApp.exe.',
  "0 window Calculator, ID: main",
  "\t1 title bar Calculator",
  "\t\t2 button 最小化, ID: Minimize",
  "\t\t3 button 关闭, ID: Close",
  "\t4 pane",
  "\t\t5 group Display is 0",
  "\t\t\t7 text Description: Display is 0, ID: CalculatorResults",
  "\t\t\t17 button Five, ID: num5Button, Secondary Actions: Invoke",
  "34 menu bar",
].join("\n");

test("Windows AX text: title bar and panes are chrome, controls are content; lines parse", () => {
  assert.equal(axIsThin(CALC), false);
  assert.equal(axIsThin(CALC.split("\n").slice(0, 5).concat("\t4 pane", "34 menu bar").join("\n")), true, "only window chrome");
  assert.deepEqual(parseAxLine("\t\t\t17 button Five, ID: num5Button, Secondary Actions: Invoke"), { id: "num5Button", text: "Five", label: "Five" });
  assert.deepEqual(parseAxLine("\t3 edit Text Editor, ID: RichEditBox"), { id: "RichEditBox", text: "Text Editor", label: "Text Editor" });
  assert.equal(parseAxLine("\t6 list item Recent").text, "Recent");
  assert.equal(parseAxLine("\t6 tab item Settings, ID: tab2").text, "Settings");
  assert.equal(parseAxLine("\t6 tree item Desktop").text, "Desktop");
  assert.equal(parseAxLine("\t6 custom Canvas").text, "Canvas");
  assert.equal(parseAxLine("\t6 hyperlink Learn more").text, "Learn more");
  assert.deepEqual(parseAxLine("\t5 check box Word wrap"), { id: undefined, text: "Word wrap", label: "Word wrap" });
  assert.deepEqual(parseAxLine("\t\t\t7 text Description: Display is 0, ID: CalculatorResults"), { id: "CalculatorResults", text: "Display is 0", label: "Display is 0" });
});

test("macOS: open_app tries an unknown bundle id once more by its last part as the app's name", async () => {
  const ran = [];
  const known = new Set(["-b com.apple.Numbers", "-a Numbers", "-a TextEdit"]);
  const run = (cmd, args, _o, cb) => { ran.push(args.join(" ")); cb(known.has(args.slice(-2).join(" ")) ? null : new Error("LSCopyApplicationURLsForBundleIdentifier() failed")); };
  assert.equal(await darwin.openApp("com.apple.Numbers", {}, run), "com.apple.Numbers");
  assert.equal(await darwin.openApp("com.apple.iWork.Numbers", {}, run), "Numbers");
  assert.equal(await darwin.openApp("TextEdit", { front: true }, run), "TextEdit");
  await assert.rejects(darwin.openApp("com.example.Nothing", {}, run), /^Error: open com\.example\.Nothing: LSCopyApplicationURLs/);
  assert.deepEqual(ran, ["-g -b com.apple.Numbers", "-g -b com.apple.iWork.Numbers", "-g -a Numbers", "-a TextEdit", "-g -b com.example.Nothing", "-g -a Nothing"]);
});
