// Foreground drawing with the real mouse on Windows: the Windows side of pen.js. The helper never
// takes the foreground or moves the cursor (docs/windows-executor.md), and background drags reach
// only classic controls, so drawing on a canvas (Paint, a whiteboard) is done here: the window the
// last frame showed comes to the front, each polyline is drawn with SendInput (down, many small
// moves, up), then the cursor and the window that was in front come back. One PowerShell process
// draws the whole figure; it checks before every chunk of strokes that the window is still in front
// and stops otherwise. Lines arrive in frame pixels of that window ({id: HWND, x, y, width, height}
// in physical pixels, the space the helper's frame op reports).
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STEP_PX = 3; // move spacing along a segment
const CHUNK = 6; // polylines between foreground checks

// C#: everything that touches the window, the cursor and input. Coordinates are physical pixels
// (the process is per-monitor DPI aware before any call).
const CS = `using System; using System.Runtime.InteropServices; using System.Threading;
public static class OsdPen {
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
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);
  public static R Frame(IntPtr h) { R r; DwmGetWindowAttribute(h, 9, out r, 16); return r; }
  public static IntPtr Root(int x, int y) { P p; p.X = x; p.Y = y; return GetAncestor(WindowFromPoint(p), 2); }
  static void Send(IN i) { SendInput(1, new IN[] { i }, Marshal.SizeOf(typeof(IN))); }
  static void Mouse(int x, int y, uint f) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    IN i = new IN(); i.type = 0; i.mi.flags = f | 0x8000 | 0x4000 | 0x0001; // absolute, virtual desk, move
    i.mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1)); i.mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1)); Send(i);
  }
  // Foreground for h. Joining the front window's input queue lets SetForegroundWindow through; else a
  // zero-distance mouse move makes this process the last to send input. Never a key: an Alt tap puts
  // the app's menu bar into keyboard mode, which swallows the next click.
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
  public static int Line(int[] xy, int step) {
    Mouse(xy[0], xy[1], 0); Thread.Sleep(40); Mouse(xy[0], xy[1], 0x0002); Thread.Sleep(40); int n = 0;
    for (int k = 2; k + 1 < xy.Length; k += 2) {
      int ax = xy[k - 2], ay = xy[k - 1], bx = xy[k], by = xy[k + 1];
      int m = Math.Max(1, (int)Math.Ceiling(Math.Sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay)) / step));
      for (int j = 1; j <= m; j++) { Mouse(ax + (bx - ax) * j / m, ay + (by - ay) * j / m, 0); Thread.Sleep(4); }
      n++;
    }
    Mouse(xy[xy.Length - 2], xy[xy.Length - 1], 0x0004); Thread.Sleep(120); return n;
  }
}`;

