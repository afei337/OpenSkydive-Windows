# Command bar and cursor companion: Windows parity spec

Values are read from the Swift source (cited as `File.swift:line` under `app/Sources/OpenSkydive/`) and checked
against reference captures of the macOS app at 2x (one point is two device pixels). On Windows one point is one
effective pixel (DIP). Rules shared by every screen (units, fonts, icons, glass, springs, tolerances) are in
[../windows-app-parity.md](../windows-app-parity.md).

## 1. Panel

| Property | Value | Source |
|---|---|---|
| Panel size at 100 % | 600 × 136 pt; +300 pt while the output card or the Agent card is open; +48 pt per task row (at most 4 rows, plus one "+N more" row) | `HUDController.swift:63`, `:65`, `TaskBoard.swift:25-28` |
| Size factor | 70 % to 160 %, step 10 %; the whole panel and its content scale from the top-left corner, fonts included (one transform, not relayout) | `HUDScale.swift:10-11`, `:38-49` |
| Resize | Top edge stays put, horizontal centre stays put | `HUDController.swift:239-254` |
| Window | Borderless, transparent, no shadow, floating above normal windows, on every desktop, never activates the app; it takes keyboard input only when the user summoned it | `HUDController.swift:75-85` |
| Default place | Top centre of the screen under the pointer, top edge 24 pt below the work area top | `HUDPlacement.swift:31-34` |
| Drag | Dragging anywhere on the background moves it; the top-left corner is stored and used on every later open (kept on screen) | `HUDController.swift:84`, `HUDPlacement.swift:24-29` |
| Content inset | 14 pt on all sides; rows centred horizontally, stacked top-down with 8 pt between bar, status row and task rows | `HUDView.swift:17-27` |
| Click-through guard | The whole content area carries a 1 % black fill so clicks between capsules reach the panel | `HUDView.swift:22-25` |

## 2. Bar capsule

