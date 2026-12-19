# Windows input spike: results

Which background input lands on which Windows surface without moving the cursor, the foreground window or the
keyboard focus. Measured 2026-12-16 on Windows 11 (Chinese display language, 100 % scale) with
`native-win/src/input/spike` (`osd-input-spike run <dir>`), run as a one-shot scheduled task in the interactive
session at medium integrity, per-monitor-v2 DPI aware (the run header checks all three).

## Method

- The spike opens its own windows (a new HWND each, never one it did not open): Character Map (classic Win32
  dialog), Calculator (UWP XAML in an `ApplicationFrameWindow`), Notepad (WinUI 3; its document is a
  `RichEditD2DPT` child window), File Explorer on a temp folder (DirectUI list), Cursor with a temp
  `--user-data-dir` (Electron, a VS Code fork; VS Code itself was not installed). Cursor ran with
  `--force-renderer-accessibility` so the readback could see its tree.
- The spike's own topmost window holds the foreground, so every target is in the background. Every row runs
  twice: target visible, and target covered by that window at the target point.
- Landed = an independent UIA readback changed as expected (display value, tab count, selection, document text,
  scroll percent; pixel hash for Cursor scroll). Invariants are sampled before the action and 300 ms after it:
  foreground window, focused window, cursor position and visibility, clipboard.

## Click (left, single)

| Method | Charmap (Win32) | Calculator (UWP XAML) | Notepad tab bar (WinUI 3) | Explorer list (DirectUI) | Cursor (Electron) | Invariants |
|---|---|---|---|---|---|---|
| Posted `WM_MOUSEMOVE`/`WM_LBUTTONDOWN`/`UP` to the deepest child under the point (`ChildWindowFromPointEx` from the target's top-level, so covering windows do not matter) | lands, covered too | no | no | lands, covered too | no | kept |
| Same, `SendMessage` | lands | no | n/a | lands | no | kept |
| Posted to the top-level window | no | no | no | no | no | kept |
| UIA `ElementFromPoint` + pattern | lands visible; covered hits the covering window | same | same | no pattern on the hit cell | no | **foreground and focus move to the target** |
| UIA hit test inside the target's tree + pattern (Invoke, Toggle, ...) | lands | lands | lands | no pattern on the hit cell | no | **foreground and focus move to the target** |
| MSAA `accHitTest` in the target's child window + `accDoDefaultAction` | lands, covered too | **lands, covered too** | hit test fails from the bridge window | default action is "double click": **opens the file** and moves the foreground | no action found | kept, except Explorer's open |
| MSAA `accSelect(TAKESELECTION)` on a list item | n/a | n/a | n/a | **lands, covered too** | no | kept |
| `InjectSyntheticPointerInput` (touch) | no | lands visible only | lands visible only | lands visible only | no | **foreground moves; covered hits the cover** |
| Posted `WM_POINTERDOWN`/`UP` | no | no | no | no | no | kept |

UIA reads (`ElementFromPoint`, properties) never move the foreground; every UIA *pattern call* tried (Invoke,
SelectionItem, ValuePattern.SetValue, ScrollPattern.Scroll) does, on all four apps that support them. The same
action through MSAA on the same element does not, so the activation comes from the UIA client path, not from
the apps.

## Text and keys

Test string `Hi 你好 🙂👍🏽👨‍👩‍👧❤️` (CJK, surrogate pairs, a skin-tone modifier, a ZWJ sequence, a variation
selector). The target is the window holding focus in the target's own GUI thread (`GetGUIThreadInfo`), which a
background thread keeps.

| Method | Charmap | Calculator (`12`) | Notepad | Explorer type-ahead (`0-g`) | Cursor | Invariants |
|---|---|---|---|---|---|---|
| Posted `WM_CHAR` per UTF-16 unit | (focus was the glyph grid) | lands | **lands intact** | no | no | kept |
| Posted `WM_IME_CHAR` | as `WM_CHAR` | lands | lands intact | no | no | kept |
| `WM_PASTE` with the text on the clipboard | n/a | no | no | no | no | kept, clipboard restored |
| UIA `ValuePattern.SetValue` (old + new) | refused | no ValuePattern | lands, replaces the whole text | refused | lands, replaces the whole text | **foreground moves** |
| MSAA `put_accValue` (old + new) | grid has no value | not implemented | lands, replaces the whole text | not implemented | refused | kept |
| Posted `WM_CHAR` to `Chrome_RenderWidgetHostHWND` | | | | | no | kept |
| Key `Return`, posted `WM_KEYDOWN`/`UP` | | | lands | | no | kept |
| Key `ctrl+a`, posted with Ctrl set in the target thread's key state (`AttachThreadInput` + `SetKeyboardState`, restored after) | | | lands | | no | kept |
| Key `ctrl+a` / `ctrl+v`, posted without key state | | | types `a` / `v` | | no | kept |
| Key `ctrl+v` with key state | | | no | | no | kept |
| Key `Escape`, posted `WM_KEYDOWN` (Calculator) | | no | | | | kept |

## Scroll and drag

| Method | Notepad | Explorer | Cursor | Invariants |
|---|---|---|---|---|
| Posted `WM_MOUSEWHEEL` to the child under the point | lands, covered too | lands, covered too | no | kept |
| UIA `ScrollPattern.Scroll` | lands | lands | no pattern | **foreground moves** |
| Posted drag (down, 8 moves, up) | no: RichEdit selection reads the real cursor | not measured | not measured | kept |

## Chosen order (used by `native-win/src/input/`)

1. Find the deepest child window under the point from the target's own top-level window (covering windows do
   not matter); classify it by window class: classic (Win32, DirectUI, RichEdit), XAML (`Windows.UI.Core.CoreWindow`,
   `Microsoft.UI.Content.*`, `ApplicationFrameWindow`), Chromium (`Chrome_*`).
