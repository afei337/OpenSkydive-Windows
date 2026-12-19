# Settings window, sidebar and pane header: Windows parity spec

Read from the Swift source (`File.swift:line` under `app/Sources/OpenSkydive/`); shared rules (units, fonts,
icons, glass, springs, copy swap, tolerances) are in [../windows-app-parity.md](../windows-app-parity.md). Values marked
"system default" are not set in the source; SwiftUI text styles (`.headline`, `.caption`) are measured on the
reference captures. Strings in quotes are verbatim English copy.

## On Windows

The window is the same size (780 × 648 DIP including a 28 DIP caption area drawn as part of the content, `ExtendsContentIntoTitleBar`), not resizable, with Mica Alt (or a blurred backdrop brush) in place of `NSGlassEffectView`; the sidebar, rows, drawn pane icons and header cards are drawn to the numbers below, not with stock `NavigationView` chrome. System controls (Toggle, Picker, Slider, TextField) take their macOS sizes from the reference captures; WinUI defaults that differ are restyled.


## 0. Source conflicts and open items

| # | Item | Evidence | Note |
|---|---|---|---|
| C1 | Settings window size is set twice, to different values | `AppDelegate.swift:141` creates the window at 640 x 600; `SettingsView.swift:29` sets `.frame(width: 780, height: 620)` on the content | No `sizingOptions` is set on the `NSHostingView` (`AppDelegate.swift:169`, none found by grep). The rendered window size is therefore not decided by the source alone. Resolved by capture: the window is **780 × 648 pt** (620 pt content plus a 28 pt transparent titlebar). |
| C2 | Settings window is not user-resizable | `AppDelegate.swift:164` styleMask is `.titled, .closable, .miniaturizable, .fullSizeContentView` (no `.resizable`) | Derived from the style mask. |
| C3 | Header comments say Voice and Shortcuts are under General | `VoiceSettings.swift:1` ("Settings > General > Voice"); `ShortcutSettings.swift:1` ("Settings > General > Shortcuts") | Code places both as their own panes: `SettingsView.swift:36-37`. The code wins. |
| C4 | Pane title and section title differ in case | `SettingsPane.swift:32` "Connected Agents" (pane title); `SettingsPages.swift:27` "Connected agents" (section header) | Both are verbatim. |
| C5 | What's New copy is not in Swift | `WhatsNewFeed.swift:5`: copy lives in `app/WhatsNew/whats-new.json` | Item headings, leads, bodies and screenshots are data, not checked here. |

---

## 1. Settings window

### 1.1 Window and chrome

| Property | Value | Source |
|---|---|---|
| Window title (`NSWindow.title`) | "OpenSkydive Settings" (hidden on screen, see next row) | `AppDelegate.swift:138-141` |
| Title visibility | hidden (`window.titleVisibility = .hidden`) | `SettingsGlass.swift:16` |
| Title bar | `titlebarAppearsTransparent = true` | `AppDelegate.swift:167` |
| Style mask | `.titled, .closable, .miniaturizable, .fullSizeContentView` | `AppDelegate.swift:164` |
| Resizable | no (not in style mask) | `AppDelegate.swift:164` |
| Window size (captured) | 780 × 648 pt; 640 × 600 is only the initial content rect, the SwiftUI frame wins | `AppDelegate.swift:141` |
| SwiftUI content frame | width 780, height 620 pt (see C1) | `SettingsView.swift:29` |
| Placement | `window.center()` on creation | `AppDelegate.swift:170` |
| Released on close | no (`isReleasedWhenClosed = false`) | `AppDelegate.swift:168` |
| Content view | `NSHostingView(rootView: SettingsView(...))` | `AppDelegate.swift:169`, `AppDelegate.swift:140` |
| Created once | yes, reused; reopening only shows it | `AppDelegate.swift:139-143` |
| Activation | user opens activate the app and `makeKeyAndOrderFront`; scripted opens only `orderFrontRegardless` | `AppDelegate.swift:175-182` |
| Glass background | `WindowGlass()`: content moved into `NSGlassEffectView`, style `.regular`, corner radius 0, autoresizing width and height; window `isOpaque = false`, `backgroundColor = .clear`. macOS 26 and later only; earlier versions do nothing. | `SettingsView.swift:28`, `SettingsGlass.swift:7-35`; glass call at `SettingsGlass.swift:25-33` |
| Glass tint | none set (`.regular` style, no tint) | `SettingsGlass.swift:26` |

### 1.2 Split view and sidebar

