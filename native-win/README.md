# openskydive-native.exe (Windows helper)

OpenSkydive's Windows executor helper. It speaks the macOS helper's JSON-lines protocol on a
per-user named pipe; the contract is [docs/windows-executor.md](../docs/windows-executor.md).

## Build and test

```powershell
cd native-win
cargo test            # platform-neutral units: AX format, app names, framing, raster, OCR text
cargo build --release # target\release\openskydive-native.exe
```

`cargo test` also runs on macOS (only the platform-neutral modules build there).

## Run

The service starts the helper itself (detached, hidden). By hand: run the exe in your desktop
session; it listens on `\\.\pipe\openskydive-native-<user name>` (`OPENSKYDIVE_NATIVE_SOCK`
overrides the path), keeps one instance per session and logs to
`%LOCALAPPDATA%\OpenSkydive\native.log`. Requests on one connection run at once on a pool of worker threads
(docs/windows-executor.md, "Overlapping requests"); `OPENSKYDIVE_NATIVE_TRACE=1` logs each op's start and end.

A helper started from a remote shell has no desktop: `health`, `ping` and `reset` answer, every
other op answers `permission: no-desktop`.

## Live check

`scripts\run-live.ps1` runs `scripts\live-check.ps1` in the signed-in user's interactive session
at normal integrity (one-shot scheduled task), then removes the task. The check drives
Calculator (AUMID), Character Map, Notepad (a new minimized window) and Explorer (its taskbar
when no folder window is open), and records per op: the reply, latency, and the foreground
window, focused window and cursor position before and after, measured by the script itself.
Frames, AX text and OCR lines land in `target\live\`. It closes only the processes and Explorer
windows it opened. Hold the machine's GUI lock while it runs if other people or agents share the
desktop.

## Measured (Windows 11, 2560 x 1440 at 100 %, release build)

Latency as seen by the PowerShell client over the pipe, warm helper; every op left the
foreground window, the focused window and the cursor unchanged.

| op | Calculator | Character Map | Notepad | Taskbar |
|---|---|---|---|---|
| `window` | 47-60 ms | 800 ms (launch) | 330 ms (restore from minimized) | 95-117 ms |
| `ax` | 60-103 ms | 68-99 ms | 79-120 ms | 117-151 ms |
| `frame` | 250-355 ms (first, GPU setup) | 92-145 ms | 126-390 ms | 143-154 ms |
| `frame` + `ocr` | 183-196 ms | 131-140 ms | 144-164 ms | 176-197 ms |
| `hash` | 96-129 ms | 102-133 ms | 98-132 ms | 163-188 ms |
| `element` | 50-54 ms | 50-65 ms | 54-58 ms | 100-102 ms |

`health` 22-25 ms, `reset` 41-45 ms. Launching an app that was not running (Character Map)
takes the foreground on some apps despite `SW_SHOWNOACTIVATE`; the helper restores the previous
foreground window and focused control and replies `focusTaken: true`.

## Known limits

- Windows 11 Notepad started minimized shows an empty editor after a restore without
  activation, and takes the foreground on any restore. The helper restores Notepad for real
  (`SC_RESTORE`), gives the previous foreground and focused control back and replies
  `focusTaken: true`. A previous foreground of an elevated app cannot be given back from
  normal integrity (`SetForegroundWindow` and `SwitchToThisWindow` both have no effect).
- A UWP app's `Windows.UI.Core.CoreWindow` is not always a child of its frame (Calculator's
  can be a cloaked top-level window); the helper then pairs frame and CoreWindow by title and
  client size.
- Windows OCR is weaker than Apple Vision on small Chinese UI text; large text and Latin text read
  well.
- A target at higher integrity (an elevated app) answers `permission: elevated (<image>)` for
  `ax` and input; `frame` still captures it.
