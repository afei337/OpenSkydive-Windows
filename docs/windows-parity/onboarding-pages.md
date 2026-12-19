# Onboarding pages 2 and 3: Windows parity spec

Read from the Swift source (`File.swift:line` under `app/Sources/OpenSkydive/`); shared rules (units, fonts,
icons, glass, springs, copy swap, tolerances) are in [../windows-app-parity.md](../windows-app-parity.md). Values marked
"system default" are not set in the source. Coordinates are points with a top-left origin.


## 3. Onboarding page 2: permissions (`PermissionsPage`)

Source: OnboardingPermissions.swift:6-56 (page), 59-98 (row), 101-114 (tile); demo: OnboardingPermissionDemo.swift.

### 3.1 Page layout

| Item | Value | Source |
|---|---|---|
| Body row | `HStack(alignment: .center, spacing: 48)`: demo (440 wide) then right column (450 wide) | OnboardingPermissions.swift:12, 49 |
| Page padding | top 64, horizontal 48, bottom 28; frame max width and height `.infinity` | OnboardingPermissions.swift:51-54 |
| Rendered width | 440 + 48 + 450 = 938 pt in a 904 pt content box: the row overflows and stays centred. Captured (`onboarding-2`): demo left edge at x 51 pt, right column from x 519.5 to 968.5 pt. Windows reproduces these rendered positions | OnboardingPermissions.swift:12, 49, 52; capture |
| Right column | `VStack(alignment: .leading, spacing: 0)`, width 450 | OnboardingPermissions.swift:16, 49 |
| Demo | `TimelineView(.animation)` → `PermissionDemo(t: loopTime(period 9))` | OnboardingPermissions.swift:13-14 |

Right column content:

| Element | Value | Source |
|---|---|---|
| Title | `Give OpenSkydive a hand`; font 36 pt bold; tracking −1.2; foreground headline gradient; `lineLimit(2)`; `minimumScaleFactor(0.8)` | OnboardingPermissions.swift:17-18 |
| Body | `Three macOS approvals let it see, click and listen while it works in the background. You can take them back any time in System Settings.`; font 14 pt regular; foreground white 0.62; `fixedSize(vertical)`; padding top 10 | OnboardingPermissions.swift:19-22 |
| Permission card | `VStack(spacing: 0)` of rows, with a `Divider` between rows (overlay white 0.08); card fill RoundedRectangle corner 18, white 0.07; border RoundedRectangle corner 18, stroke white 0.1; padding top 22 | OnboardingPermissions.swift:23-31 |
| Row iteration | `Permission.allCases` in declaration order; granted state `status.granted[p] == true` | OnboardingPermissions.swift:24-26 |
| Not-in-list line | `HStack(spacing: 12)`: `Not in the list?` (12 pt semibold); `Drag this tile into it.` (12 pt, white 0.62); spacer; `AppTile` (fixed size); padding top 14 | OnboardingPermissions.swift:32-38 |
| Spacer before Continue | minLength 16 | OnboardingPermissions.swift:39 |
| Continue | `OnbPrimaryButton(title: "Continue", wide: true)`; `.disabled(!status.allGranted)` | OnboardingPermissions.swift:40-41 |
| Set up later | Button; text `Set up later` (15 pt medium, white 0.62); frame max width, height 36; `contentShape(Rectangle())`; `.buttonStyle(.plain)`; padding top 6; calls `next` | OnboardingPermissions.swift:42-47 |