| Property | Value | Source |
|---|---|---|
| Container | `NavigationSplitView` (system default look) | `SettingsView.swift:13` |
| Sidebar column width | min 230, ideal 230, max 230 (fixed); `frame(minWidth: 230)` | `SettingsView.swift:15-16` |
| Sidebar toggle | removed: `.toolbar(removing: .sidebarToggle)` | `SettingsView.swift:17` |
| Detail column | `page` with `.id(pane)`, `.frame(maxWidth: .infinity, maxHeight: .infinity)` | `SettingsView.swift:19-21` |
| Derived detail width | 780 - 230 = 550 pt, only if C1 resolves to 780 | derived from `SettingsView.swift:16,29` |
| Sidebar list style | `.listStyle(.sidebar)` (system default sidebar look) | `SettingsSidebar.swift:30` |
| Sidebar selection | `List(selection:)` bound to `pane`; a nil selection is ignored | `SettingsSidebar.swift:12` |
| Initial pane | `--settings-tab <pane rawValue>`; unknown or missing: `.general` | `SettingsPane.swift:12-16` |
| Initial search | `--settings-search <text>` | `SettingsPane.swift:19-23` |

### 1.3 Search field

| Property | Value | Source |
|---|---|---|
| Control | `.searchable(text: $query, placement: .sidebar, prompt: "Search")` (system default search field, rendered in the sidebar) | `SettingsView.swift:23` |
| Query state | `@State query`, initial `SettingsPane.initialQuery` | `SettingsView.swift:10` |
| Match rule | trimmed, lowercased; empty matches all; otherwise matches the pane title or any keyword containing the query | `SettingsPane.swift:68-71` |
| Auto-open on type | on change (also on first appear, `initial: true`): if the current pane does not match, select the first pane that matches | `SettingsView.swift:24-27` |
| App row | hidden while a query is typed | `SettingsSidebar.swift:13` |
| Pane groups | filtered by match; empty groups removed | `SettingsSidebar.swift:33-35` |
| No-match text | `"No results for “\(query)”"`, `foregroundStyle(.secondary)`, system default text size | `SettingsSidebar.swift:26-28` |

---

## 2. Sidebar rows

### 2.1 App row (top of sidebar, only with empty search)

| Property | Value | Source |
|---|---|---|
| Wrapper | `Section { Button { selection = .service } label: { appRow }.buttonStyle(.plain) }`: selecting it opens Service | `SettingsSidebar.swift:14-15` |
| Icon | `Image(nsImage: Self.appIcon)`, 36 x 36 pt | `SettingsSidebar.swift:40` |
| App icon source | `NSApp.applicationIconImage`; if `Bundle.main.bundleIdentifier == nil`, `BrandMark.appIcon(size: 128)` | `SettingsSidebar.swift:50` |
| Row layout | `HStack(spacing: 10)` | `SettingsSidebar.swift:39` |
| Text stack | `VStack(alignment: .leading, spacing: 1)` | `SettingsSidebar.swift:41` |
| Name | `"OpenSkydive"`, 13 pt, weight semibold | `SettingsSidebar.swift:42` |
| Status line | 11 pt regular, `.secondary`, `lineLimit(1)` | `SettingsSidebar.swift:43` |
| Row padding | vertical 3 pt | `SettingsSidebar.swift:46` |

Status line copy (`serviceLine`, `SettingsSidebar.swift:52-60`):

| Service mode | Copy (verbatim) | Source |
|---|---|---|
| probing | "Looking for the service…" | `SettingsSidebar.swift:55` |
| starting | "Service starting…" | `SettingsSidebar.swift:56` |
| external or owned | "Service running" + " · v\(version)" when the health reports a version | `SettingsSidebar.swift:53,57` |
| down | "Service stopped" | `SettingsSidebar.swift:58` |

### 2.2 Pane rows (groups)

Groups (`SettingsPane.groups`, a gap between groups as in System Settings):

| Group | Panes in order | Source |
|---|---|---|
| 1 | Account | `SettingsPane.swift:9` |
| 2 | General, Shortcuts, Voice | `SettingsPane.swift:9` |
| 3 | Model, Connected Agents, Service | `SettingsPane.swift:9` |
| 4 | Permissions | `SettingsPane.swift:9` |

| Property | Value | Source |
|---|---|---|
| Row label | `Label { Text(pane.title) } icon: { SettingsIcon(pane: pane, size: 22) }` | `SettingsSidebar.swift:20` |
| Label style | `SidebarRowLabel`: `HStack(spacing: 8)`, icon then title, `.padding(.vertical, 1)` | `SettingsSidebar.swift:64-67`, `SettingsSidebar.swift:21` |
| Icon size | 22 x 22 pt | `SettingsSidebar.swift:20` |
| Title font | system default (sidebar row text) | `SettingsSidebar.swift:20` |
| Selection tag | `.tag(pane)` | `SettingsSidebar.swift:22` |

Pane titles (verbatim, `SettingsPane.swift:25-36`):