2. `click`: classic → posted button messages (any button, count, `hold_ms`, `ctrl`/`shift`/`alt` held in the
   thread's key state). XAML → MSAA at the point: `accSelect` for list, tree, row and tab items, else the default
   action of the hit or its nearest ancestor (plain left click only). Element targets click their centre the
   same way. Chromium, and anything without an action → `needs-focus`.
3. `type`: posted `WM_CHAR` to the target thread's focus window; `\n` and `\t` as keys. Chromium → `needs-focus`.
4. `key`: classic → posted key messages with modifiers held in the thread's key state; XAML → a character key
   without modifiers goes as `WM_CHAR`; `Escape` (measured: posted key-down and `WM_CHAR` 0x1B both ignored by
   Calculator), other named keys and modifier combinations `needs-focus`; the Windows key and Chromium → `needs-focus`.
5. `scroll`: posted wheel messages to the child under the point (5 notches a page); XAML, Chromium → `needs-focus`.
6. `drag`: posted messages on classic windows (controls that read the real cursor ignore it); XAML, Chromium →
   `needs-focus`.
7. Never: UIA pattern calls, `SendInput`, `SetCursorPos`, `SetForegroundWindow`, UIA `SetFocus`, touch injection.

## Open

- Electron/Chromium takes no background input by any method measured. The macOS helper has a founder-approved
  brief-focus exception for Electron editors; Windows has none yet.
- The ROG display runs at 100 % scale, so live runs cannot catch DPI mapping errors; `coords.rs` unit tests cover
  scaled frames and negative virtual-screen origins.
- `WM_CHAR` cannot be told apart from a lost message: the caller's next `observe` is the readback.

## Live check of the helper

`native-win/src/input/spike/live-check.mjs` drives `openskydive-native.exe` over its pipe in the interactive
session at medium integrity. Each op is checked by a fresh `ax` (or `hash` for scroll and the Explorer list),
and the foreground window and cursor are read before and after. 2026-12-16: 15 of 16 pass, foreground and
cursor unchanged in all 16, no `focusTaken`.

| Op | Surface | Path | Result |
|---|---|---|---|
| click element and pixel (Select) | Character Map | message | lands |
| click element (5), click element (Clear) | Calculator | MSAA | lands |
| type `12+30=` | Calculator | `WM_CHAR` | display 42 |
| key `Escape`, key `ctrl+c` | Calculator | | `needs-focus` (as designed) |
| type CJK + emoji, key `Return`, key `ctrl+a`, scroll up | Notepad document | message | lands, text intact |
| click element (new tab button) | Notepad tab bar (WinUI 3) | MSAA | **fails**: no accessible action at the point, `needs-focus` |
| click pixel (list item), scroll down | File Explorer | message | lands |
| type, click | Cursor (Electron) | | `needs-focus` (as designed) |

## Wave 2 spike: Electron and Chromium apps

Wave 1 established that Electron and Chromium windows ignore posted messages and expose no MSAA actions, while UIA
pattern calls pull the window to the foreground. Measured 2026-12-16 on Windows 11 (100 % scale, interactive desktop
session, normal/medium integrity) for two routes: Chromium DevTools Protocol (CDP) on loopback, and brief focus
(`AttachThreadInput` + `SetForegroundWindow` + `SendInput` + restore). Browsers (Chrome and Edge) were tested
read-only (never driven) and remain high-risk.

### Route A: Chromium DevTools Protocol (CDP)

Apps were launched with `--remote-debugging-port=<port>` and a temporary `--user-data-dir` while a separate Notepad
window held the foreground. Input used `Input.dispatchMouseEvent` (click, wheel), `Input.insertText` (Unicode CJK +
emoji `Hi 你好 🙂`), and `Input.dispatchKeyEvent`; `Runtime.evaluate` was used strictly for readback.

| App | CDP allowed (`--remote-debugging-port`) | Needs relaunch if already running | Click | `insertText` (CJK + emoji) | Key | Scroll | Invariants (fg, focus, cursor) |
|---|---|---|---|---|---|---|---|
| VS Code (user install) | yes (1 page target) | yes (second launch forwards args, no port opens) | 14–23 ms | 20 ms, lands intact (`Hi 你好 🙂`) | 12 ms | 32 ms | all unchanged |
| Cursor | **no** (no `/json/list` within 18–20 s; flag ignored/disabled) | yes | n/a | n/a | n/a | n/a | n/a |
| ComfyUI (Electron) | yes (1 page target) | yes | 24 ms | n/a (canvas/UI) | n/a | 31 ms | all unchanged |
| Chrome (read-only) | yes with temp `--user-data-dir` | yes | not driven | not driven | not driven | not driven | readback 432 ms (never driven) |
| Edge (read-only) | yes with temp `--user-data-dir` | yes | not driven | not driven | not driven | not driven | readback 246 ms (never driven) |

Key findings:
- When an Electron app exposes loopback CDP (VS Code, ComfyUI), background DOM input lands in 12–32 ms with zero
  foreground, focus or cursor movement.
- Single-instance Electron apps require a relaunch with `--remote-debugging-port` if already running without it;
  OpenSkydive must never restart a running app without the user's consent.
- Some Electron apps (Cursor) do not open a CDP port even when passed `--remote-debugging-port`, so CDP alone cannot
  cover all Electron apps.

### Route B: Brief focus (`AttachThreadInput` + `SetForegroundWindow` + `SendInput` + restore)

Target windows ran without CDP while a normal-integrity Notepad window held the foreground (and, in a separate run,
while an elevated `cmd.exe` window held the foreground). The routine snapshots foreground, focus and cursor, attaches
thread input queues, activates the target, sends real input (`SendInput` mouse / `KEYEVENTF_UNICODE` / virtual keys),
restores cursor (`SetCursorPos`) and previous foreground + focus, and reports `focusTaken: true`, `focusMs`, and
`focusRestored`.

| App | Previous foreground | Focused target | Restored previous fg | `focusMs` (target < 1 s) | Cursor restored | Notes |
|---|---|---|---|---|---|---|
| VS Code | Notepad (medium) | yes | yes | 243–466 ms | yes | `SendInput` click shifted DOM `activeElement`; fg, focus, cursor all restored |
| Cursor | Notepad (medium) | yes | yes | 476 ms | yes | fg, focus, cursor all restored |
| VS Code | `cmd.exe` (elevated / high) | yes | **no** (`fg_kept: false`) | 137 ms | yes | Medium integrity can take focus from an elevated window but cannot give it back (`SetForegroundWindow` and `SwitchToThisWindow` both fail across UIPI); target keeps foreground and reply reports `focusRestored: false` |

### Chosen order for Electron / Chromium

1. **Refuse high-risk apps** (browsers, terminals, password managers, consent/logon/remote desktop) in both the service
   and the helper.
2. **CDP** (service-side, `src/executor/cdp.js`) when the running Electron app already exposes a loopback
   `--remote-debugging-port` endpoint: pure background, ~15–35 ms, no focus or cursor change.
3. **Brief focus** (helper-side, `native-win/src/input/brief_focus.rs`) otherwise, for non-high-risk Electron/Chromium
   apps: activate, `SendInput`, restore cursor and previous foreground/focus, reply `focusTaken: true`, `focusMs`, and
   `focusRestored` (`false` when the previous foreground is elevated).
4. **`needs-focus`** when the app is high-risk or neither route succeeds.
