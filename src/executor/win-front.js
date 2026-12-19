// Foreground input for guarded apps on Windows (keyguard.js: WeChat): one PowerShell worker per
// plan raises the window of the last screenshot, sends real mouse and keyboard input (SendInput)
// only while that window is still in front, and gives the previous front window, the pointer and
// the clipboard back at the end. The Windows counterpart of executor/front-input.js.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toScreen } from "./window.js";

const CS = `using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
public static class OsdFront {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MI mi; [FieldOffset(8)] public KI ki; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint WindowPid(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);

  public static R Frame(IntPtr h) { R r; DwmGetWindowAttribute(h, 9, out r, 16); return r; }
  public static IntPtr Root(int x, int y) { P p; p.X = x; p.Y = y; return GetAncestor(WindowFromPoint(p), 2); }
  // The point belongs to the app: its main window or an owned popup of the same process (a menu,
  // the search results panel), never another app's window covering it.
  public static bool OnApp(IntPtr h, int x, int y) {
    IntPtr r = Root(x, y);
    if (r == h) return true;
    uint pr = 0, ph = 0;
    WindowPid(r, out pr); WindowPid(h, out ph);
    return ph != 0 && pr == ph;
  }
  static void Send(IN i) { SendInput(1, new IN[] { i }, Marshal.SizeOf(typeof(IN))); }
  static void Mouse(int x, int y, uint f) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    IN i = new IN(); i.type = 0; i.mi.flags = f | 0x8000 | 0x4000 | 0x0001;
    i.mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1)); i.mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1)); Send(i);
  }
  public static bool Raise(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int t = 0; t < 3 && GetForegroundWindow() != h; t++) {
      uint fg = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero), me = GetCurrentThreadId();
      bool joined = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
      if (t > 0) { IN i = new IN(); i.type = 0; i.mi.flags = 0x0001; Send(i); }
      SetForegroundWindow(h); BringWindowToTop(h);
      if (joined) AttachThreadInput(me, fg, false);
      Thread.Sleep(150);
    }
    for (int t = 0; t < 20 && GetForegroundWindow() != h; t++) Thread.Sleep(50);
    return GetForegroundWindow() == h;
  }
  public static string Click(IntPtr h, int x, int y) {
    if (GetForegroundWindow() != h) return "front-lost";
    if (!OnApp(h, x, y)) return "not-on-window";
    Thread.Sleep(30);
    Mouse(x, y, 0); Thread.Sleep(40);
    Mouse(x, y, 0x0002); Thread.Sleep(45);
    Mouse(x, y, 0x0004); Thread.Sleep(90);
    return GetForegroundWindow() == h ? "ok" : "front-lost-after";
  }
  static void SendKey(ushort vk, bool ext, bool up) {
    IN i = new IN(); i.type = 1; i.ki.vk = vk; i.ki.scan = 0;
    i.ki.flags = (uint)((up ? 0x0002 : 0) | (ext ? 0x0001 : 0));
    Send(i);
  }
  public static string Keys(int[] vks, bool[] ext) {
    for (int k = 0; k < vks.Length; k++) { SendKey((ushort)vks[k], ext[k], false); Thread.Sleep(25); }
    for (int k = vks.Length - 1; k >= 0; k--) { SendKey((ushort)vks[k], ext[k], true); Thread.Sleep(25); }
    return "ok";
  }
  public static string Paste(IntPtr h, string text) {
    if (GetForegroundWindow() != h) return "front-lost";
    IDataObject saved = null;
    try { saved = Clipboard.GetDataObject(); } catch { }
    try {
      Clipboard.SetText(text);
      Thread.Sleep(80);
      if (GetForegroundWindow() != h) return "front-lost";
      SendKey(0x11, false, false); Thread.Sleep(25);
      SendKey(0x56, false, false); Thread.Sleep(25);
      SendKey(0x56, false, true); Thread.Sleep(25);
      SendKey(0x11, false, true); Thread.Sleep(220);
    } catch (Exception e) { return "error:" + e.Message; }
    finally { try { if (saved != null) Clipboard.SetDataObject(saved, true); } catch { } }
    return GetForegroundWindow() == h ? "ok" : "front-lost-after";
  }
}`;