| Pane | Title | Source |
|---|---|---|
| account | "Account" | `SettingsPane.swift:27` |
| general | "General" | `SettingsPane.swift:28` |
| shortcuts | "Shortcuts" | `SettingsPane.swift:29` |
| voice | "Voice" | `SettingsPane.swift:30` |
| model | "Model" | `SettingsPane.swift:31` |
| agents | "Connected Agents" | `SettingsPane.swift:32` |
| service | "Service" | `SettingsPane.swift:33` |
| permissions | "Permissions" | `SettingsPane.swift:34` |

---

## 3. Drawn pane icons (SettingsIcon)

Shared construction (`SettingsIcons.swift`):

| Property | Value | Source |
|---|---|---|
| Canvas | 22 x 22 pt in the sidebar, 60 x 60 pt in the page header | `SettingsIcons.swift:7`, `SettingsSidebar.swift:20,90` |
| Tile | rounded rectangle, full size, corner radius = width x 0.235 (22 pt: 5.17; 60 pt: 14.1), `.continuous` | `SettingsIcons.swift:12` |
| Tile fill | linear gradient, top colour at y=0 to bottom colour at y=height (vertical) | `SettingsIcons.swift:13-14` |
| Rim | white, opacity 0.28, stroke width max(0.5, width / 64) (22 pt: 0.5; 60 pt: 0.94), tile offset dy 0.5 pt | `SettingsIcons.swift:16` |
| Drop shadow | black, opacity 0.18, radius size / 40 (22 pt: 0.55; 60 pt: 1.5), y size / 60 (22 pt: 0.37; 60 pt: 1.0) | `SettingsIcons.swift:25` |
| Glyph space | unit square 0...1 (y down), scaled by the tile size; glyph point p maps to p x size | `SettingsIcons.swift:2,17-22` |
| Glyph colour | white, fully opaque | `SettingsIcons.swift:31` |
| Holes | drawn with blend mode `destinationOut` (tile shows through) | `SettingsIcons.swift:32` |
| Accessibility | hidden | `SettingsIcons.swift:26` |

Tile colours (top to bottom gradient, `SettingsPane.swift:73-85`):

| Pane | Top | Bottom | Source |
|---|---|---|---|
| Account | #7FB2FF | #3D5BD9 | `SettingsPane.swift:76` |
| General | #A3A3AA | #6B6B73 | `SettingsPane.swift:77` |
| Shortcuts | #8187F5 | #4D54D9 | `SettingsPane.swift:78` |
| Voice | #FF7070 | #E3304A | `SettingsPane.swift:79` |
| Model | #C98BFF | #8A44E6 | `SettingsPane.swift:80` |
| Connected Agents | #3DD9A6 | #0F9E7A | `SettingsPane.swift:81` |
| Service | #5AAEFF | #1D6CE6 | `SettingsPane.swift:82` |
| Permissions | #FFB547 | #F07316 | `SettingsPane.swift:83` |

Glyphs (unit square coordinates, all white unless marked "cut"):

| Pane | Shapes | Values | Source |
|---|---|---|---|
| Account | filled head circle; filled body | circle centre (0.50, 0.38) radius 0.14. Body: start (0.24, 0.78), curve to (0.76, 0.78), control 1 (0.26, 0.52), control 2 (0.74, 0.52), closed | `SettingsIcons.swift:38-43` |
| General | gear, filled; cut centre hole | 8 teeth, outer radius 0.34, root radius 0.265, flat tops (teeth at +/-0.3 step on root, +/-0.17 step on outer). Cut: circle (0.50, 0.50) radius 0.115 | `SettingsIcons.swift:45-46,84-98` |
| Shortcuts | rounded square stroke; chevron stroke | Rounded rect (0.20, 0.20, 0.60 x 0.60), corner 0.13 continuous, stroke 0.065 round caps and joins. Chevron polyline (0.37, 0.55) to (0.50, 0.41) to (0.63, 0.55), stroke 0.07 round | `SettingsIcons.swift:48-50` |
| Voice | five rounded bars | x centres 0.24, 0.37, 0.50, 0.63, 0.76; bar width 0.08, corner 0.04, centred at y 0.5; heights 0.20, 0.42, 0.58, 0.42, 0.20 | `SettingsIcons.swift:52-54` |
| Model | two sparkles, filled | Sparkle A centre (0.45, 0.55) radius 0.29. Sparkle B centre (0.72, 0.27) radius 0.11. Four-point star with concave quad-curve sides; side control offset = (tip sum - 2 centre) x (0.12 radius / radius) | `SettingsIcons.swift:57-58,101-113` |
| Connected Agents | triangle stroke; three filled nodes; three cut dots | Points a (0.50, 0.29), b (0.29, 0.69), c (0.71, 0.69). Polyline a-b-c-a, stroke 0.055 round. Filled circles radius 0.115 at each point. Cut circles radius 0.045 at each point | `SettingsIcons.swift:59-63` |
| Service | two stacked rounded bars; cut dot and slot on each | Bars at y 0.21 and y 0.53: rect x 0.19, width 0.62, height 0.26, corner 0.07 continuous. Cut dot (0.68, y + 0.13) radius 0.04. Cut slot rect x 0.28, y + 0.11, 0.22 x 0.04, corner 0.02 | `SettingsIcons.swift:64-69` |
| Permissions | shield, filled; cut check stroke | Shield path: (0.50, 0.17) to (0.79, 0.29) to (0.50, 0.85) to (0.21, 0.29) back to (0.50, 0.17), with cubic controls as in source. Cut check polyline (0.38, 0.50), (0.47, 0.59), (0.63, 0.41), stroke 0.07 round | `SettingsIcons.swift:70-76,115-122` |