### 3.2 Permission row (`PermissionRow`)

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(spacing: 14)`: icon, text column, spacer (min 8), status control | OnboardingPermissions.swift:64, 74 |
| Padding | horizontal 16, vertical 12 | OnboardingPermissions.swift:95-96 |
| Icon | `Image(systemName: permission.symbol)`, font 17 pt semibold, frame 38 × 38, background RoundedRectangle corner 10, fill white 0.1 | OnboardingPermissions.swift:65-68 |
| Text column | `VStack(alignment: .leading, spacing: 2)` | OnboardingPermissions.swift:69 |
| Title | `permission.title`; font 15 pt semibold | OnboardingPermissions.swift:70 |
| Detail | `permission.detail`; font 11 pt; foreground white 0.62; line limit 3; `fixedSize(vertical)` | OnboardingPermissions.swift:71-72 |
| Granted state | `Label("Granted", systemImage: "checkmark.circle.fill")`; font 13 pt semibold; foreground #5fd88a | OnboardingPermissions.swift:75-78 |
| Grant state | Button → `permission.request()`; label `HStack(spacing: 5)`: text `Grant access` and SF Symbol `arrow.up.right`; font 13 pt semibold; foreground peach #fdc799; padding horizontal 12; frame height 30; background Capsule ember at opacity 0.22; `contentShape(Capsule())`; `.buttonStyle(.plain)` | OnboardingPermissions.swift:80-92 |

Permission symbols, titles and detail copy come from the `Permission` type, which is outside this file set (see "Not checked").

### 3.3 App tile (`AppTile`)

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(spacing: 8)`: `BrandBadge(size: 28)`, text | OnboardingPermissions.swift:103-104 |
| Text | `OpenSkydive` (verbatim); font 13 pt semibold | OnboardingPermissions.swift:105 |
| Padding | horizontal 12, vertical 8 | OnboardingPermissions.swift:107-108 |
| Background | RoundedRectangle corner 10, fill `Color.primary` at opacity 0.08 | OnboardingPermissions.swift:109 |
| Stroke | RoundedRectangle corner 10, stroke `Color.primary` at opacity 0.12 (line width system default 1 pt) | OnboardingPermissions.swift:110 |
| Drag | `onDrag` provides `Bundle.main.bundleURL` | OnboardingPermissions.swift:111 |
| Tooltip | `Drag into the list in System Settings` | OnboardingPermissions.swift:112 |

`Color.primary` resolves through the colour scheme. The onboarding root forces `.dark` (OnboardingView.swift:34), so the tile is light on dark. This is a derived reading.

### 3.4 Permission demo (`PermissionDemo`), 440 × 340 pt, period 9 s

| Item | Value | Source |
|---|---|---|
| Size | 440 × 340 | OnboardingPermissionDemo.swift:8 |
| Loop period | 9.0 s | OnboardingPermissionDemo.swift:7 |
| System Settings window | rect x 20, y 18, w 400, h 250 (centre 220, 143); `DemoWindow` with empty title | OnboardingPermissionDemo.swift:9, 22 |
| Helper panel | rect x 110, y 280, w 310, h 48 (centre 265, 304) | OnboardingPermissionDemo.swift:10, 111, 115 |
| Tile (drag start) | point (372, 304) | OnboardingPermissionDemo.swift:11 |
| Drop point | (270, 179) | OnboardingPermissionDemo.swift:12 |
| Toggle point | (380, 179) | OnboardingPermissionDemo.swift:13 |
| Rest point | (300, 226) | OnboardingPermissionDemo.swift:14 |
| Added fade | `added = ramp(t, 2.4, 2.7) × reset` | OnboardingPermissionDemo.swift:16 |
| Switch on | `on = ramp(t, 3.7, 3.95)` | OnboardingPermissionDemo.swift:17 |
| Reset | `reset = 1 − ramp(t, 8.3, 8.8)` | OnboardingPermissionDemo.swift:18 |
| Dragged tile | shown for 1.15 < t < 2.45; `DemoTile` scale 0.9, opacity 0.85, at (pointer.x − 4, pointer.y + 4) | OnboardingPermissionDemo.swift:26-28 |
| Toggle click | `ClickRipple` at toggle point at 3.7 s | OnboardingPermissionDemo.swift:29 |
| Your pointer | system arrow; keys (0, rest), (0.4, rest), (1.0, tile), (1.2, tile), (2.3, drop), (2.6, drop), (3.5, toggle), (3.8, toggle), (4.6, rest) | OnboardingPermissionDemo.swift:30, 119-120 |
| Demo body | `HStack(spacing: 0)`: sidebar, pane | OnboardingPermissionDemo.swift:23 |