const PS = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
${CS}
'@ -ReferencedAssemblies System.Windows.Forms
[void][OsdFront]::SetProcessDpiAwarenessContext([IntPtr](-4)); [void][OsdFront]::timeBeginPeriod(1)
$target = [IntPtr]::Zero; $prev = [IntPtr]::Zero; $c = New-Object OsdFront+P; $haveCursor = $false
function Emit($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  try {
    $job = $line | ConvertFrom-Json
    if ($job.cmd -eq 'begin') {
      $target = [IntPtr][long]$job.hwnd
      $prev = [OsdFront]::GetForegroundWindow()
      $haveCursor = [OsdFront]::GetCursorPos([ref]$c)
      if (-not [OsdFront]::Raise($target)) { Emit @{ ok = $false; error = 'the window did not come to the front' }; continue }
      $f = [OsdFront]::Frame($target)
      Emit @{ ok = $true; rect = @{ x = $f.L; y = $f.T; width = ($f.Rt - $f.L); height = ($f.B - $f.T) } }
    } elseif ($job.cmd -eq 'click') {
      $r = [OsdFront]::Click($target, [int]$job.x, [int]$job.y)
      Emit @{ ok = ($r -eq 'ok'); result = $r }
    } elseif ($job.cmd -eq 'type') {
      $r = [OsdFront]::Paste($target, [string]$job.text)
      Emit @{ ok = $true; result = $r }
    } elseif ($job.cmd -eq 'key') {
      $r = [OsdFront]::Keys([int[]]$job.vks, [bool[]]$job.ext)
      Emit @{ ok = $true; result = $r }
    } elseif ($job.cmd -eq 'end') {
      if ($haveCursor) { [void][OsdFront]::SetCursorPos($c.X, $c.Y) }
      if ($prev -ne [IntPtr]::Zero -and $prev -ne $target) { [void][OsdFront]::Raise($prev) }
      Emit @{ ok = $true }
      break
    } else { Emit @{ ok = $false; error = 'unknown cmd' } }
  } catch { Emit @{ ok = $false; error = $_.Exception.Message } }
}`;

const NAMED = {
  return: 0x0D, enter: 0x0D, tab: 0x09, space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E, escape: 0x1B, esc: 0x1B,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28, home: 0x24, end: 0x23, page_up: 0x21, prior: 0x21, page_down: 0x22, next: 0x22, insert: 0x2D,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75, f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B,
};
const EXTENDED = new Set([0x2E, 0x25, 0x26, 0x27, 0x28, 0x24, 0x23, 0x21, 0x22, 0x2D]);
const PUNCT = { "-": 0xBD, "=": 0xBB, "[": 0xDB, "]": 0xDD, "\\": 0xDC, ";": 0xBA, "'": 0xDE, ",": 0xBC, ".": 0xBE, "/": 0xBF, "`": 0xC0 };

// An xdotool-style key spec ("Return", "ctrl+a", "Escape") -> [{vk, ext}] in press order.
export function parseKeyWin(spec) {
  const parts = String(spec).split("+").map((s) => s.trim()).filter(Boolean);
  const token = parts.pop();
  if (!token) throw new Error("empty key spec");
  const out = [];
  for (const m of parts) {
    const k = m.toLowerCase();
    if (k === "ctrl" || k === "control") out.push({ vk: 0x11, ext: false });
    else if (k === "shift") out.push({ vk: 0x10, ext: false });
    else if (k === "alt") out.push({ vk: 0x12, ext: false });
    else if (k === "win" || k === "cmd" || k === "meta" || k === "super") out.push({ vk: 0x5B, ext: true });
    else throw new Error(`unknown modifier: ${m}`);
  }
  const lower = token.toLowerCase();
  if (lower in NAMED) { out.push({ vk: NAMED[lower], ext: EXTENDED.has(NAMED[lower]) }); return out; }
  if (token.length === 1) {
    const code = token.toUpperCase().charCodeAt(0);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5A)) {
      if (token !== token.toLowerCase() && token === token.toUpperCase() && parts.every((m) => m.toLowerCase() !== "shift")) out.push({ vk: 0x10, ext: false });
      out.push({ vk: code, ext: false });
      return out;
    }
    if (token in PUNCT) { out.push({ vk: PUNCT[token], ext: false }); return out; }
  }
  throw new Error(`unknown key: ${token}`);
}