Helper geometry: circle `SettingsIcons.swift:79-81`; gear `84-98`; sparkle `101-113`; shield `115-122`.

---

## 4. Pane header card (SettingsPageHeader)

Every pane renders this as the first row of its grouped form (`SettingsSidebar.swift:77`).

| Element | Value | Source |
|---|---|---|
| Container | `VStack(spacing: 8)`, centred, `.frame(maxWidth: .infinity)` | `SettingsSidebar.swift:89,96` |
| Padding | vertical 12, horizontal 8 | `SettingsSidebar.swift:97-98` |
| Icon | `SettingsIcon`, 60 x 60 pt | `SettingsSidebar.swift:90` |
| Title | `pane.title`, 22 pt bold | `SettingsSidebar.swift:91` |
| Summary | 13 pt regular, `.secondary`, centred, `fixedSize(horizontal: false, vertical: true)` | `SettingsSidebar.swift:92-94` |

Summaries (verbatim, `SettingsPane.swift:39-50`):

| Pane | Summary | Source |
|---|---|---|
| Account | "Optional: hosted models, plans, sending logs to support and a long-term memory across Macs." | `SettingsPane.swift:41` |
| General | "How OpenSkydive appears on your Mac and how it behaves while it controls apps." | `SettingsPane.swift:42` |
| Shortcuts | "The keys that open the command bar, start voice input and stop a running task." | `SettingsPane.swift:43` |
| Voice | "The speech engine, its language, your vocabulary and how what you say is cleaned up." | `SettingsPane.swift:44` |
| Model | "The models that see the screen and plan each step, how the agent decides, and what it remembers." | `SettingsPane.swift:45` |
| Connected Agents | "Agents that have called this Mac's OpenSkydive service over MCP, and how often." | `SettingsPane.swift:46` |
| Service | "The local service that does the work: its status, endpoint, version and log." | `SettingsPane.swift:47` |
| Permissions | "The macOS approvals OpenSkydive needs to see and control apps for you." | `SettingsPane.swift:48` |

Page frame (`SettingsPage`, `SettingsSidebar.swift:71-83`):

| Property | Value | Source |
|---|---|---|
| Container | `Form` with `.formStyle(.grouped)` (system default grouped form) | `SettingsSidebar.swift:76,80` |
| Background | `.scrollContentBackground(.hidden)`: the window glass shows through | `SettingsSidebar.swift:81` |
| Row order | header section first, then the pane's sections | `SettingsSidebar.swift:77-78` |

Sidebar search keywords (`SettingsPane.keywords`, `SettingsPane.swift:53-66`, used only by search):

| Pane | Keywords (verbatim) | Source |
|---|---|---|
| Account | sign in, login, plan, price, buy, subscription, logs, support, memory, hosted, token, 登录, 套餐, 日志, 记忆 | `SettingsPane.swift:55` |
| General | language, interface, dock, menu bar, focus, mouse, speed, pointer, app switcher | `SettingsPane.swift:56` |
| Shortcuts | hotkey, keyboard, key, control, fn, stop, command bar, esc | `SettingsPane.swift:57` |
| Voice | speech, microphone, listen, dictation, language, apple, doubao, volcengine, vocabulary, rewrite, token | `SettingsPane.swift:58-59` |
| Model | provider, vision, planner, decider, claude, api key, base url, speed, instructions, memory, coordinates, stream | `SettingsPane.swift:60-61` |
| Connected Agents | mcp, client, calls, reload, connected | `SettingsPane.swift:62` |
| Service | status, endpoint, port, version, log, restart, health | `SettingsPane.swift:63` |
| Permissions | privacy, screen recording, accessibility, microphone, approval, grant | `SettingsPane.swift:64` |

---


Panes: [settings-panes.md](settings-panes.md). GlassDropdown and What's New: [whats-new.md](whats-new.md).