| Property | Value | Source |
|---|---|---|
| Size | 560 × 56 pt capsule (radius 28) | `HUDView.swift:40-42` |
| Insets | Leading 22 pt, trailing 8 pt; children 12 pt apart | `HUDView.swift:33-39` |
| Surface | Dark glass: tint white 0.16 at opacity 0.78, dark colour scheme in both system appearances. Over an empty backdrop it composites to **#272727** (measured) | `Glass.swift:18-21` |
| Input type | 17 pt medium; text white; placeholder measured **#686868** on #272727 | `HUDView.swift:65-67` |
| Caption (above input) | 11 pt semibold, secondary; measured **#747474**; no gap to the input line | `HUDView.swift:63-64` |
| Mic button | 38 pt circle, fill white 0.14 (measured **#454545**), glyph `waveform` 15 pt semibold, white | `HUDView.swift:100-106` |
| Stop button | 38 pt white circle with a 12 × 12 pt rounded square (radius 3) in black 0.85 | `HUDView.swift:112-120` |

Copy by mode (`HUDView.swift:75-89`):

| Mode | Caption | Placeholder |
|---|---|---|
| New (no thread) | none | `Tell OpenSkydive what to do` (same on Windows: it names the product, not the computer) |
| New after ⌘N | `New task` (`New task · replaces the running one` while running) | as above |
| Steer (a run is going) | `Steering the running task` | `Add a correction, or press Esc to stop` |
| Continue (a run ended) | `Continuing the last task · ⌘N for a new one` → `Ctrl+N` | `Follow up on the last task` |

### Listening

| Property | Value | Source |
|---|---|---|
| Line | `I'm all ears…` 17 pt semibold, then the take in progress 16 pt medium centred (head truncation), or the language/status 15 pt medium secondary right-aligned (tail truncation); 12 pt apart | `HUDView.swift:47-61` |
| Level meter | 6 bars, 3.5 pt wide, 3 pt apart, height 4–26 pt about the vertical centre, white 0.62; profile 0.55, 0.85, 1.0, 0.92, 0.72, 0.5 | `LevelMeter.swift:13-19` |
| Bar height formula | `breath = 0.14 + 0.14·(0.5+0.5·sin(2.2t + 0.8i))`, `ripple = 0.5+0.5·sin(6t + 1.1i)`, `loud = max(0,(sample−0.12)/0.88)`, `v = min(1, breath + loud·profile[i]·(0.7+0.3·ripple))`, `h = 4 + 22·v`; level changes ease out over 0.12 s | `LevelMeter.swift:37-44`, `:31` |
| Glow | VoiceGlowKit `.standard` glow along the bottom edge, dark palette, clipped to the capsule; level = `min(1, level·15.5/12)` (0 below 0.121) | `HUDEffects.swift:8-36` |
| Control | Stop button | `HUDView.swift:95-96` |

## 3. Status row (idle)

Pill style, shared by every capsule under the bar (`Pill.swift:5-37`): height 40 pt, end inset 16 pt, symbol–text
spacing 8 pt, row gap 8 pt, max width 560 pt, type 16 pt semibold, same dark glass, white text.

| Item | Content | Source |
|---|---|---|
| MCP capsule | `point.3.connected.trianglepath.dotted` + `MCP · <model> · <quota>`; never truncates (layout priority 1) | `HUDView.swift:133` |
| Agent capsule | agent symbol (`cpu` local, `waveform` streaming, `cloud` hosted) + `Agent · <title>` (version stripped, middle-truncated to 26 chars) + down chevron one size smaller, turning 180° on a 0.3 s spring | `HUDView.swift:155-175`, `AgentMenu.swift:15-19`, `ModelStatus.swift:48-52` |
| Gear disc | 40 pt glass disc, `gearshape`, right-aligned; opens Settings | `HUDView.swift:147-153` |
| No health yet | one capsule: `cpu` (or `bolt.slash` when the service is down) + the supervisor status | `HUDView.swift:135-137`, `:185-206` |

### Agent card (GlassDropdown)

| Property | Value | Source |
|---|---|---|
| Geometry | Grows out of the Agent capsule: width/height interpolate from the capsule to the rows' natural size; corner from 20 pt (half height) to 18 pt; drops by capsule height + 8 pt | `GlassDropdown.swift:39`, `:64-83` |
| Motion | open: spring 0.42 s, bounce 0.22; close: spring 0.3 s, bounce 0; rows fade `max(0, 1.7e − 0.7)`; a liquid neck joins capsule and card while they part | `GlassDropdown.swift:89-99`, `:73` |
| Rows | padding 6 pt, min width 250 pt; section header 12 pt semibold secondary (10 pt sides, 6 top, 3 bottom); row 13 pt medium, check column 13 pt (`checkmark` 11 pt bold), 7 pt spacing, 8 × 5 pt padding, hover fill white 0.16 radius 9; separator white 0.14, 1 pt, 10 pt sides, 5 pt vertical | `AgentMenu.swift:43-97` |
| Copy | `Decider mode`, `Auto (MCP agent if attached)`, `MCP agent only`, `Built-in planner`, `Attached MCP agents`, `Built-in planner model` | `AgentMenu.swift:22-35` |
| Close | Esc, or a click anywhere outside | `GlassDropdown.swift:101-115` |

## 4. Output card (any run)

| Property | Value | Source |
|---|---|---|
| Closed | Pill capsule (radius 20) at full 560 pt: phase symbol + activity, tail-truncated | `OutputCard.swift:63-94` |
| Phase symbols | running `sparkle`, queued `tray.and.arrow.down`, failed `exclamationmark.triangle`, finished `checkmark.circle` | `HUDView.swift:185-195` |
| Running | text shimmer: text white 0.45, a white band `max(40 pt, 35 % of width)` sweeps left to right every 1.8 s, masked to the glyphs; trailing chevron (secondary) toggles the transcript | `TextShimmer.swift:5-31`, `OutputCard.swift:83-85` |
| Ended (finished, failed, queued) | a 40 pt close disc (`xmark`) splits off the trailing end, 8 pt gap; the card ends 48 pt earlier | `OutputCard.swift:21-23`, `:44-50` |
| Split / join | split: spring 0.5 s, bounce 0.28; join: spring 0.32 s, bounce 0, delay 0.02 s; the output goes 0.3 s after the press, then the bar is idle (ease out 0.18 s); the cross scales 0.5→1 and fades in over `apart` 0.3…0.8, fades out in 0.12 s on press | `OutputCard.swift:26-28`, `:113-144` |
| Expanded | header reads `Output`; transcript lines 12 pt regular, 4 pt apart, selectable, scroll to the newest; bottom inset 16 pt; max height 230 pt; open/close ease out 0.18 s, panel grows 300 pt downward | `OutputCard.swift:69-110`, `HUDController.swift:65` |
| Transcript colour | measured **#E9E9E9** on #272727 | capture `bar-output` |

## 5. Task rows (other agents)

One Pill capsule per agent, at most 4, then `+N more running` (secondary, centred) (`TaskList.swift:8-28`).
Row: `sparkle` (active) or `checkmark.circle` (secondary), agent name (no truncation), current line (tail-truncated,
shimmer while active), elapsed `12s` / `1m 5s` in monospaced digits or `Done` (secondary). Idle after 6 s, removed
after 20 s; refreshed once a second (`TaskList.swift:31-58`, `TaskBoard.swift:22-23`).

## 6. Open and close motion

| Trigger | Motion | Source |
|---|---|---|
| Hotkey, menu, link | appears and disappears at once, no animation | `PanelFlight.swift:1-5`, `HUDController.swift:149-169` |
| Dock tile (Windows: the taskbar button) | the companion glyph (44 pt) flies out of the tile: 0.55 s, ease-out cubic on position, scale 0.11→1, morph from glyph to bar (`smoothstep` 0.35–0.85 for the bar, glyph fades over 0.2–0.6), opacity `min(1, 6t)`; closing reverses in 0.45 s ease-in quadratic, morph `1 − min(1, 1.6t)`, opacity `min(1, 7(1−t))`; reduced motion: 0.15 s fade | `PanelFlight.swift:17-113`, `:142-143` |

## 7. Cursor companion

| Property | Value | Source |
|---|---|---|
| Window | 210 × 64 pt, click-through, above the command bar level, every desktop; pointer tip at (9, 9) from its top-left | `CursorCompanion.swift:77-94` |
| Pointer | custom path `AgentPointerShape` (`AgentCursorGlyph.swift:7-22`), 22 × 23 pt at offset (6, 6); light mode white fill, edge black 0.22, shadow black 0.32 r 2.5 y 1.5; dark mode fill white 0.09, edge white 0.62, shadow black 0.45; edge 0.75 pt | `AgentCursorGlyph.swift:27-53` |
| Name tag | 11 pt semibold white, 8 × 3.5 pt padding, accent capsule, stroke white 0.28 at 0.6 pt, shadow black 0.28 r 3 y 1.5, max width 168 pt, at (24, 24) | `AgentCursorGlyph.swift:55-67` |
| Accents | `CursorTint`: family theme colours Claude (0.88, 0.42, 0.28), DeepSeek (0.30, 0.42, 0.98), GPT/Codex/OpenAI (0.56, 0.32, 0.86), WorkBuddy (0.13, 0.64, 0.36), Grok a 5-stop rainbow gradient (fill top-leading to bottom-trailing); a new cursor takes its theme colour unless another active cursor shows it, else the first free of teal (0.06, 0.60, 0.62), pink (0.86, 0.30, 0.56), amber (0.86, 0.58, 0.10), sky (0.07, 0.58, 0.84), bronze (0.62, 0.45, 0.30), slate (0.42, 0.48, 0.58), then the theme colours; an agent with no family hashes into the fallbacks (`h = h·31 + scalar`). The pointer fill takes the tint too | `CursorTint.swift:24-67` |
| Preview | `--show companion`: six cursors (Claude Code, DeepSeek, Codex, WorkBuddy, Grok Bot, Claude Code · plan 2) in a 3 × 2 grid, 200 pt apart across and 90 pt down, from the visible frame's centre − 260 and 200 pt below its top | `CursorCompanion.swift:24-34` |
| Motion | moves 0.28 s ease-in-out to each step point; a new cursor without a point appears 36 pt right/below the pointer (+24/+28 pt per slot); hides 3.5 s after the last step, 1.8 s after its run ends | `CursorCompanion.swift:10`, `:97-123`, `HUDController.swift:136-138` |
| Agent names | `HUDLabels.swift:6-26` (Claude Code, Codex, Grok, Antigravity, …) | |

## 8. Keys (Windows equivalents)

⌃Space → Ctrl+Space; ⌘N → Ctrl+N; ⌘- / ⌘= / ⌘0 → Ctrl+- / Ctrl+= / Ctrl+0; Esc stops listening, then the run, then
closes the bar; ⌃⌥Esc → Ctrl+Alt+Esc. Clicking elsewhere closes an idle, empty bar (`HUDController.swift:96-102`, `:222-225`).

## 9. Reference states

Captured with `--show hud|typing|listening|running|steer|stopped|finished|output|failed|tasks|companion`,
`--agent-menu-open`, and `-hudScale 0.7|1.6`; the list and checksums are in
[reference-manifest.md](reference-manifest.md).
