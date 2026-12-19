# Windows executor: contract

OpenSkydive on Windows, wave 1: the service (`src/`, unchanged MCP surface) runs on Windows and drives apps through
a Windows build of the native helper. The JS side stays fixed: the helper speaks the same JSON-lines protocol, the
same ops, the same AX text format and the same `needs-focus:` / `permission:` errors as the macOS helper
(`docs/native-executor.md`). Windows is a second helper behind `NativeExecutor`, not a third executor backend.

Out of wave 1: the Windows app (tray, hotkey bar, HUD, onboarding, settings, voice), an installer, and the `chatgpt`
backend (it needs the macOS ChatGPT app; on Windows it fails with a clear message). The `draw` step came after wave 1
(below), and so did the command-bar decider on Windows: Antigravity, `docs/clients/antigravity.md`.

## Parts and owners

| Part | Path | Language | Owner tab |
|---|---|---|---|
| Helper: pipe server, router, app resolution, UIA tree to AX text, window capture, OCR, `window` / `element` / `hash` / `reset`, crate manifest | `native-win/` except `native-win/src/input/` | Rust | WIN·核心 |
| Background input: `click` / `type` / `key` / `drag` / `scroll`, the input spike and its results | `native-win/src/input/`, `docs/windows-input-spike.md` | Rust | WIN·输入 |
| Service on win32: platform split, helper discovery and launch, pipe path, config and state dirs, doctor, unit tests green on Windows, a Windows e2e | `src/` (platform code), `test/`, `bin/` | JavaScript | WIN·接入 |

Each tab edits only its paths. WIN·输入 asks WIN·核心 (or edits `Cargo.toml` with a one-line dependency commit, pushed
at once) when it needs a crate. A change to this contract is committed here first and announced to the other tabs.

## Helper language: Rust

The helper is a Rust crate on the `windows` crate (UI Automation over COM, `Windows.Graphics.Capture`,
`Windows.Media.Ocr`, Win32 messages). Reasons: one self-contained `.exe` with no runtime for users to install, the
toolchain is plain `cargo`, and every API above is reachable from `windows`. The alternative is C# on .NET 8
(NativeAOT for one exe): better UIA ergonomics, larger binary. Revisit only if a needed API is missing in `windows`.

## Process

1. The helper is `openskydive-native.exe` (crate `native-win`, `cargo build --release`). One instance per user
   session; a second start exits 0.
2. The service starts it detached (`spawn`, `detached: true`, `windowsHide: true`), never as a console child that
   dies with the service. Discovery order: `executor.nativeApp` / `OPENSKYDIVE_NATIVE_APP`, next to the service
   (`<service root>/native-win/target/release/openskydive-native.exe`), then
   `%LOCALAPPDATA%\Programs\OpenSkydive\openskydive-native.exe`.
3. The helper must run in the user's interactive desktop session. A process started from a non-interactive logon
   (an SSH session, a service in session 0) sees no windows; it answers `permission: no-desktop` to every op.
4. Integrity: the helper runs at the user's normal (medium) integrity, never elevated. Windows blocks input and some
   UIA calls into elevated windows (UIPI); for those it answers `permission: elevated (<image>)`. Tests must run at
   normal integrity too, or they hide failures users would hit.
5. No permission grants exist on Windows (no TCC). `openskydive doctor` reports helper found, helper answers, desktop
   session interactive, integrity level, whether the display is awake, and a probe (`ax` and `hash` of Explorer's
   taskbar or an open window). The helper's `health` reply carries `display` (`on`, `off`, `dimmed`, `unknown`,
   from `GUID_CONSOLE_DISPLAY_STATE`): with the display asleep Windows stops laying out UWP and WinUI apps, whose UIA
   tree then holds only a title bar.
6. One helper serves one pipe: its single-instance mutex is keyed by the pipe name, so a helper on a test pipe
   (`OPENSKYDIVE_NATIVE_SOCK`) and the default one run side by side in one session.

## Transport

Node on Windows cannot connect to a filesystem path: `net.createConnection` needs a named pipe. The default socket on
win32 is `\\.\pipe\openskydive-native-<user name>`, created with an ACL for the current user only. The client
(`src/executor/native/client.js`) is unchanged; only `DEFAULT_SOCKET` gains a win32 branch. Requests and replies are
JSON lines exactly as on macOS: `{"id": n, "op": "...", ...}` → `{"id": n, "ok": true, ...}` or `{"ok": false, "error"}`.

## Overlapping requests

As on macOS, the helper answers requests on one connection at once and replies as each finishes, matched by `id`
(native-win 0.2.0; `health` says `concurrent: true`). The service therefore runs requests on different apps at the
same time (`NativeExecutor.concurrent`), each in its app's lane keyed by the process (`pid`), and each request ends
with `reset` of its app only. Inside the helper:

- The pipe is overlapped, so a reply from a worker never waits behind the pending read of the next request; the
  handle closes only after the connection's last reply is out.
- A pool of 12 worker threads, each with COM initialised as MTA and its own UIA client, D3D11 device and OCR engine.
  Element indices (per pid) and frame sizes (per window) are shared, so an `ax` on one thread and a `click` on
  another agree. `reset {app}` drops only that app's frames; `reset` without `app` drops all.
- One gesture at a time per process: two plans on one app (the service shares pointer-only plans) alternate whole,
  so a drag's down, moves and up never interleave. Different apps never wait for each other.
- An input gate: background input (posted messages, MSAA, `WM_CHAR`) holds it shared. Whatever may take the
  foreground holds it alone: brief focus for Electron / Chromium, a launch (the app is looked for again once alone, so
  two cursors never start it twice) and restoring a minimized window. The before/after focus check of an input op
  sits inside the gate, so no op restores focus over another's legitimate focus take.
- `draw` (Paint, real mouse with `SendInput`) stays in the service and runs alone: `laneOf` makes it exclusive and
  it holds the host-wide desk, as `open_app` with `front: true` does.

`OPENSKYDIVE_NATIVE_TRACE=1` in the helper's environment logs each op's start and end with its worker thread to
`native.log` (millisecond timestamps), which shows the overlap.

## What `app` names

In this order: an absolute `.exe` path; an AppUserModelID (contains `!`, such as
`Microsoft.WindowsCalculator_8wekyb3d8bbwe!App`); an image name, case-insensitive, `.exe` optional (`notepad`,
`CalculatorApp.exe`); the FileDescription or main window title of a running process (`Calculator`). The helper
resolves it to the process's top-level visible window that is not a tool window; for an app that is not running it
launches it without activating it where Windows allows (`SW_SHOWNOACTIVATE`, `ShellExecuteEx` / app activation
manager for AUMIDs). If a launch takes the foreground anyway, the helper restores the previous foreground window and
replies `focusTaken: true`. A minimized window is restored without activation before `frame`, with one exception
(decided 2026-12-16): Windows 11 Notepad paints its document only after a real restore and takes the foreground on
any restore, so the helper restores it with `SC_RESTORE`, gives the previous foreground window and focused control
back, and replies `focusTaken: true`. A previous foreground at higher integrity (an elevated app) cannot be given
back from medium integrity (`SetForegroundWindow` and `SwitchToThisWindow` measured as no-ops); Notepad then keeps
the foreground and the reply still says `focusTaken: true`. The approvals list
(`openskydive trust`) keys Windows apps by lower-case image name (`calculatorapp.exe`) or AUMID.

## Operations

Same table as `docs/native-executor.md`, with these Windows meanings:

| op | Windows behaviour |
|---|---|
| `ax` | UIA tree of the app's main window (control view, `CacheRequest` of the properties below), plus its menu bar when one exists |
| `frame` | One window: `Windows.Graphics.Capture` single frame (`CreateForWindow`, `IsBorderRequired = false` where the OS allows), fallback `PrintWindow(PW_RENDERFULLCONTENT)`. `width`/`height` in pixels, `scale` = window DPI / 96, `window` = `{x, y, width, height, id}` with `id` the HWND as a number. No capture session outlives the call. `blank: true` when the window shows nothing below its title bar (with the display asleep a freshly started UWP or WinUI app, such as Paint, shows only its title bar); `PrintWindow` is tried first and kept when it shows something |
| `frame` + `ocr` | `Windows.Media.Ocr` over the frame, languages in order zh-Hans, zh-Hant, en-US among those installed; same `{text, x, y, width, height, confidence}` shape (`confidence` is 1 when the engine gives none) |
| `hash` | Cheap change detector of the same window (downscaled pixel hash or UIA structure hash) |
| `click`, `drag`, `scroll` | Spike order (`docs/windows-input-spike.md`). The window under the point is found from the target's own top-level window (`ChildWindowFromPointEx`), so a covered window still gets its control. Some controls still check the window under the mouse when the button comes up (a WinForms button raises Click only when `WindowFromPoint` is itself), so before a mouse click, drag or wheel (not an MSAA action) the helper hit-tests the point (`src/cover.rs`, `src/input/cover.rs`): under another app's window the input still goes out and the reply carries `covered: <note>`, which `act` adds to the step's note; under one of OpenSkydive's own windows (`OpenSkydive.exe`, such as the command bar's result card, which moves aside when an agent's step lands under it) it waits up to 800 ms for the window to give way and otherwise fails with `covered: ...`, sending nothing. Classic Win32 and DirectUI: posted mouse / wheel messages (any button, `count`, `hold_ms`, `ctrl`/`shift`/`alt` held in the target thread's key state). XAML: a plain left click through MSAA (`accSelect` for list, tree, row and tab items, else `accDoDefaultAction` of the hit or its nearest ancestor); scroll and drag `needs-focus`. Chromium / Electron (non-high-risk only): CDP over loopback when the app already exposes `--remote-debugging-port` (`src/executor/cdp.js`, pure background), else brief focus in the helper (`AttachThreadInput` + `SetForegroundWindow` + `SendInput` + cursor/foreground restore, replying `focusTaken: true`, `focusMs`, `focusRestored`). High-risk apps (browsers, terminals, password managers) always answer `needs-focus` and are never driven. An element target acts at its centre the same way. Never UIA pattern calls: they bring the target to the foreground |
| `type` | Unicode text intact (Chinese, emoji): posted `WM_CHAR` per UTF-16 unit to the window holding focus in the target's GUI thread; `\n` and `\t` act as keys (XAML: `needs-focus` for those). Chromium / Electron (non-high-risk only): CDP `Input.insertText` when available (pure background), else brief focus with `SendInput` (`KEYEVENTF_UNICODE`), replying `focusTaken: true`, `focusMs`, `focusRestored` |
| `key` | xdotool-style names. `super` and `cmd` mean Ctrl (the primary command modifier, so plans written for a Mac keep working); `win` names the Windows key. `alt`, `shift`, `ctrl` as written. Classic windows: posted key messages, modifiers held in the target thread's key state. XAML: a character key without modifiers (letters, digits, punctuation) goes as `WM_CHAR`; `Escape`, `Return`, `Tab`, `BackSpace`, arrows and modifier combinations answer `needs-focus` (posted key-down and `WM_CHAR` 0x1B both measured: neither lands). The Windows key: `needs-focus`. Chromium / Electron (non-high-risk only): CDP `Input.dispatchKeyEvent` when available (pure background), else brief focus with `SendInput`, replying `focusTaken: true`, `focusMs`, `focusRestored` |
| `window` | Main window frame in virtual-screen physical pixels (`DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)`) |
| `element` | Centre of an element in the same space as `window`, and its `label`; `want.text` matches a label equal to it, else one that starts with it |
| `frame` + `max_width` (optional) | Cap the frame's width; the smaller frame's size is then the coordinate space. A helper may ignore it: the service then scales the frame down itself (macOS only today) |
| `frame` + `stream: true` | Live video for a realtime brain (`src/agent/video.js`): one WGC/PrintWindow capture per pull, scaled to `max_width` (default 1024), never changing the pixel space of coordinate input. Reply `{seq, data, mime, width, height, streaming: true}` (`image/png`), or `{seq, unchanged: true}` when the window's pixels are unchanged since the last pull (seq does not advance). `fps`/`after` are accepted for parity with the macOS stream; the client pulls at its own pace and ignores a frame it already has |
| `reset` | Drop window bindings, release held keys and buttons; element indices stay valid until the next `ax` of that app |
| `pid` | The running process `app` names, 0 when it is not running; never launches it |
| `quit` | Closes the app as its windows' close buttons do: `WM_CLOSE` to each of its app windows, in the background; never launches or kills it. `state`: `quit` (the process exited or no app window is left, as a closed UWP app may linger suspended), `not-running`, or `running` after `timeout_ms` (most likely a dialog such as unsaved changes). Explorer, the shell hosts and OpenSkydive are refused; an elevated app answers `permission: elevated` |

`modifiers` on `click` / `drag` (`cmd`, `shift`, `alt`, `ctrl`) map as for `key`. The Device Hub `cmd` default of
macOS does not apply on Windows.

Every op leaves the foreground window, the keyboard focus and the cursor position exactly as they were. Never
`SetForegroundWindow`, `SetCursorPos`, `SendInput` or UIA `SetFocus` on another app's window: anything that needs them
fails with `needs-focus: <why>` instead. The only exceptions are a launch that takes the foreground anyway, the
Notepad restore (both above, both given back and reported as `focusTaken`), brief focus for non-high-risk Electron /
Chromium apps without a loopback CDP port (restores cursor and previous foreground/focus, replies `focusTaken: true`,
`focusMs`, and `focusRestored` — `false` when the previous foreground is elevated and cannot be given back from medium
integrity; target under 1 s), and `draw` / `open_app` with `front: true` in the service (below). High-risk apps
(browsers, terminals, password managers) are never driven by either CDP or brief focus.

## After wave 1: drawing, app names, dialogs, frame size

- `draw` is the one step that takes the foreground, as on macOS: `src/executor/pen-win.js` (in the service, not the
  helper, whose rule above stays) raises the window of the last frame (`AttachThreadInput` + `SetForegroundWindow`,
  never a key: an Alt tap puts the app's menu bar into keyboard mode, which swallows the pen), draws each polyline with
  `SendInput` (absolute, virtual-desktop coordinates, per-monitor DPI aware), checks before every 6 strokes that the
  window is still in front, then puts the cursor and the previous front window back. It refuses before pressing when
  a stroke's start, middle or end is not on that window or the window's shape differs from the screenshot. Measured on
  Paint: a square drawn at frame pixels 600-700 x 350-450 landed exactly there, and the cursor came back.
- `open_app` with `front: true` raises a running app's window the same way. Paint and Notepad (WinUI) render their
  content only after they have been in front, so a canvas is raised before its screenshot.
- App names as people say them ("剪映", "画图") come from the Start menu when the helper does not know them
  (`src/platform/win32-apps.js`): the entry's AUMID, or its shortcut's program; later calls name the running image.
  The helper also takes a windowed process with the launched image's name, for launchers that start the real app from
  another folder and exit (剪映's `Apps\JianyingPro.exe`).
- A main window disabled by a modal dialog it owns (an update prompt, a push-notification prompt) resolves to that
  dialog (`GW_ENABLEDPOPUP`), so observe shows what the user sees and clicks reach it.
- The helper returns full-size frames; `max_width` is applied in the service in plain JavaScript
  (`src/executor/native/png.js`; macOS keeps `sips`).

## AX text format

Same lines as macOS, so `src/executor/axframe.js` `parseAxLine`, `ax_contains` and the vision fallback parse them:

```
Window: "Calculator", App: CalculatorApp.exe.
0 window Calculator, ID: main
	1 group Display is 0
		7 text Description: Display is 0, ID: CalculatorResults
		17 button Five, ID: num5Button, Secondary Actions: Invoke
34 menu bar
```

- Role noun: the English name of the UIA control type in lower case with spaces (`button`, `edit`, `list item`,
  `menu bar`, `tab item`), from a fixed table: never `LocalizedControlType`, which follows the display language.
- Title after the role: `Name`. Attributes, separated by `, `: `Description` (`FullDescription`, else
  `HelpText`), `ID` (`AutomationId`), `Value` (ValuePattern, else RangeValue as a number, else Toggle state),
  `Secondary Actions` (supported action patterns: `Invoke`, `Toggle`, `Expand`, `Select`, `Scroll`).
- Offscreen and zero-size elements are dropped; depth capped at 40, elements at 4000 (the tail says how many were cut).

## Input: the main risk, spiked first

Background coordinate input has no general Windows equivalent. Posted window messages (`WM_LBUTTONDOWN` to the child
HWND under the point) reach classic Win32 controls, but XAML (Calculator, new Notepad, Settings) and Chromium/Electron
surfaces render into one HWND and often ignore posted mouse messages; `SendInput` moves the real cursor and goes to
the foreground window. WIN·输入's first deliverable is a spike over the acceptance matrix that measures, per surface
and per method (posted messages, UIA `ElementFromPoint` plus a pattern, `WM_POINTER` injection where it stays in the
background), what lands and what breaks the invariants. Its results go to `docs/windows-input-spike.md` and the chosen
order of methods into the `click` row above before the full op set is built. Text input is spiked the same way:
ValuePattern / TextPattern, `WM_CHAR` / `WM_IME_CHAR` to the focused child (`GetGUIThreadInfo`), clipboard paste via
posted `WM_PASTE`.

## Acceptance

Per op and per app: success checked by independent readback (a fresh `ax` or the app's own state, never the helper's
`ok`), latency, and cursor position, foreground window and focused element unchanged. Matrix: a classic Win32 app
(Character Map), Calculator (XAML), Notepad (Windows 11), File Explorer, an Electron app (VS Code), and an app with no
UIA content for OCR. Wave 1 is done when `npm test` passes on Windows and macOS, `openskydive doctor` is green on
Windows, and a Windows e2e drives Calculator to a checked result over MCP at normal integrity.

## Rules for every tab

- Public repository: no host names, IP addresses, user or account names, or private paths in code, docs or commit
  messages. English only. Files 200 lines or fewer, hard limit 300. Stage explicit paths only.
- macOS keeps working: `npm test` passes on the Mac before every push; platform code branches on `process.platform`.
- Live tests on a Windows host hold that host's GUI lock and run in its interactive session at normal integrity.
