# Windows parity gaps

Round 1 comparison of the Windows app against the macOS references ([reference-manifest.md](reference-manifest.md)),
2026-12-16. Windows build from `main` at 8cd5477 (shell) on a 2560 × 1440 display at 100 %, captured per window;
macOS captures halved to the same logical size. Each gap names the spec section it breaks. Status per screen is in
[../windows-app-parity.md](../windows-app-parity.md).

## A. Every window (WIN·外壳)

| # | Gap | macOS | Windows now | Spec |
|---|---|---|---|---|
| A1 | Visible window size is short | Settings 780 × 648, onboarding 1000 × 688, What's New 680 × 788 (each with its 28 pt titlebar) | 766 × 641, 986 × 653, 666 × 753: the size is set on the window rectangle, which includes the invisible 7 px resize borders, and the caption height is not added | settings.md §1.1, onboarding.md §1, whats-new.md §8.1 |
| A2 | Maximize button | no zoom (window not resizable) | minimize, maximize and close shown | settings.md §1.1 |
| A3 | Onboarding shows a white strip along the bottom | stage fills the window | about 25 px white band under the content | onboarding.md §1 |

## B. Settings (WIN·外壳)

| # | Gap | macOS | Windows now | Spec |
|---|---|---|---|---|
| B1 | Surface colours | sidebar #333332, page #141414, header card and row groups #181818, neutral grey | sidebar #1A1B1F, page #14161A, cards #22242A, blue-tinted and lighter cards | settings.md §1, colour tolerance ΔE 3 |
| B2 | Search field | filled rounded field with a magnifier glyph, placeholder "Search", no focus on open | white-bordered box with a blue focus ring, focused on open, no glyph | settings.md §1.3 |
| B3 | Controls are WinUI defaults | grey switch, popup buttons as value text plus an up-down chevron, values as right-aligned plain text, shortcut fields as grey keycap capsules ("⌃Space"), ticked slider | blue accent toggles and sliders, bordered TextBox and ComboBox controls, white-bordered shortcut boxes | settings-panes.md §5 |
| B4 | Row geometry | grouped rows about 37 pt tall with inset dividers, 13 pt type, hint text 10 pt under the group | rows about 46 pt, no dividers, hint text inside rows | settings-panes.md §5 |
| B5 | Copy rewritten | "Shortcuts", "Open or close the command bar", "Stop the current task", "Voice input key", "Restore default shortcuts", General card "How OpenSkydive appears on your Mac and how it behaves while it controls apps." | "Global shortcuts", "Open or close command bar", "Stop running task", "Voice key", "Restore defaults", "How OpenSkydive starts, its language and how it behaves…" | hub §1 copy rule |
| B6 | Pane name | "Permissions" | "Requirements" | hub §1 copy rule; content may differ on Windows, the name may not without the founder |
| B7 | Rows missing | Model: "Active provider", "Stream responses", "Add provider" / "Remove"; General: "Mouse speed" with its note | absent | settings-panes.md §5.2, §5.5 |
| B8 | Truncated label | "Keep the command bar open and focused while it controls apps" fits | cut to "…focused wh" | settings-panes.md §5.2 |

## C. Onboarding (WIN·外壳)

| # | Gap | macOS | Windows now | Spec |
|---|---|---|---|---|
| C1 | ASCII backdrop missing | animated 0/1 glyph field in flame-to-cream glow along the bottom, glow centre moves per page | flat dark-red gradient | app-shell.md §5 |
| C2 | Pager dashes | filled capsules: current 28 × 4 white 0.95, others 18 × 4 white 0.28, 8 pt apart, 18 pt from the top | the current dash is drawn as an outlined capsule, placed at the very top | onboarding.md §6 |
| C3 | Header | 64 pt badge, 44 pt bold title with the white → cream → peach gradient, tracking −1.4, at top 60 pt | smaller title, placed about 20 pt higher | onboarding.md §2.2 |
| C4 | Feature rows | 380 pt column, 26 pt glyphs, active row white 0.09 radius 18 with the ember progress bar | wider rows, no progress bar, different glyphs | onboarding.md §2.3 |
| C5 | Page 1 demo missing | live 480 × 340 demo: command bar typing, Groceries and Notes windows, agent cursor, your pointer | a static card with "Ask OpenSkydive…" and a sentence | onboarding.md §2.4 |
| C6 | Page 2 layout | demo left (440 pt), title "Give OpenSkydive a hand", approval card with 38 pt icon tiles, "Granted" in green or the peach "Grant access" capsule, wide Continue, "Set up later" as a text link | "Ready on Windows" page with check rows, grey "Re-check" and "Set up later" boxes and a narrow Continue | onboarding-pages.md §3; content is a founder decision (hub §3) |
| C7 | Page 3 layout | key chips on the left of each feature row, live demo (Screenshots window, command bar, big keycaps) | one card listing the rows with orange chips on the right, no demo | onboarding-pages.md §4 |