// PowerShell driver: reads the job ({hwnd, size, lines}) from a JSON file, prints one JSON result.
const PS = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CS}
'@
[void][OsdPen]::SetProcessDpiAwarenessContext([IntPtr](-4)); [void][OsdPen]::timeBeginPeriod(1)
$job = Get-Content -Raw -Encoding UTF8 $args[0] | ConvertFrom-Json
$h = [IntPtr][long]$job.hwnd
if ($job.mode -eq 'raise') { @{ raised = [OsdPen]::Raise($h) } | ConvertTo-Json -Compress; return }
$was = [OsdPen]::GetForegroundWindow(); $c = New-Object OsdPen+P; [void][OsdPen]::GetCursorPos([ref]$c)
$done = 0; $total = 0; foreach ($l in $job.lines) { $total += $l.Count - 1 }
function Emit($o) { $o.segments = $done; $o.total = $total; $o | ConvertTo-Json -Compress -Depth 4 }
try {
  if (-not [OsdPen]::Raise($h)) { Emit @{ error = 'the window did not come to the front' }; return }
  Start-Sleep -Milliseconds 250
  $f = [OsdPen]::Frame($h); $w = $f.Rt - $f.L; $ht = $f.B - $f.T
  $where = "window $($job.hwnd) $($w)x$($ht) px at ($($f.L), $($f.T)), screenshot $($job.size.width)x$($job.size.height) px"
  if ([Math]::Abs($job.size.width / $job.size.height - $w / $ht) -gt 0.02 * $w / $ht) { Emit @{ error = "nothing drawn: the window in front is not the one the last screenshot shows ($where)"; where = $where }; return }
  $sx = $w / $job.size.width; $sy = $ht / $job.size.height
  $scr = @(foreach ($l in $job.lines) { ,[int[]]@(foreach ($p in $l) { [int][Math]::Round($f.L + $p[0] * $sx); [int][Math]::Round($f.T + $p[1] * $sy) }) })
  foreach ($xy in $scr) { foreach ($k in 0, ([int]($xy.Length / 4) * 2), ($xy.Length - 2)) {
    if ([OsdPen]::Root($xy[$k], $xy[$k + 1]) -ne $h) { Emit @{ error = "nothing drawn: point $($xy[$k]),$($xy[$k + 1]) is not on the app's window ($where)"; where = $where }; return } } }
  for ($i = 0; $i -lt $scr.Count; $i++) {
    if ($i % ${CHUNK} -eq 0 -and [OsdPen]::GetForegroundWindow() -ne $h) { Emit @{ error = "the window lost the front; stopped after drawing $done of $total segment(s)"; where = $where }; return }
    $done += [OsdPen]::Line($scr[$i], ${STEP_PX})
  }
  Emit @{ where = $where }
} finally {
  [void][OsdPen]::SetCursorPos($c.X, $c.Y)
  if ($was -ne [IntPtr]::Zero -and $was -ne $h) { [void][OsdPen]::Raise($was) }
}`;

// One run of the PowerShell script on a job; resolves its last JSON line. `signal` kills it.
function runJob(job, { run = execFile, signal } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-pen-"));
  const file = join(dir, "job.json");
  const script = join(dir, "pen.ps1");
  writeFileSync(script, `\ufeff${PS}`); // a BOM: Windows PowerShell reads a file without one as ANSI
  writeFileSync(file, JSON.stringify(job));
  return new Promise((ok, fail) => {
    const child = run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, file],
      { timeout: 300000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out, err) => {
        signal?.removeEventListener("abort", stop);
        rmSync(dir, { recursive: true, force: true });
        if (signal?.aborted) return fail(signal.reason instanceof Error ? signal.reason : new Error("interrupted while drawing"));
        let r = null;
        try { r = JSON.parse(String(out).trim().split(/\r?\n/).filter(Boolean).at(-1)); } catch { /* no result line */ }
        if (!r) return fail(new Error(`pen: ${(String(err).trim() || e?.message || "no result").slice(0, 400)}`));
        ok(r);
      });
    const stop = () => child.kill();
    signal?.addEventListener("abort", stop, { once: true });
  });
}

// Draw `lines` (frame pixels of `size`, measured on the frame of `window`) in that window. Resolves
// {segments, where}; rejects with the reason when nothing or only part was drawn. `signal` stops
// the drawing process (the cursor and the front window then stay where the drawing left them).
export async function drawFrontWin(app, lines, { size, window, signal, run } = {}) {
  if (!window?.id) throw new Error(`no window of ${app} to draw in: take a screenshot of it first`);
  const r = await runJob({ hwnd: window.id, size, lines: lines.map((l) => l.map((p) => [Math.round(p[0]), Math.round(p[1])])) }, { run, signal });
  if (r.error) throw new Error(`${r.error}${r.segments ? ` (${r.segments} of ${r.total} segment(s) drawn)` : ""}`);
  return { segments: r.segments, where: r.where };
}

// Bring a window to the front (restored if minimized). Some apps (Paint, Notepad: WinUI) render
// their content only once they have been in front, so a canvas is raised before its screenshot.
export async function raiseWin(hwnd, { run } = {}) {
  const r = await runJob({ mode: "raise", hwnd }, { run });
  if (!r.raised) throw new Error("the window did not come to the front");
  return true;
}