Sidebar:

| Item | Value | Source |
|---|---|---|
| Width | 124 (top-leading alignment); full height | OnboardingPermissionDemo.swift:53-54 |
| Background | #e6e9f0 | OnboardingPermissionDemo.swift:55 |
| Padding | horizontal 8, top 12 | OnboardingPermissionDemo.swift:51-52 |
| Stack | `VStack(alignment: .leading, spacing: 10)` | OnboardingPermissionDemo.swift:35 |
| Placeholder bars | Capsule black 0.1, height 7, widths [70, 54, 62], then [58, 66] | OnboardingPermissionDemo.swift:36-37, 47-48 |
| Selected row | HStack(spacing: 6); icon RoundedRectangle corner 4, fill #2f7cf6, 14 × 14, overlaid SF Symbol `hand.raised.fill` (8 pt, white); text `Privacy & Security` (10 pt semibold, line limit 1, minimum scale 0.7); horizontal padding 5; height 24; background RoundedRectangle corner 6, fill black 0.08 | OnboardingPermissionDemo.swift:39-46 |

Pane:

| Item | Value | Source |
|---|---|---|
| Padding | horizontal 14, top 8, bottom 12 | OnboardingPermissionDemo.swift:77-79 |
| Title | `Accessibility` (13 pt bold, black 0.8), height 24 | OnboardingPermissionDemo.swift:60-61 |
| List box | RoundedRectangle corner 8, fill black 0.035; top padding 14 | OnboardingPermissionDemo.swift:74-75 |
| Rows | row 1 icon #9aa4b5, switch on; `Divider`; row 2 icon #c0a58a, switch off; then (after added > 0) `Divider` and the OpenSkydive row | OnboardingPermissionDemo.swift:63-71 |
| OpenSkydive row | `BrandBadge(size: 20)`; text `OpenSkydive` (11 pt medium, black 0.85); opacity = added; background ember at opacity `0.12 × (1 − ramp(t, 4.4, 5.4)) × added` | OnboardingPermissionDemo.swift:66-70, 87, 90 |
| List row | `HStack(spacing: 8)`; icon RoundedRectangle corner 5, 18 × 18 (or badge); name or placeholder Capsule black 0.12, 80 × 7; spacer; switch; padding horizontal 10; height 34 | OnboardingPermissionDemo.swift:82-98 |
| Switch | `DemoSwitch`: track Capsule, white 0.84 mixed toward #2f7cf6 by `on`; knob white circle 15 × 15, shadow black 0.2, radius 1, y 0.5; knob offset x = 2 + 13 × on; frame 32 × 19 | OnboardingDemoParts.swift:91-101 |

Helper panel (demo copy of the real drag helper):

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(spacing: 10)`: text, spacer (min 4), `DemoTile` | OnboardingPermissionDemo.swift:103-108 |
| Text | `Drop **OpenSkydive** onto the list above, then switch it on` (bold via Markdown); font 10 pt; foreground white 0.85; line limit 2; `fixedSize(vertical)` | OnboardingPermissionDemo.swift:104-106 |
| Padding | horizontal 12 | OnboardingPermissionDemo.swift:110 |
| Frame | 310 × 48 | OnboardingPermissionDemo.swift:111 |
| Background | RoundedRectangle corner 14, fill grey 0.13 at opacity 0.92 | OnboardingPermissionDemo.swift:112 |
| Stroke | RoundedRectangle corner 14, stroke white 0.16 (line width system default 1 pt) | OnboardingPermissionDemo.swift:113 |
| Scheme | `.dark` | OnboardingPermissionDemo.swift:114 |

Demo tile (`DemoTile`, private to the demo file):

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(spacing: 5)`: `BrandBadge(size: 18)`, text `OpenSkydive` (verbatim, 10 pt semibold, white) | OnboardingPermissionDemo.swift:127-129 |
| Padding | horizontal 7; frame height 28 | OnboardingPermissionDemo.swift:131-132 |
| Fill | RoundedRectangle corner 7, fill white 0.12 | OnboardingPermissionDemo.swift:133 |
| Border | RoundedRectangle corner 7, stroke white 0.2 | OnboardingPermissionDemo.swift:134 |
| Base | a second background, RoundedRectangle corner 7, fill grey 0.18, applied after (outside) the first | OnboardingPermissionDemo.swift:135 |