## D. What's New (WIN·外壳)

| # | Gap | macOS | Windows now | Spec |
|---|---|---|---|---|
| D1 | Date heading | "December 16, 2026 • v0.1.0" (long date in the interface language) | "2026-12-16 • v0.1.0" | whats-new.md §8.2 |
| D2 | Screenshots missing | each card shows its screenshot under the text (max height 360 pt, radius 8) | no images | whats-new.md §8.5 |
| D3 | Card colour | #181818-family neutral grey | lighter blue-grey | whats-new.md §8.3 |

## E. Command bar and companion (WIN·外壳 wiring, WIN·命令栏 look)

| # | Gap | Evidence |
|---|---|---|
| E1 | `OpenSkydive.exe --show hud` (and every bar state) opens no window in the shell build at 46c67bf: the process runs in session 1 and lists no window. The bar cannot be compared until the shell hosts `CommandBarHost` | ROG capture 2026-12-16; WIN·命令栏 reports its own harness works |

## F. Environment notes (not app gaps)

1. Launched through the desktop bridge the app runs at high integrity, so onboarding reports "Running at high integrity". Acceptance runs use an interactive scheduled task at normal integrity.
2. A fresh checkout needs `npm ci` before the app can start the bundled service; without it the service log shows `ERR_MODULE_NOT_FOUND @modelcontextprotocol/sdk`.

## Round 2 (2026-12-16, main e85e475 to 9e78589)

| # | Finding | Owner | Status |
|---|---|---|---|
| R1 | Withdrawn: the black client areas came from the test PC's display being asleep (a sleeping display composes WinUI 3 windows as solid black in dark mode while the UI Automation tree is complete; the taskbar clock in the full-screen capture was frozen). After waking the display the same window rendered fully. Captures now check the clock first | — | withdrawn |
| R2 | At e85e475 `--show hud` placed the bar at the top centre with the right geometry (560 × 56 bar, 40 pt pills, 8 pt gaps); every other preview state showed nothing (E2) | WIN·命令栏 | E2 fix in 322c886 |
| R3 | At e85e475 the glass read far too transparent and unblurred, the mic glyph was a microphone, pills had a light outline, the MCP glyph was wrong (F1-F4) | WIN·命令栏 | fixes in 322c886, not yet verified |
| R4 | Withdrawn: same sleeping-display cause as R1 | — | withdrawn |
| R5 | A2: the maximize glyph is still drawn (disabled); Windows 11 draws it while minimize is enabled | WIN·外壳 | open; custom caption buttons or hide minimize |

## Round 3 (2026-12-16, main 9e78589, display awake)

Fixed since round 1 and verified: visible window sizes (A1), the bottom strip (A3), Settings palette, sidebar,
header card, row heights and copy (B1, B2, B4-B8), the backdrop exists (C1 partly), pager dashes (C2), header and
feature rows with the ember bar (C3, C4), live page 1 and 3 demos (C5, C7 partly), What's New dates, images and
cards (D1-D3), the bar opens at the top centre in every state (E1, E2), bar geometry, glyphs and glass (F1-F4).