function startWorker() {
  const dir = mkdtempSync(join(tmpdir(), "osd-front-"));
  const script = join(dir, "front.ps1");
  writeFileSync(script, `\ufeff${PS}`); // a BOM: Windows PowerShell reads a file without one as ANSI
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const queue = [];
  let buf = "", errText = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const w = queue.shift();
      if (!w) continue;
      try { w.ok(JSON.parse(line)); } catch { w.fail(new Error(`front worker sent invalid JSON: ${line.slice(0, 200)}`)); }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d) => { errText += d; });
  child.on("exit", (code) => {
    while (queue.length) queue.shift().fail(new Error(`front worker exited (${code}): ${errText.trim().slice(0, 300) || "no output"}`));
  });
  const ask = (job) => new Promise((ok, fail) => {
    if (!child.stdin.writable) return fail(new Error(`front worker is not running: ${errText.trim().slice(0, 300)}`));
    queue.push({ ok, fail });
    child.stdin.write(JSON.stringify(job) + "\n");
  });
  const close = () => { try { child.stdin.end(); } catch { } try { rmSync(dir, { recursive: true, force: true }); } catch { } };
  return { ask, close, child };
}

export class WinFrontSession {
  constructor(app, { size, window, deps = {} } = {}) {
    this.app = app;
    this.size = size;
    this.window = window;
    this.deps = deps;
    this.worker = null;
    this.frame = null;
  }

  async start() {
    if (!this.window?.id) throw new Error(`no window of ${this.app} to act in; take a screenshot of it first`);
    this.worker = this.deps.worker ?? startWorker();
    const r = await this.worker.ask({ cmd: "begin", hwnd: this.window.id });
    if (!r.ok) { this.cleanup(); throw new Error(`${this.app} did not come to the front; nothing was sent`); }
    const f = r.rect;
    if (this.window.width !== undefined) {
      const moved = Math.abs(f.x - this.window.x) > 2 || Math.abs(f.y - this.window.y) > 2 || Math.abs(f.width - this.window.width) > 2 || Math.abs(f.height - this.window.height) > 2;
      if (moved) { await this.end(); throw new Error(`the ${this.app} window in front is not the one the last screenshot shows (it moved or resized); take a new screenshot; nothing was sent`); }
    }
    this.frame = { ...f, id: this.window.id };
    return this;
  }

  async click(point) {
    if (!Array.isArray(point) || point.length < 2) throw new Error("click needs [x, y] pixels of the last screenshot");
    const p = toScreen(point, this.size, this.frame);
    const r = await this.worker.ask({ cmd: "click", x: Math.round(p[0]), y: Math.round(p[1]) });
    if (r.result === "front-lost" || r.result === "front-lost-after") throw new Error(`another app took the front before the click; it was not sent`);
    if (r.result === "not-on-window") throw new Error(`the click point is not on a ${this.app} window (another window covers it); nothing was clicked`);
    if (!r.ok) throw new Error(r.result || r.error || "click failed");
    return "clicked";
  }

  async type(text) {
    const r = await this.worker.ask({ cmd: "type", text: String(text) });
    if (r.result === "front-lost" || r.result === "front-lost-after") throw new Error(`another app took the front before the text; it was not sent`);
    if (typeof r.result === "string" && r.result.startsWith("error:")) throw new Error(`clipboard paste failed: ${r.result.slice(6)}`);
    if (!r.ok) throw new Error(r.error || "paste failed");
    return "pasted";
  }

  async key(spec) {
    const keys = parseKeyWin(spec);
    const r = await this.worker.ask({ cmd: "key", vks: keys.map((k) => k.vk), ext: keys.map((k) => k.ext) });
    if (r.result === "front-lost") throw new Error(`another app took the front before the key ${spec}; it was not sent`);
    if (!r.ok) throw new Error(r.error || "key failed");
    return "pressed";
  }

  async end() {
    try { if (this.worker) await this.worker.ask({ cmd: "end" }); } catch { /* restore is best effort */ }
    this.cleanup();
  }

  cleanup() {
    if (this.worker) { try { this.worker.close(); } catch { } this.worker = null; }
  }
}
