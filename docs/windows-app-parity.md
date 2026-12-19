# Windows app parity with the macOS app

The Windows app (`app-win/`) is an exact replica of the macOS app (`app/`): same layout, sizes, colours, type, copy
and motion. This page holds the rules every screen follows, the acceptance method, and the pass/fail table. Each
screen's measured spec is in its own file:

| Spec | Screens |
|---|---|
| [windows-parity/command-bar.md](windows-parity/command-bar.md) | command bar (every state and size), status row, Agent card, output card, task rows, open/close motion, cursor companion |
| [windows-parity/onboarding.md](windows-parity/onboarding.md), [onboarding-pages.md](windows-parity/onboarding-pages.md), [app-shell.md](windows-parity/app-shell.md) | onboarding pages 1-3, backdrop, drag helper, taskbar/tray entry points and menus |
| [windows-parity/settings.md](windows-parity/settings.md), [settings-panes.md](windows-parity/settings-panes.md), [whats-new.md](windows-parity/whats-new.md) | Settings window and every pane, GlassDropdown, What's New |
| [windows-parity/reference-manifest.md](windows-parity/reference-manifest.md) | the macOS reference captures: state, launch options, size, checksum |
| [windows-parity/gaps.md](windows-parity/gaps.md) | the current gap list per screen, with owner and spec section |

Values come from the Swift source (`app/Sources/OpenSkydive/*.swift`, cited `File.swift:line`) and are checked
against reference captures of the macOS app. Where the source and a capture disagree, the capture wins and the spec
says so.

## 1. Shared rules