| # | Gap | Owner | Spec |
|---|---|---|---|
| W1 | Every window's content sits about 20 DIP higher than on macOS: SwiftUI keeps content below the 28 pt transparent titlebar (its safe area); the Windows windows start content at the top of the caption area (pager, header, What's New icon) | WIN·外壳 | onboarding.md §1, whats-new.md §8.1 |
| W2 | A2 still open: the disabled maximize glyph is drawn | WIN·外壳 | settings.md §1.1 |
| W3 | Settings controls are still WinUI defaults: blue 40 × 20 toggles (macOS: small grey switch in an inactive window), bordered ComboBox and TextBox for values (macOS: right-aligned plain text, popups as value plus an up-down chevron), blue accent slider without ticks (macOS: grey track, 10 % ticks) | WIN·外壳 | settings-panes.md §5 |
| W4 | The sidebar app row and the onboarding primary button show a white keyboard-focus rectangle on open; macOS shows no focus ring | WIN·外壳 | settings.md §2.1, onboarding.md §2.6 |
| W5 | General: the "Command bar size" hint ("Text and size change together…", with Ctrl keys) is missing | WIN·外壳 | settings-panes.md §5.2 |
| W6 | Onboarding backdrop: a uniform dim 0/1 grid over the lower half; macOS has sparse glyphs coloured flame → ember → peach → cream that brighten into a glow band along the bottom, centre moving per page | WIN·外壳 | app-shell.md §5 |
| W7 | Onboarding demos sit on a dark rounded card; on macOS they sit straight on the backdrop (no card) | WIN·外壳 | onboarding.md §2.4 |
| W8 | Feature-row glyphs differ (microphone, window, arrow vs the waveform, window-on-rectangle and cursor-rays shapes) | WIN·外壳 | onboarding.md §2.3 |
| W9 | Page 3 key chips are tall boxes with the label at the top left; macOS chips are 22 pt rounded keys with centred 12 pt labels (`⌃` `Space`); row text is clipped ("comman", "speakin") | WIN·外壳 | onboarding-pages.md §4.2 |
| W10 | Bar previews use other copy ("Calculate 128 × 64…", "Click \"5\"…" with straight quotes); macOS previews use "Open Calculator and add 12 and 44" and "Clicking “+” in Calculator", so the captures differ in text | WIN·命令栏 | command-bar.md §9 |
| W11 | Running output card: an outlined star and a card only as wide as its text with the chevron after it; macOS: the filled `sparkle`, card 560 pt wide, chevron at the trailing end | WIN·命令栏 | command-bar.md §4 |
| W12 | Expanded output: card about 150 DIP tall, plain check glyph, a chevron after "Output", close disc with no glass; macOS: card grows to the panel's extra 300 pt, `checkmark.circle`, no chevron once finished, 40 pt glass close disc | WIN·命令栏 | command-bar.md §4 |
| W13 | Gear disc shows the glyph without its 40 pt glass disc | WIN·命令栏 | command-bar.md §3 |
| W14 | Listening: the meter is 7 short bars; macOS has 6 bars 3.5 pt wide reaching 26 pt; the take text is right-aligned instead of centred | WIN·命令栏 | command-bar.md §2 |
| W15 | `--show tasks` shows no task rows | WIN·命令栏 | command-bar.md §5 |

## Round 4 (2026-12-16, main 31e5ce1, display awake)

Verified fixed: W1, W2, W4, W5, W8 and most of W3, W6, W7, W9 (shell); W10, W11, W14 (bar). What's New and the
bar's empty, typing, listening, steer and running states now match within tolerance apart from the glass note below.

| # | Gap | Owner | Spec |
|---|---|---|---|
| V1 | Model pane opens with the Name field focused, drawn as a white Windows TextBox with a clear button; nothing is focused on macOS and values are plain text | WIN·外壳 | settings-panes.md §5.5 |
| V2 | Settings rows are about 5 DIP taller than on macOS (Model: 36 vs 31 pt row pitch); buttons ("Add provider", "Restore default shortcuts") are about 32 DIP tall vs 18 pt | WIN·外壳 | settings-panes.md §5 |
| V3 | Shortcut fields: dark outlined chips right-aligned; macOS: grey filled capsules about 113 × 18 pt with centred keys; the Shortcuts hint differs ("Tap to talk…" under the card vs "Click a shortcut, then press the new keys (Esc cancels)…" inside it); voice key reads "LeftCtrl" / "L Ctrl" (swap rule: "Left Ctrl") | WIN·外壳 | settings-panes.md §5.3, hub copy rule |
| V4 | Onboarding backdrop glyphs repeat a visible tile ("1 0 1 0" blocks) and are sparse; macOS rows are dense, non-repeating 0/1 noise that thins upward | WIN·外壳 | app-shell.md §5 |
| V5 | Page 1 demo: no traffic-light dots, no "New item" row, no OpenSkydive name tag on the agent pointer, pointers drawn as dots; page 3 demo bar lacks the brand badge and meter | WIN·外壳 | onboarding.md §2.4, onboarding-pages.md §4.3 |
| V6 | Expanded output card is about 336 DIP tall; macOS 286 pt (40 header + transcript max 230 + 16 inset) | WIN·命令栏 | command-bar.md §4 |
| V7 | Glass shows unblurred, legible text from the window behind (output card, close disc, gear disc); the close and gear discs read as transparent instead of #272727 glass | WIN·命令栏 | hub §1 glass rule |
| V8 | `--show tasks` still shows no task rows 4 s after launch (W15) | WIN·命令栏 | command-bar.md §5 |
| V9 | What's New: the date heading and cards sit about 10 DIP lower than on macOS and the card body wraps at a wider measure | WIN·外壳 | whats-new.md §8.2-8.3 |

