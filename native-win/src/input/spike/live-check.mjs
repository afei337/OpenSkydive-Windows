// Live check of the helper's input ops on Windows (docs/windows-input-spike.md):
//   node native-win/src/input/spike/live-check.mjs <helper.exe> <work dir> [cursor.exe]
// Run it in the signed-in desktop session at normal integrity (a scheduled task with an
// interactive logon). It starts its own helper on its own pipe, opens its own windows, and per op
// checks the result by a fresh `ax` or `hash` (never the helper's ok) and that the foreground
// window and the cursor did not move. Everything it opened is closed on exit.
import { spawn, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { NativeClient } from "../../../../src/executor/native/client.js";

const [helper, dir, cursorExe] = process.argv.slice(2);
const pipe = `\\\\.\\pipe\\openskydive-native-live-${process.pid}`;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true }).toString().trim();
const DESK = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool GetCursorPos(out System.Drawing.Point p);' -ReferencedAssemblies System.Drawing
$p = New-Object System.Drawing.Point; [void][W.U]::GetCursorPos([ref]$p); "$([W.U]::GetForegroundWindow()) $($p.X) $($p.Y)"`;
const rows = [];

const proc = spawn(helper, [], { env: { ...process.env, OPENSKYDIVE_NATIVE_SOCK: pipe }, detached: true, stdio: "ignore", windowsHide: true });
const client = new NativeClient({ path: pipe, launch: null });
const call = (op, args) => client.call(op, args, { launch: false, timeoutMs: 30000 }).then((r) => ({ ok: true, ...r }), (e) => ({ ok: false, error: e.message }));

async function check(label, app, op, args, verify, expectError) {
  const before = ps(DESK);
  const t = Date.now();
  const r = await call(op, { app, ...args });
  const ms = Date.now() - t;
  await sleep(400);
  const after = ps(DESK);
  let landed = false;
  for (let i = 0; i < 5 && r.ok && !landed; i++) { landed = await verify(); if (!landed) await sleep(300); }
  const pass = expectError ? !r.ok && r.error.includes(expectError) : r.ok && landed;
  const row = { label, op, ok: r.ok, landed, ms, fg_kept: before.split(" ")[0] === after.split(" ")[0], cursor_kept: before.split(" ").slice(1).join() === after.split(" ").slice(1).join(), via: r.via, note: r.note ?? r.error, focusTaken: r.focusTaken ?? false };
  row.pass = pass && row.fg_kept && row.cursor_kept && !row.focusTaken;
  rows.push(row);
  console.log(JSON.stringify(row));
}

const ax = async (app) => (await call("ax", { app })).text ?? "";
const line = (text, re) => text.split("\n").find((l) => re.test(l)) ?? "";
const index = (l) => Number(l.trim().split(" ")[0]);
// frame-pixel centre of an element: `element` gives screen pixels, `window` the frame origin
async function pixel(app, want) {
  const w = await call("window", { app });
  const e = await call("element", { app, want });
  return [e.x - w.x, e.y - w.y];
}

try {
  for (let i = 0; i < 40 && !(await call("health", {})).ok; i++) await sleep(250);
  const TEXT = "Hi 你好 🙂👍🏽👨‍👩‍👧❤️";

  // Character Map (classic Win32)
  let t = await ax("charmap");
  const sel = line(t, /\bbutton .*(Select|选择)/);
  await check("charmap click element (Select)", "charmap", "click", { target: index(sel) }, async () => / Value: !/.test(await ax("charmap")));
  await check("charmap click pixel (Select)", "charmap", "click", { target: await pixel("charmap", { id: "103" }) }, async () => / Value: !!/.test(await ax("charmap")));

  // Calculator (UWP XAML)
  const calc = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
  t = await ax(calc);
  await check("calc click element (5)", calc, "click", { target: index(line(t, /ID: num5Button/)) }, async () => / 5, ID: CalculatorResults/.test(await ax(calc)));
  t = await ax(calc);
  await check("calc click element (clear)", calc, "click", { target: index(line(t, /ID: clearButton/)) }, async () => / 0, ID: CalculatorResults/.test(await ax(calc)));
  await check("calc key Escape (XAML)", calc, "key", { key: "Escape" }, async () => true, "needs-focus");
  await check("calc type 12+30=", calc, "type", { text: "12+30=" }, async () => / 42, ID: CalculatorResults/.test(await ax(calc)));
  await check("calc key ctrl+c (XAML, modifier)", calc, "key", { key: "ctrl+c" }, async () => true, "needs-focus");

  // Notepad (WinUI 3 + RichEdit document), on a scratch file of our own
  const notes = `${dir}\\osd-live-${process.pid}.txt`;
  writeFileSync(notes, "");
  spawn("notepad.exe", [notes], { detached: true, stdio: "ignore" }).unref();
  await sleep(3000);
  await call("ax", { app: "notepad" });
  await check("notepad type CJK+emoji", "notepad", "type", { text: TEXT }, async () => (await ax("notepad")).includes(TEXT));
  await check("notepad key Return", "notepad", "key", { key: "Return" }, async () => true);
  for (let i = 0; i < 6; i++) await call("type", { app: "notepad", text: "filler line for scrolling\n".repeat(10) });
  let h0 = (await call("hash", { app: "notepad" })).hash;
  await check("notepad scroll up (pixel)", "notepad", "scroll", { target: [300, 300], direction: "up", pages: 2 }, async () => (await call("hash", { app: "notepad" })).hash !== h0);
  await check("notepad key ctrl+a", "notepad", "key", { key: "ctrl+a" }, async () => true);
  await call("key", { app: "notepad", key: "ctrl+s" }); // save, so Notepad keeps no unsaved session
  await sleep(800);
  const tabs = (s) => s.split("\n").filter((l) => /\btab item\b/.test(l)).length;
  t = await ax("notepad");
  const n0 = tabs(t);
  await check("notepad click element (new tab, WinUI 3)", "notepad", "click", { target: index(line(t, /ID: AddButton/)) }, async () => tabs(await ax("notepad")) > n0);

  // File Explorer (DirectUI): our own window, passed by HWND
  const hwnd = Number(ps(`$s = New-Object -ComObject Shell.Application; $s.Open('${dir}\\files'); Start-Sleep 3; ($s.Windows() | Where-Object { $_.LocationURL -like '*osd-input/work/files' } | Select-Object -First 1).HWND`));
  if (hwnd) {
    h0 = (await call("hash", { app: "explorer", window: hwnd })).hash;
    const fr = await call("frame", { app: "explorer", window: hwnd });
    await check("explorer click pixel (list)", "explorer", "click", { window: hwnd, size: { width: fr.width, height: fr.height }, target: [Math.round(fr.width * 0.45), Math.round(fr.height * 0.3)] }, async () => (await call("hash", { app: "explorer", window: hwnd })).hash !== h0);
    h0 = (await call("hash", { app: "explorer", window: hwnd })).hash;
    await check("explorer scroll down (pixel)", "explorer", "scroll", { window: hwnd, target: [Math.round(fr.width * 0.5), Math.round(fr.height * 0.6)], direction: "down", pages: 1 }, async () => (await call("hash", { app: "explorer", window: hwnd })).hash !== h0);
  } else console.log(JSON.stringify({ label: "explorer", error: "own window not found" }));

  // Electron: every input op must refuse with needs-focus
  if (cursorExe) {
    spawn(cursorExe, ["--user-data-dir", `${dir}\\cursor-ud`, "--new-window", `${dir}\\osd-spike.js`], { detached: true, stdio: "ignore" }).unref();
    await sleep(8000);
    await check("cursor type (Electron)", "cursor", "type", { text: "x" }, async () => true, "needs-focus");
    await check("cursor click (Electron)", "cursor", "click", { target: [200, 200] }, async () => true, "needs-focus");
  }
} finally {
  const pass = rows.filter((r) => r.pass).length;
  console.log(JSON.stringify({ summary: `${pass}/${rows.length} pass` }));
  await call("reset", {});
  client.close();
  try { process.kill(proc.pid); } catch { /* gone */ }
}