| Topic | Rule |
|---|---|
| Units | One macOS point = one Windows effective pixel (DIP). Every size in the specs is in points/DIP. Captures are compared at the same logical size: macOS captures are 2x and are halved before comparing with a 100 % Windows capture. |
| Font | SF Pro cannot ship on Windows (Apple licence). Use **Segoe UI Variable** at the same point size: `Display` for 20 pt and up, `Text` for 12-19 pt, `Small` below 12 pt. Weights: regular 400, medium 500, semibold 600, bold 700. Monospaced digits: `Segoe UI Variable` with tabular figures (`Typography.NumeralAlignment = Tabular`). |
| Icons | SF Symbols cannot ship on Windows (Apple licence). Each SF Symbol named in the specs is drawn with the closest [Fluent System Icons](https://github.com/microsoft/fluentui-system-icons) glyph (MIT) at the same box size and weight, or as an original path where no glyph is close (the `waveform` mic glyph, `point.3.connected.trianglepath.dotted`). Never copy Apple glyph outlines. Overlay-check each glyph against the reference. |
| Brand | Our brand mark only: the split ring with the white pointer (`BrandRing.swift`, `design/`), our app icon, our name "OpenSkydive". |
| Port | The app talks to the service at `127.0.0.1:18790` (`/health`, `/mcp`, `/agent`, `/events`) and nowhere else. |
| Copy | The English source strings and their zh-Hans and zh-Hant translations from `app/Resources/*.lproj` are reused verbatim, with platform words swapped: `Mac` → `PC`, `⌘` → `Ctrl+`, `⌥` → `Alt+`, `⌃` → `Ctrl+`, `Dock` → `taskbar`, `menu bar` → `system tray`, `System Settings` → `Windows Settings`. Any other change to copy needs the founder. |
| Glass | Dark glass (`Glass.swift:18-21`): tint white 0.16 at 0.78 opacity over a live, blurred backdrop, dark colour scheme in both system appearances; over an empty backdrop it reads **#272727** (measured). Windows: a Composition backdrop brush with a Gaussian blur, the tint layer above it, and a 1 DIP rim; the result over a black, a white and a mid-grey window must match the macOS capture over the same backdrop within the colour tolerance. Liquid morphs between glass shapes (output card and its close disc, Agent capsule and its card) are part of the look and must be drawn. |
| Springs | SwiftUI `spring(duration: d, bounce: b)` maps to a unit-mass spring with damping ratio `ζ = 1 − b`, stiffness `k = (2π/d)²`, damping `c = 4πζ/d`. Composition: `SpringVector3NaturalMotionAnimation` / `SpringScalarNaturalMotionAnimation` with `DampingRatio = ζ` and `Period = d / 2π` seconds. Example: `spring(0.5, 0.28)` → ζ 0.72, k 157.9, c 18.1. |
| Curves | `easeOut` = cubic-bezier(0, 0, 0.58, 1); `easeIn` = (0.42, 0, 1, 1); `easeInOut` = (0.42, 0, 0.58, 1). Where the source computes its own curve (the taskbar flight), use its formula. |
| Reduced motion | Windows "Animation effects" off = macOS Reduce Motion: use the reduced variant each spec names. |

## 2. Acceptance

A screen passes only when all of these hold against its macOS reference at the same state, size, language and
appearance:

1. **Layout:** every edge of every element within **1 DIP** (overlay of the halved macOS capture on the Windows capture).
2. **Colour:** fills, text and strokes within **ΔE2000 3** (sampled at the points listed in the spec, same backdrop).
3. **Type:** same size and weight per the font rule; text box width within 3 % (Segoe and SF metrics differ).
4. **Copy:** identical strings after the platform-word swap, in en, zh-Hans and zh-Hant.
5. **Motion:** durations and curves as specified; a short recording of each animated transition, watched side by side, shows no visible difference in timing or path.

Method: macOS references are captured with the app's launch options (`--show <surface>`, see `app/README.md`) and
`screencapture -l` at 2x; Windows screens are captured in the interactive session at 100 % scale with
`win-desktop screenshot --window-id`. For each screen the comparison produces a side-by-side image and a 50 %
overlay; the results are recorded in the table below.

## 3. Status

| Screen | State | Owner tab | Result | Evidence |
|---|---|---|---|---|
| Command bar | empty, typing, listening, running, steer, stopped, finished, output open, failed, tasks, Agent card | WIN·命令栏 | round 10: every state and both sizes match by eye, no open gap | [gaps](windows-parity/gaps.md) |
| Command bar size | 70 %, 100 %, 160 % | WIN·命令栏 | round 9: 70 % and 160 % scale as one transform, centred (S1) | [gaps](windows-parity/gaps.md) |
| Cursor companion | two agents with name tags, light and dark | WIN·命令栏 | round 11: matches by eye (six cursors, family colours, layout); motion not compared | [gaps](windows-parity/gaps.md) |
| Taskbar flight | open and close from the taskbar button | WIN·命令栏 | not built | — |
| Onboarding | pages 1, 2, 3 | WIN·外壳 | round 9: matches by eye, no open gap (per-edge 1 DIP measurement not run) | [gaps](windows-parity/gaps.md) |
| Drag helper | permissions helper | WIN·外壳 | n/a on Windows (no TCC lists); see onboarding spec | — |
| Settings | Account, General, Shortcuts, Voice, Model, Connected Agents, Service, Permissions | WIN·外壳 | round 9: matches by eye, no open gap (per-edge 1 DIP measurement not run) | [gaps](windows-parity/gaps.md) |
| What's New | feed, card, full-size image | WIN·外壳 | round 9: matches by eye, no open gap (per-edge 1 DIP measurement not run)| [gaps](windows-parity/gaps.md) |
| Tray menu | every item, order, separators | WIN·外壳 | built (`Shell/TrayIcon.cs`), with Check for Updates… after Contact Support as on macOS (`Shell/UpdateCheck.cs`, docs/releasing.md) | — |

Decided by the founder (2026-12-17):

1. Onboarding page 2 on Windows keeps the macOS page layout, title and row style and fills the rows with the Windows
   checks (native helper, desktop session, normal integrity). The current shell already does this.
2. Command bar shortcut on Windows: the default stays Ctrl+Space, the same as macOS. When Windows refuses it (a
   Chinese input method owns Ctrl+Space), the app registers Ctrl+Alt+Space instead, and onboarding, the tray menu and
   Settings show the key that is actually registered. A shortcut changed in Settings is the one registered.
   Built (2026-12-17): `CommandBar/HotkeyCenter.cs` registers the Settings keys and treats a key listed in an
   installed CJK input method's IME hotkey table (`ImmGetHotKey`; Microsoft Pinyin lists Ctrl+Space) as refused,
   even though `RegisterHotKey` would accept it; the stop key falls back from Ctrl+Alt+Esc to Ctrl+Alt+Shift+Esc.
   `Shell/Hotkeys.cs` (`ActiveHotkeys`) holds what was registered for onboarding, the tray menu and Settings, and
   Settings records a new key by clicking its keycap.

## 4. Not OpenSkydive

A Windows panel showing the copy "真实桌面 · 纯视觉" and the error "Could not reach http://127.0.0.1:18599/…"
has been seen online. It is not OpenSkydive: none of those strings or that port exist in this repository. The
Windows app must never use that copy, never use port 18599, and always shows our brand mark and name, so it cannot
be mistaken for that product.
