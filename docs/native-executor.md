# Native executor: contract

OpenSkydive's own macOS executor, with no OpenAI code. It replaces the backend that drives the ChatGPT
app's computer-use runtime (`src/executor/openskydive.js`, kept as the `chatgpt` backend for comparison
until the native one matches it). Founder 2026-12-15: build the whole executor in-house and compare the two
on background computer-use tasks.

## Parts and owners

| Part | Path | Language | Owner tab |
|---|---|---|---|
| Helper app: AX tree, window capture, AX actions, keyboard and text input, socket server | `native/` (Swift package; product `OpenSkydiveNative.app`) | Swift | NAT·核心 |
| Background pointer input (click, drag, scroll into a window that is not frontmost, pointer never moves) | `native/Sources/OSDNative/Pointer/` | Swift | NAT·指针 |
| JS backend over the socket, backend switch, doctor, bundling into OpenSkydive.app | `src/executor/native.js`, `src/executor/native/`, `src/config.js` (`executor.backend`), `app/build.sh` | JavaScript, shell | NAT·接入 |
| Comparison harness and report | `bench/compare/`, `docs/native-executor-results.md` | JavaScript | NAT·对照 |

Each tab edits only its paths; a change to this contract is committed here first and announced to the other
tabs with `session-send`.

## Process and permissions

1. `OpenSkydiveNative.app` is an LSUIElement app bundle, signed with the Developer ID identity `app/build.sh`
   already uses, so its Accessibility and Screen Recording grants survive rebuilds.
2. The service starts it through LaunchServices (`open -g -j -a`), so it is its own responsible process for TCC,
   never the service's Node. One instance per user; a second launch exits.
3. It listens on the Unix socket `~/.local/state/openskydive/native.sock` (0600). Requests and replies are JSON
   lines: `{"id": n, "op": "...", ...}` → `{"id": n, "ok": true, ...}` or `{"id": n, "ok": false, "error": "..."}`.
4. Requests on one connection run at the same time; replies come back as each finishes, matched by `id`.
   The service orders them (its per-app lanes, `src/lanes.js`): requests on different apps at once, pointer-only
   plans on one app at once too (two agents dragging in one window), anything that types, presses keys or names
   element indices alone on its app, and drawing with the real mouse alone. Gestures on one process take a lock
   in the helper, so the events of one drag never interleave with another's. Background `type` and `key` share an
   input gate in the helper; briefly taking the front for an Electron editor (below) holds it alone.
5. Without a grant it answers `{"ok": false, "error": "permission: accessibility"}` (or `screen-recording`) and
   never prompts by itself; onboarding in OpenSkydive.app asks.

## Operations

`app` is a bundle id, an app name or an `.app` path; the helper resolves it to a running pid and launches the
app in the background (`NSWorkspace.openApplication`, `activates = false`) when it is not running.