---

## 4. Onboarding page 3: shortcuts (`ShortcutsPage`)

Source: OnboardingShortcuts.swift:41-77 (page), 80-91 (chip), 94-163 (demo), 166-182 (keycap).

### 4.1 Page layout

| Item | Value | Source |
|---|---|---|
| Page padding | top 60, horizontal 48, bottom 36 | OnboardingShortcuts.swift:72-74 |
| Header title | `Call it from anywhere` | OnboardingShortcuts.swift:50 |
| Header subtitle | `Change these keys any time in Settings › Shortcuts.` (› is U+203A) | OnboardingShortcuts.swift:51 |
| Spacers | minLength 20 (below header and above the button row) | OnboardingShortcuts.swift:52, 66 |
| Body row | `HStack(alignment: .center, spacing: 44)`: list (width 380, `VStack(alignment: .leading, spacing: 6)`), demo | OnboardingShortcuts.swift:53-54, 63-64 |
| Button row | `HStack { Spacer(); OnbPrimaryButton("Start using OpenSkydive") }` | OnboardingShortcuts.swift:67-70 |
| Loop | `TimelineView(.animation)`; period 12 s | OnboardingShortcuts.swift:47-48 |

### 4.2 Feature rows

Same `FeatureRow` as page 1 (section 2.3), except the lead is a key chip:

| Item | Value | Source |
|---|---|---|
| Lead | `KeyChip(keys:)`, `fixedSize()`, frame width 104, leading alignment | OnboardingShortcuts.swift:57 |
| Scenes | 4 s each; period 12 s | OnboardingShortcuts.swift:6-13 |

| Scene | Row copy (verbatim) | Keys shown | Source |
|---|---|---|---|
| open | `Open or close the command bar from any app` | `AppSettings.launcherHotkey.keycaps` | OnboardingShortcuts.swift:17, 26 |
| voice | `Tap to talk and tap again to send, or hold it while you speak` | `VoiceKey(rawValue: voiceKey).symbol`, empty entries removed | OnboardingShortcuts.swift:18, 27 |
| stop | `Stop a running task at once` | `AppSettings.stopHotkey.keycaps` | OnboardingShortcuts.swift:19, 28 |

Keycap split (`KeyCombo.keycaps`): the display string is split into one entry per leading modifier symbol from `⌃⌥⇧⌘`, followed by the key name. OnboardingShortcuts.swift:33-38.

