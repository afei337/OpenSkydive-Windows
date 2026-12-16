# Windows executor: contract

OpenSkydive on Windows, wave 1: the service (`src/`, unchanged MCP surface) runs on Windows and drives apps through
a Windows build of the native helper. The JS side stays fixed: the helper speaks the same JSON-lines protocol, the
same ops, the same AX text format and the same `needs-focus:` / `permission:` errors as the macOS helper
(`docs/native-executor.md`). Windows is a second helper behind `NativeExecutor`, not a third executor backend.

Out of wave 1: the Windows app (tray, hotkey bar, HUD, onboarding, settings, voice), an installer, and the `chatgpt`
backend (it needs the macOS ChatGPT app; on Windows it fails with a clear message). The `draw` step is available.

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
   session interactive, integrity level, and a probe (`ax` and `hash` of Explorer's taskbar or an open window).

## Transport

Node on Windows cannot connect to a filesystem path: `net.createConnection` needs a named pipe. The default socket on
win32 is `\\.\pipe\openskydive-native-<user name>`, created with an ACL for the current user only. The client
(`src/executor/native/client.js`) is unchanged; only `DEFAULT_SOCKET` gains a win32 branch. Requests and replies are
JSON lines exactly as on macOS: `{"id": n, "op": "...", ...}` → `{"id": n, "ok": true, ...}` or `{"ok": false, "error"}`.

## What `app` names

In this order: an absolute `.exe` path; an AppUserModelID (contains `!`, such as
`Microsoft.WindowsCalculator_8wekyb3d8bbwe!App`); an image name, case-insensitive, `.exe` optional (`notepad`,
`CalculatorApp.exe`); the FileDescription or main window title of a running process (`Calculator`). The helper
resolves it to the process's top-level visible window that is not a tool window; for an app that is not running it
launches it without activating it where Windows allows (`SW_SHOWNOACTIVATE`, `ShellExecuteEx` / app activation
manager for AUMIDs). If a launch takes the foreground anyway, the helper restores the previous foreground window and
replies `focusTaken: true`. A minimized window is restored without activation before `frame`. The approvals list
(`openskydive trust`) keys Windows apps by lower-case image name (`calculatorapp.exe`) or AUMID.

Friendly aliases are resolved before process lookup, so natural-language planners work when the app is not already
running: `Calculator` / `Calc` / `计算器` use the Calculator AUMID; `Notepad` / `记事本`, `Explorer` / `File Explorer` /
`文件资源管理器`, and `Paint` / `MS Paint` / `画图` use their image names (`notepad.exe`, `explorer.exe`, `mspaint.exe`).

## Operations

Same table as `docs/native-executor.md`, with these Windows meanings:

| op | Windows behaviour |
|---|---|
| `ax` | UIA tree of the app's main window (control view, `CacheRequest` of the properties below), plus its menu bar when one exists |
| `frame` | One window: `Windows.Graphics.Capture` single frame (`CreateForWindow`, `IsBorderRequired = false` where the OS allows), fallback `PrintWindow(PW_RENDERFULLCONTENT)`. `width`/`height` in pixels, `scale` = window DPI / 96, `window` = `{x, y, width, height, id}` with `id` the HWND as a number. No capture session outlives the call |
| `frame` + `ocr` | `Windows.Media.Ocr` over the frame, languages in order zh-Hans, zh-Hant, en-US among those installed; same `{text, x, y, width, height, confidence}` shape (`confidence` is 1 when the engine gives none) |
| `hash` | Cheap change detector of the same window (downscaled pixel hash or UIA structure hash) |
| `click`, `drag`, `scroll` | Spike order (`docs/windows-input-spike.md`). The window under the point is found from the target's own top-level window (`ChildWindowFromPointEx`), so a covered window still gets its control. Classic Win32 and DirectUI: posted mouse / wheel messages (any button, `count`, `hold_ms`, `ctrl`/`shift`/`alt` held in the target thread's key state). XAML: a plain left click through MSAA (`accSelect` for list, tree, row and tab items, else `accDoDefaultAction` of the hit or its nearest ancestor); scroll and drag `needs-focus`. Chromium / Electron: `needs-focus`. An element target acts at its centre the same way. Never UIA pattern calls: they bring the target to the foreground |
| `type` | Unicode text intact (Chinese, emoji): posted `WM_CHAR` per UTF-16 unit to the window holding focus in the target's GUI thread; `\n` and `\t` act as keys (XAML: `needs-focus` for those). Chromium / Electron: `needs-focus` |
| `key` | xdotool-style names. `super` and `cmd` mean Ctrl (the primary command modifier, so plans written for a Mac keep working); `win` names the Windows key. `alt`, `shift`, `ctrl` as written. Classic windows: posted key messages, modifiers held in the target thread's key state. XAML: a character key without modifiers (letters, digits, punctuation) goes as `WM_CHAR`; `Escape`, `Return`, `Tab`, `BackSpace`, arrows and modifier combinations answer `needs-focus` (posted key-down and `WM_CHAR` 0x1B both measured: neither lands). The Windows key and Chromium / Electron: `needs-focus` |
| `window` | Main window frame in virtual-screen physical pixels (`DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)`) |
| `element` | Centre of an element in the same space as `window`, and its `label`; `want.text` matches a label equal to it, else one that starts with it |
| `draw_begin`, `draw_check`, `draw_chunk`, `draw_end` | Explicit foreground exception for the `draw` step. Save foreground/focus/cursor; bring the exact target HWND forward and settle; check sample points stay on that window and not on interactive controls, text with content, or the title bar/tool bar; draw frame-pixel polylines with real `SendInput` mouse moves (3 px interpolation); re-activate up to 3 times if focus is lost while the frame stays identical; restore the cursor and previous foreground/focus on `draw_end` or `reset`. The service calls these ops in polyline chunks so abort lands between chunks |
| `frame` + `max_width` (optional) | Cap the frame's width; the smaller frame's size is then the coordinate space. A helper may ignore it: the service then scales the frame down itself (macOS only today) |
| `reset` | Drop window bindings, release held keys and buttons; element indices stay valid until the next `ax` of that app |

`modifiers` on `click` / `drag` (`cmd`, `shift`, `alt`, `ctrl`) map as for `key`. The Device Hub `cmd` default of
macOS does not apply on Windows.

Every background op leaves the foreground window, the keyboard focus and the cursor position exactly as they were.
Never use `SetForegroundWindow`, `SetCursorPos`, `SendInput` or UIA `SetFocus` on another app's window in a
background op: anything that needs them fails with `needs-focus: <why>` instead. The `draw_*` session is the one
explicit exception and restores all three before it returns.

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
Windows, and Windows e2e tests drive Calculator to a checked result and Paint through the real-mouse `draw` step
over MCP at normal integrity (`test/e2e-win.js`, `test/draw-win.js`).

## Rules for every tab

- Public repository: no host names, IP addresses, user or account names, or private paths in code, docs or commit
  messages. English only. Files 200 lines or fewer, hard limit 300. Stage explicit paths only.
- macOS keeps working: `npm test` passes on the Mac before every push; platform code branches on `process.platform`.
- Live tests on a Windows host hold that host's GUI lock and run in its interactive session at normal integrity.