## Round 5 (2026-12-16, main d00b922 for the shell, af4697c for the bar)

Verified fixed: V2 (Settings row pitch and button height), V3 keycaps and "Left Ctrl", V4 backdrop tiling, most of
V5, V6 (expanded output height), V7 (opaque #272727, no text bleed). The bar's empty, typing, listening, steer,
running and expanded-output states now match the references.

| # | Gap | Owner | Spec |
|---|---|---|---|
| U1 | Model pane still opens with a focused TextBox: now "Custom instructions", white, with the page scrolled down to it; values sit a few DIP above their labels' baseline | WIN·外壳 | settings-panes.md §5.5 |
| U2 | Shortcuts: row pitch about 32 DIP vs 40 pt; keycap capsules darker and smaller than the macOS grey 113 × 18 pt fields; the hint drops the middle sentences ("Tap Left ⌃ on its own, anywhere, to open the bar and start talking; tap again to send. Or hold Left ⌃ while you talk and let go to send.") | WIN·外壳 | settings-panes.md §5.3 |
| U3 | Text measure: onboarding feature rows wrap at about 277 DIP (macOS about 217 pt: "Ask in your own words, by / voice or by typing"); What's New body wraps wider, its lead should be semibold, and the date and cards now sit about 7 DIP above macOS | WIN·外壳 | onboarding.md §2.3, whats-new.md §8.3 |
| U4 | Page 1 agent pointer is a dot; macOS draws the AgentPointerShape with the name tag at (24, 24) | WIN·外壳 | command-bar.md §7 |
| U5 | `--show tasks` regressed: the MCP and Agent capsules are drawn inside one card holding a stale transcript, and no task rows appear. (The placeholder "Tell OpenSkydive what to do" is correct: macOS changed to it in e08319a.) | WIN·命令栏 | command-bar.md §3, §5 |
| U6 | Close disc about 34 DIP (macOS 40 pt); the gear's 40 pt disc is not visible | WIN·命令栏 | command-bar.md §3-4 |

## Round 6 (2026-12-16, main aba16a7 for the shell, b2f9800 for the bar)

Verified fixed: U1 (no focused field; Model opens at the top), U2 (40 pt Shortcuts rows, full hint), U3 (feature
rows wrap like macOS on pages 1 and 3, What's New at the right height with a semibold lead), U4 (arrow pointers with
the name tag). U5: the task rows render (WIN·命令栏 capture at launch); my capture came later than the rows' 20 s
lifetime. Expanded output matches. The macOS placeholder changed to "Tell OpenSkydive what to do" (e08319a), so the
placeholder text in older references is stale; Windows already uses the new text.

| # | Gap | Owner | Spec |
|---|---|---|---|
| T1 | Settings sidebar (search field and rows) sits about 19 DIP lower than macOS, where the search field shares the titlebar band | WIN·外壳 | settings.md §1.2-1.3 |
| T2 | Settings values read dimmer than on macOS (macOS draws them in the primary label colour); "Remove" looks enabled while macOS greys it with one provider | WIN·外壳 | settings-panes.md §5.5 |
| T3 | Page 3 "Stop a running task at once" does not wrap as on macOS; the backdrop glow core is darker than the macOS white-hot core | WIN·外壳 | onboarding-pages.md §4, app-shell.md §5 |
| T4 | U6 not visible at b2f9800: the close disc reads about 32 DIP and the gear disc does not show against a light backdrop | WIN·命令栏 | command-bar.md §3-4 |
| T5 | What's New: cards inset about 10 DIP more on each side than macOS (macOS cards span about 33-645 pt), and the date heading and card detail text are lighter grey than macOS | WIN·外壳 | whats-new.md §8.2-8.3 |

## Round 7 (2026-12-16, main c7fcf37)

Verified fixed by side-by-side: T1 (sidebar in the titlebar band), T2 (value colour, disabled Remove), T3 glow core,
T4 (40 pt discs, bold cross), T5 (What's New card span and greys). Command bar states empty, typing, listening,
steer, running and expanded output match by eye; per-edge 1 DIP measurement was not run. Not yet compared on
Windows: bar sizes 70 % and 160 %, the cursor companion, the Agent card, light mode.

| # | Gap | Owner | Spec |
|---|---|---|---|
| T6 | Model pane: the "Agent" section header sits about 19 DIP higher than macOS (gap after the Provider card) | WIN·外壳 | settings-panes.md §5.5 |
| T7 | Page 3: feature text starts about 22 DIP left of macOS (macOS key-chip lead is a fixed 104 pt column), so "Stop a running task at once" wraps after "at" instead of before it | WIN·外壳 | onboarding-pages.md §4.2 |
| T8 | What's New: the card detail wraps into 3 lines where macOS uses 4 (measure about 25 DIP wider), lifting the screenshot about 8 DIP | WIN·外壳 | whats-new.md §8.3 |

## Round 8 (2026-12-16, main d5abfc5, includes a0e8376)

Verified fixed: T6 (Model "Agent" header), T8 (What's New detail wraps to 4 lines), T7 position (text column starts
where macOS does). The Agent card (`--agent-menu-open`) matches in shape, size and sections by eye.

| # | Gap | Owner | Spec |
|---|---|---|---|
| S1 | `-hudScale 0.7` / `1.6`: the panel is not re-centred and the content is not scaled as one transform (70 %: only part of the bar is drawn, no status row; 160 %: panel shifted about 320 DIP right) | WIN·命令栏 | command-bar.md §1 |
| S2 | `--show companion` opens the command bar; macOS shows only the two agent cursors. The cursor look itself is not yet verified: cursors hide 3.5 s after their step, before my capture lands | WIN·命令栏 | command-bar.md §7 |
| S3 | Page 3 voice row copy reads "…or hold while speaking"; macOS "Tap to talk and tap again to send, or hold it while you speak"; the rows still wrap wider than macOS (about 170 pt measure) | WIN·外壳 | onboarding-pages.md §4.2, hub copy rule |
| S4 | Agent card rows are lighter and smaller than macOS (13 pt medium, white) | WIN·命令栏 | command-bar.md §3 |

macOS note (not a Windows gap): in the macOS reference at 160 % the Agent capsule's card background shows under the
gear disc in the idle bar; at 70 % and 100 % it does not.

## Round 9 (2026-12-16, main 0109154 for the shell, 2eae9a1 for the bar)

Verified: S3 (page 3 copy now verbatim in en, zh-Hans and zh-Hant; remaining wrap-point differences come from Segoe
versus SF glyph widths, within the 3 % text-width rule), S1 (70 % and 160 % scale as one transform, centred), S4
(Agent card rows), and `--show companion` no longer opens the bar. Settings, onboarding and What's New now match by
eye with no open gap.

| # | Gap | Owner | Spec |
|---|---|---|---|
| R9-1 | `--show companion`: no agent cursor is on screen 5 s after launch (full-screen capture, display awake), so the cursor look still cannot be compared | WIN·命令栏 | command-bar.md §7 |
| R9-2 | Idle bar: the gear's 40 pt dark disc is still not visible against a light or blue backdrop (the output close disc is) | WIN·命令栏 | command-bar.md §3 |

## Round 10 (2026-12-17, main 02c57cc)

R9-1 verified: launched by an interactive normal-integrity task and captured 4 s later, both preview cursors show
with no bar (my earlier captures came after the preview timeout because the desktop bridge launch returns late).
R9-2 withdrawn: the gear's dark 40 pt disc is drawn; my sample point fell on the backdrop beside it.

| # | Gap | Owner | Spec |
|---|---|---|---|
| R10-1 | Cursor colours follow the old per-agent table (Claude coral 0.85/0.45/0.32, Codex teal). macOS moved to family theme colours with collision fallbacks in 0e2a78b (Codex/GPT purple, DeepSeek blue, WorkBuddy green, Grok rainbow) and its preview now shows six cursors | WIN·命令栏 | command-bar.md §7 (updated) |

## Round 11 (2026-12-17, main 6ae49f3)

R10-1 verified: the companion preview shows the six cursors in the 3 × 2 grid with the macOS family colours (Claude
coral, DeepSeek blue, Codex purple, WorkBuddy green, Grok rainbow, the second Claude cursor in the teal fallback).

No open gap. Every listed screen matches its macOS reference by eye in side-by-side captures. Not done: per-edge
1 DIP overlay measurement, light-mode captures, motion recordings side by side, and the onboarding page 2 content,
which waits for the founder's decision.