| op | arguments | reply | Meaning |
|---|---|---|---|
| `ax` | `app`, `full` | `text` | Accessibility tree of the app's main window plus its menu bar, in the text format below |
| `frame` | `app`, `ocr?`, `max_width?` | `png` (base64), `width`, `height`, `scale`, `window`, `text?` | `max_width` caps the frame's width (ScreenCaptureKit captures it that small; `scale` drops below the backing scale), and that frame's size is then the pixel space of coordinate input. One window, captured with ScreenCaptureKit (`SCScreenshotManager`, window filter); no stream outlives the call. With `ocr: true`, `text` lists the lines Apple Vision recognizes on the frame (zh-Hans, zh-Hant, en-US, on the Mac) as `{text, x, y, width, height, confidence}` in frame pixels, top-left origin; `observe` asks for it when the AX tree has no content (WeChat 4.x, canvases) |
| `hash` | `app` | `hash` | Cheap change detector of the same window (pixels or AX, the helper's choice) |
| `click` | `app`, `target`, `button?`, `count?`, `hold_ms?`, `modifiers?`, `window?`, `size?` | | `hold_ms` (default 22, at most 5000) is how long the button stays down (the mouse-up is built after the hold, so its timestamp shows it); `modifiers` (`cmd`, `shift`, `alt`, `ctrl`) ride on the button events; without it, coordinate input into Device Hub carries `cmd`, which its view of a streamed physical iPhone needs to forward the press, and `[]` sends a plain click; `target` is an element index from the last `ax` of this app, or `[x, y]` in the pixel space of a frame: of window `window` (its CGWindowID) at `size` (`{width, height}`) when given, which the client sends from its last `frame`; a gone `window` fails |
| `drag` | `app`, `from`, `to`, `modifiers?`, `window?`, `size?` | | `modifiers` as for `click`. Pixel points of the last frame (or of `window` at `size`, as for `click`) |
| `scroll` | `app`, `target`, `direction`, `pages`, `window?`, `size?` | | `target` as for `click` |
| `type` | `app`, `text` | | Unicode text arrives intact (Chinese, emoji); `\n` and `\t` act as keys |
| `key` | `app`, `key` | | xdotool-style: `Return`, `Escape`, `super+a`, `ctrl+shift+Tab` |
| `window` | `app` | `x`, `y`, `width`, `height` | Main window frame in global screen points |
| `element` | `app`, `index` or `want` | `x`, `y`, `label` | Centre of an element in global screen points, and its live label. `want` (`{id?, text?}`) matches the identifier, else a description or title equal to `text`, else one that starts with `text` (a label carrying a value, `totalProgress\|00:02:17:01`) |
| `pid` | `app` | `pid` | The running process `app` names, 0 when it is not running; never launches it. The service keys its per-app lanes on it, so a name, a bundle id and a path of one app share a lane |
| `reset` | `app?` | | With `app`: that app's request ended; drop its window bindings and end its indicator 4 s later unless another request on it comes first (requests on other apps may still run). Without: drop window bindings and release anything held. The activity indicator (below) ends 4 s later unless another request comes first. Element indices stay valid until the next `ax` of the app replaces them (a client observes in one request and clicks in the next); apps that quit are dropped |

Every op must leave the front app, the key window and the pointer position exactly as they were. Anything that
would need focus fails with `error: "needs-focus: <why>"` instead of taking it, with one exception (founder
2026-12-16): when `type` or `key` targets an inactive Electron web-area editor (such as Monaco in Cursor or
VS Code) that rejects background input, the helper briefly activates the target app and raises its window,
sends window-tagged key events, verifies readback, and immediately restores the previous front app and key
window, replying with `focusTaken: true` and `focusMs` (target under 1 s). No other app class takes focus.

## Activity indicator

While the helper works on an app, macOS marks that app's window with its window-sharing indicator: a purple pill
the target app itself draws at the window's top-left, the same mark a window shared in a call carries. It tells
the person which window an agent is driving. The helper holds a 2x2, 1 fps single-window `SCStream` on the
window from the first request that names the app (`frame` moves it to the window it captured) and drops its
frames; single-shot `SCScreenshotManager` captures never show the pill. It ends 4 s after `reset` unless another
request comes first, so it does not blink off between an agent's requests, and after 60 s without any request
from a client that never resets. If the person stops sharing from the pill, that app stays unmarked until the
indicators end. The pill covers the window's close, minimize and zoom buttons while it shows, and frames include
it. `OPENSKYDIVE_INDICATOR=0` in the helper's environment turns it off.

## AX text format

Same as the `chatgpt` backend, because the engine, the agent and the vision fallback parse it
(`src/executor/axframe.js` `parseAxLine`, `ax_contains`). One element per line, tab-indented by depth, index first:

```
Window: "Calculator", App: Calculator.
0 standard window Calculator, ID: main, Secondary Actions: Raise
	1 split group main, SidebarNavigationSplitView
			7 text Description: Edit field, Value: 1,048,576
			17 button Description: 5, ID: Five
			27 button Equals
34 menu bar
	35 Calculator
```

Role nouns are the AX role description in lower case; attributes are `Description`, `ID` (AXIdentifier),
`Value`, `Help`, `Secondary Actions`, separated by `, `. Indices are stable until the next `ax` of that app.

## JS backend

`src/executor/native.js` exports `NativeExecutor` with the same methods as `OpenSkydiveExecutor`: `ax`, `frame`,
`lastSize`, `hash`, `click`, `type`, `key`, `drag`, `strokes`, `scroll`, `windowFrame`, `elementCentre`, `reset`,
`close`. `executor.backend` in the config (`OPENSKYDIVE_EXECUTOR`): `native` (the default since
2026-12-16, founder decision after the comparison in docs/native-executor-results.md) or `chatgpt`.

## Comparison (acceptance for switching the default)

The harness runs the same background tasks on both backends and records, per task and backend: success
(independent readback, never the executor's own "ok"), latency, pointer moved, front app changed, key window
changed, leftover processes and capture streams, WindowServer CPU. App matrix: Calculator (AppKit), TextEdit
(Chinese and emoji), Notes, Finder, System Settings (SwiftUI), a Catalyst app, an Electron app (VS Code or Orca),
Xcode's simulator chooser or another heavy AppKit app, Preview. Native becomes the default when it matches or beats
`chatgpt` on success for every app in the matrix and never moves the pointer or the front app.

## App resolution

Several processes may share a bundle id or name: 剪映 (`com.lemon.lvpro`) runs its main app beside a tray helper
and nested service apps with the same id. The helper takes the regular (Dock) app with a window
(`InstancePick` in `native/Sources/OSDNativeSupport`), never simply the first one listed. For helpers built before
that rule, the service sends the Foreground instance's `.app` path instead of such a bundle id
(`src/executor/native/apps.js`, from `lsappinfo`, cached for a minute).