Key chip (`KeyChip`):

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(spacing: 3)` | OnboardingShortcuts.swift:83 |
| Label | font 12 pt semibold, design `.rounded` | OnboardingShortcuts.swift:85 |
| Padding | horizontal 5 | OnboardingShortcuts.swift:86 |
| Frame | minWidth 20, minHeight 22 | OnboardingShortcuts.swift:86 |
| Background | RoundedRectangle corner 5, fill white 0.14 | OnboardingShortcuts.swift:87 |
| Foreground | not set: inherits from the row (white when active, white 0.62 when inactive) | derived from OnboardingStyle.swift:112 |

### 4.3 Demo (`ShortcutDemo`), 480 × 340 pt

| Item | Value | Source |
|---|---|---|
| Size | 480 × 340 | OnboardingShortcuts.swift:97 |
| Local time | `local = t − scene.start` | OnboardingShortcuts.swift:99-100 |
| "Screenshots" window | title `Screenshots`; rect x 40, y 40, w 400, h 190 (centre 240, 135); opacity 0.92 | OnboardingShortcuts.swift:104, 115 |
| Thumbnails | HStack spacing 10, four items; each `VStack(spacing: 6)`: RoundedRectangle corner 6, height 70, fills #c9d6ea, #e8cfc0, #d3e4cf, #e4d8ef; Capsule black 0.12, 54 × 6; padding 16 | OnboardingShortcuts.swift:105-113 |
| Command bar centre | (240, 150) | OnboardingShortcuts.swift:144, 150, 155 |
| Keycap row | HStack spacing 8, centre (240, 290) | OnboardingShortcuts.swift:120-123 |
| Agent pointer (stop scene only) | `DemoPointer(kind: .agent)`; opacity `ramp(local, 0, 0.3) × (1 − ramp(local, 1.8, 2.1))`; keys (0, (110, 120)), (0.8, (205, 120)), (1.6, (300, 124)), (2.0, (310, 126)) | OnboardingShortcuts.swift:117-119, 159-161 |

Command bar per scene (`DemoBar`, width 340 here, height 40):

| Scene | Text | Listening | Opacity | Scale | Source |
|---|---|---|---|---|---|
| open | `Ask OpenSkydive…` (placeholder, white 0.45) | No | `ramp(local, 0.9, 1.2) × (1 − ramp(local, 3.4, 3.8))` | 0.9 + 0.1 × ramp(local, 0.9, 1.2) | OnboardingShortcuts.swift:141-144 |
| voice | `I'm all ears…` (placeholder) until typing, then `Rename these screenshots by date` typed over `ramp(local, 1.2, 2.8)` | Yes while `local < 3.1`, then icon `waveform` | `ramp(local, 0.7, 1.0) × (1 − ramp(local, 3.4, 3.8))` | none | OnboardingShortcuts.swift:138, 146-149 |
| stop | `Renaming screenshots · step 3` (`·` is U+00B7); after local > 1.9: `Stopped` | No | `ramp(local, 0, 0.3) × (1 − ramp(local, 3.4, 3.8))` | none | OnboardingShortcuts.swift:151-154 |

Listening state (voice scene) uses `LevelMeter` and `BottomGlow` from outside this file set. Six levels are simulated (`levels`): rms-scale values, floored at 0.12. The level meter is scaled 0.72 and framed to height 20 (OnboardingDemoParts.swift:133-134, 148-157). The `levels` expression is a sine pair per bar at 0.05 s spacing; see the source for the formula.

Keycaps (`Keycap`):

| Item | Value | Source |
|---|---|---|
| Label | font 17 pt semibold, design `.rounded`; foreground white | OnboardingShortcuts.swift:171-172 |
| Padding | horizontal 14 | OnboardingShortcuts.swift:173 |
| Frame | minWidth 52, minHeight 48 | OnboardingShortcuts.swift:174 |
| Fill (up) | RoundedRectangle corner 10, fill grey 0.16 | OnboardingShortcuts.swift:175 |
| Fill (down) | ember at opacity 0.85 | OnboardingShortcuts.swift:175 |
| Shadow (up) | black 0.5, radius 0, y 4 | OnboardingShortcuts.swift:176 |
| Shadow (down) | flame at 0.6, radius 12, y 0 | OnboardingShortcuts.swift:176 |
| Stroke | RoundedRectangle corner 10, stroke white 0.18 (up) or 0.5 (down); line width system default 1 pt | OnboardingShortcuts.swift:177 |
| Press offset | y +3 when down | OnboardingShortcuts.swift:178 |
| Scheme | `.dark` | OnboardingShortcuts.swift:179 |

Key-held windows (`down(i)`): modifiers go down first, the last key 0.2 s later when there are two or more keys.

| Scene | Held when (local s) | Source |
|---|---|---|
| open | 0.6 + late < local < 1.3 | OnboardingShortcuts.swift:131 |
| voice | 0.5 < local < 0.75, or 3.0 < local < 3.2 | OnboardingShortcuts.swift:132 |
| stop | 1.6 + late < local < 2.3 | OnboardingShortcuts.swift:133 |

Scene window per key press: `late` = 0.2 for the last key when count > 1, else 0 (OnboardingShortcuts.swift:129).
