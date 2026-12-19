# Onboarding: Windows parity spec

Read from the Swift source (`File.swift:line` under `app/Sources/OpenSkydive/`); shared rules (units, fonts,
icons, glass, springs, copy swap, tolerances) are in [../windows-app-parity.md](../windows-app-parity.md). Values marked
"system default" are not set in the source. Coordinates are points with a top-left origin.

## On Windows

| macOS | Windows |
|---|---|
| Window `#0a0a0a`, transparent titlebar, title hidden, fixed 1000 × 660 | Same size and colour; a borderless-caption window (`ExtendsContentIntoTitleBar`) with the system caption buttons only, title hidden |
| Page 2 lists the three macOS approvals | Windows needs no Accessibility or Screen Recording grant; page 2 keeps its layout and lists only the approvals Windows asks for (microphone privacy). Rows, copy and the demo for Windows are a founder decision (see the hub status) |
| Keycaps `⌃ ⌥ ⇧ ⌘` | `Ctrl`, `Alt`, `Shift`, `Win` keycaps with the same chip and keycap geometry |


## 0. Shared tokens (apply to every onboarding page)

| Token | Value | Source |
|---|---|---|
| Onboarding window content size | 1000 × 660 pt | OnboardingStyle.swift:6 |
| flame | #fd3717 | OnboardingStyle.swift:7 |
| ember | #fd6c26 | OnboardingStyle.swift:8 |
| peach | #fdc799 | OnboardingStyle.swift:9 |
| cream | #fce8d4 | OnboardingStyle.swift:10 |
| secondary text | white, opacity 0.62 | OnboardingStyle.swift:11 |
| headline fill | LinearGradient, colours [white, #fce8d4, #fdc799], start leading, end trailing | OnboardingStyle.swift:13 |
| page title font | system 44 pt, bold | OnboardingStyle.swift:14 |
| Colour scheme | forced `.dark` on the onboarding root | OnboardingView.swift:34 |
| Demo stage colour scheme | forced `.light` inside `DemoStage` | OnboardingDemoParts.swift:17 |
| Command-bar pieces colour scheme | forced `.dark` | OnboardingDemoParts.swift:145 |
| Feature-row fill when active | white 0.09 | OnboardingStyle.swift:115 |
| Smoothstep `ramp(t,a,b)` | x = clamp((t-a)/(b-a), 0, 1); result = x²(3-2x) | OnboardingStyle.swift:24-28 |
| Loop time | `max(0, now - start) mod period` | OnboardingStyle.swift:44-46 |
| Loop start | `@State start = Date()` in each page; the page view is re-created on each page change (`.id(page)`), so the loop restarts when a page is shown | OnboardingWelcome.swift:34; OnboardingPermissions.swift:9; OnboardingShortcuts.swift:44; OnboardingView.swift:28 |

---

## 1. Onboarding window (overall)

| Item | Value | Source |
|---|---|---|
| Window class | `NSWindow` created by `makeWindow` | AppDelegate.swift:125-128, 162-171 |
| Content rect | 1000 × 660 pt (`Onb.size`); captured window 1000 × 688 pt with the 28 pt transparent titlebar | AppDelegate.swift:128; OnboardingView.swift:33 |
| Style mask | `.titled`, `.closable`, `.miniaturizable`, `.fullSizeContentView`. No `.resizable`, so the window is fixed size | AppDelegate.swift:164 |
| Resizable | No | AppDelegate.swift:164 |
| Title (window title string) | "Welcome to OpenSkydive" | AppDelegate.swift:128 |
| Title visibility | `.hidden` | AppDelegate.swift:129 |
| Titlebar | transparent (`titlebarAppearsTransparent = true`) | AppDelegate.swift:167 |
| Movable by background | Yes (`isMovableByWindowBackground = true`) | AppDelegate.swift:130 |
| Window background colour | `NSColor(white: 0.04, alpha: 1)`, i.e. #0a0a0a | AppDelegate.swift:131 |
| Window level | not set: system default (`.normal`) | AppDelegate.swift:162-171 (no `level` assignment) |
| Released when closed | No (`isReleasedWhenClosed = false`) | AppDelegate.swift:168 |
| Placement | `w.center()` on creation | AppDelegate.swift:170 |
| Activation | user-initiated open: `NSApp.activate` + `makeKeyAndOrderFront`; scripted open: `orderFrontRegardless` | AppDelegate.swift:175-181 |
| Startup page | 0 on first run; page 1 if onboarding is done but permissions are missing | AppDelegate.swift:47-48 |
| Opening entry points | `showOnboarding(page: 0)` by default; "Permissions…" menu item and `openskydive://permissions` open page 1; `openskydive://onboarding` opens page 0 | AppDelegate.swift:116, 74-75, 218, 234 |
| Start page clamp | `min(max(0, startPage), 2)` | OnboardingView.swift:15 |
| Page count | 3 | OnboardingView.swift:7 |
| Root stack | `ZStack(alignment: .top)`: backdrop, then page group, then pager dashes | OnboardingView.swift:19-31 |
| Page group | `Group { switch page }` with `.id(page)` | OnboardingView.swift:21-28 |
| Page-change transition | `.asymmetric(insertion: opacity + offset x +48, removal: opacity + offset x -48)` | OnboardingView.swift:29-30 |
| Page-change animation | `withAnimation(.easeInOut(duration: 0.45))`, set in `next()` and in the pager dash tap | OnboardingView.swift:38; OnboardingStyle.swift:60 |
| `next()` | `page = min(page + 1, 2)` | OnboardingView.swift:37-39 |
| Pager dashes position | top padding 18 pt; horizontally centred by the top-aligned ZStack | OnboardingView.swift:31, 19 |
| Onboarding finish | sets `onboardingDone = true`, marks What's New seen for a new user, closes the window, shows the command bar (`hud.show()`) | AppDelegate.swift:118-123 |
| Default-action key | the primary button has `.keyboardShortcut(.defaultAction)`; the key mapping is the system default (Return) | OnboardingStyle.swift:93 |

Derived layout (computed from the constants above, not rendered; verify on device):

| Region | Value | Basis |
|---|---|---|
| Content area for pages 1 and 3 | 904 × 564 pt (1000 − 48 − 48 wide; 660 − 60 − 36 tall) | OnboardingWelcome.swift:62-64; OnboardingShortcuts.swift:72-74 |
| Content area for page 2 | 904 pt wide; top 64, bottom 28 | OnboardingPermissions.swift:51-53 |
| Pager dash row | y 18 to 34 pt (dash frame height 4 + padding 6 × 2 = 16) | OnboardingView.swift:31; OnboardingStyle.swift:55-58 |

---

## 2. Onboarding page 1: "Welcome" (`WelcomePage`)

Source: OnboardingWelcome.swift:32-67 (page), 70-170 (demo).

### 2.1 Page layout

| Item | Value | Source |
|---|---|---|
| Page padding | top 60, horizontal 48, bottom 36 | OnboardingWelcome.swift:62-64 |
| Header | `OnbHeader` (see 2.2) | OnboardingWelcome.swift:40-41 |
| Spacer under header | minLength 20 | OnboardingWelcome.swift:42 |
| Body row | `HStack(alignment: .center, spacing: 44)`: feature list (width 380), then demo | OnboardingWelcome.swift:43, 53-54 |
| Feature list | `VStack(alignment: .leading, spacing: 6)`, width 380 | OnboardingWelcome.swift:44, 53 |
| Spacer between body and button | minLength 20 | OnboardingWelcome.swift:56 |
| Button row | `HStack { Spacer(); OnbPrimaryButton("Next") }` (bottom right) | OnboardingWelcome.swift:57-60 |
| Refresh | `TimelineView(.animation)`; t = loopTime over 12 s | OnboardingWelcome.swift:37-38 |

### 2.2 Header (`OnbHeader`, shared by pages 1 and 3)

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(alignment: .center, spacing: 20)`: brand badge, then text column | OnboardingStyle.swift:136-137 |
| Brand badge | `BrandBadge(size: 64)` | OnboardingStyle.swift:137 |
| Text column | `VStack(alignment: .leading, spacing: 6)` | OnboardingStyle.swift:138 |
| Title | font 44 pt bold; tracking −1.4; foreground = headline gradient | OnboardingStyle.swift:139, 14, 13 |
| Subtitle | font 15 pt regular; foreground white 0.62; `fixedSize(vertical)` | OnboardingStyle.swift:140-141 |

Page 1 strings:

| Element | English copy (verbatim) | Source |
|---|---|---|
| Title | `Hand it the busywork` | OnboardingWelcome.swift:40 |
| Subtitle | `Say or type a task. OpenSkydive does it in the apps you already use, while you keep working.` | OnboardingWelcome.swift:41 |

### 2.3 Feature rows (`FeatureRow`, also used on page 3)

| Item | Value | Source |
|---|---|---|
| Row layout | `HStack(spacing: 18)`: lead, title, spacer | OnboardingStyle.swift:107-110 |
| Lead frame | minWidth 44, centre aligned | OnboardingStyle.swift:108 |
| Title font | 18 pt medium; `fixedSize(vertical)` | OnboardingStyle.swift:109 |
| Foreground | active: white; inactive: white 0.62 | OnboardingStyle.swift:112 |
| Row padding | horizontal 20, vertical 18 | OnboardingStyle.swift:113-114 |
| Row background | RoundedRectangle corner radius 18, fill white 0.09 when active, else clear; fill animated | OnboardingStyle.swift:115-116 |
| Progress bar | bottom-leading overlay: Capsule fill ember at opacity 0.9; width `300 × progress` when active (0 otherwise); height 2; padding leading 20, bottom 8; visible only when active | OnboardingStyle.swift:117-122 |
| Hit target | `Rectangle` content shape; tap runs the action | OnboardingStyle.swift:124-125 |
| Row lead on page 1 | `Image(systemName: scene.symbol)`, font 26 pt medium | OnboardingWelcome.swift:47 |

Page 1 scenes (`WelcomeScene`): each lasts 4 s; period 12 s; the row is active when `t` is in its 4 s slot. Tapping a row sets the loop start so that the demo jumps to that scene's start (`start = now − scene.start`).

| Scene | SF Symbol | Row copy (verbatim) | Source |
|---|---|---|---|
| ask | `waveform` | `Ask in your own words, by voice or by typing` | OnboardingWelcome.swift:17, 25 |
| background | `macwindow.on.rectangle` | `Works in apps behind your windows` | OnboardingWelcome.swift:18, 26 |
| yours | `cursorarrow.rays` | `Your pointer and keyboard stay yours` | OnboardingWelcome.swift:19, 27 |

Scene timing: `length = 4.0`, `period = 12.0`; `at(t) = min(2, Int(t / 4))`; `progress(t) = clamp((t − start) / 4, 0, 1)` (linear). OnboardingWelcome.swift:6-13.

### 2.4 Demo (`WelcomeDemo`), 480 × 340 pt

| Item | Value | Source |
|---|---|---|
| Demo size | 480 × 340 | OnboardingWelcome.swift:72 |
| Stage | `DemoStage` (clear, light scheme), frame 480 × 340 | OnboardingWelcome.swift:89; OnboardingDemoParts.swift:8-18 |
| "Groceries" window frame | rect x 24, y 74, w 240, h 240 (centre 144, 194) | OnboardingWelcome.swift:73, 90 |
| "Notes" window frame | rect x 214, y 112, w 244, h 196 (centre 336, 210) | OnboardingWelcome.swift:74, 91 |
| "New item" point | (62, 292) | OnboardingWelcome.swift:75 |
| Row point i | (120, 125 + 30 × i) | OnboardingWelcome.swift:76 |
| Add times | 4.3, 5.8, 8.5 s; clicks at (add − 0.1) s on "New item" | OnboardingWelcome.swift:78-79 |
| Loop reset | `reset = 1 − ramp(t, 11.3, 11.8)` | OnboardingWelcome.swift:86 |
| Command bar centre | (240, 38) | OnboardingWelcome.swift:137, 156 |
| Command bar in-out | scale 0.9 + 0.1 × shown; opacity shown; `shown = ramp(t, 0.1, 0.5) × (1 − ramp(t, 3.0, 3.3))` | OnboardingWelcome.swift:132, 135-136 |
| Command bar text | placeholder `Ask OpenSkydive…` (white 0.45) until typing starts; then the typed task, typed over `ramp(t, 0.6, 2.8)` of its characters | OnboardingWelcome.swift:133-134, 85 |
| Task text (typed) | `Add oat milk, lemons and basil to my groceries` | OnboardingWelcome.swift:85 |
| Status pill | centre (240, 38); opacity `ramp(t, 3.1, 3.4) × (1 − ramp(t, 11.2, 11.6))` | OnboardingWelcome.swift:138, 155-156 |
| Status text | `Adding to Groceries…`; from t ≥ 10: `Done · 3 items added` | OnboardingWelcome.swift:146, 139 |
| Status icon (in progress) | Circle fill ember, 7 × 7 pt, opacity `0.5 + 0.5 × sin(6t)` | OnboardingWelcome.swift:144 |
| Status icon (done) | SF Symbol `checkmark.circle.fill`, colour #4cd964 | OnboardingWelcome.swift:142 |
| Status pill font | 12 pt semibold; foreground white | OnboardingWelcome.swift:148-149 |
| Status pill padding | horizontal 14; frame height 30 | OnboardingWelcome.swift:150-151 |
| Status pill background | Capsule, fill white 0.13 at opacity 0.92 | OnboardingWelcome.swift:152 |
| Status pill stroke | Capsule stroke white 0.16 (line width: system default 1 pt) | OnboardingWelcome.swift:153 |
| Status pill spacing | HStack spacing 8 | OnboardingWelcome.swift:140 |

Groceries list (`listContent`):

| Item | Value | Source |
|---|---|---|
| Items | Bread, Eggs, Oat milk, Lemons, Basil | OnboardingWelcome.swift:82-83 |
| Items 1 and 2 | always visible; items 3-5 appear at 4.3, 5.8, 8.5 s (rise 0.25 s) | OnboardingWelcome.swift:106-107 |
| Item text typing | characters revealed from ramp(add + 0.1, add + 0.7) | OnboardingWelcome.swift:107, 110 |
| Item row | `HStack(spacing: 8)`; frame height 30; opacity = shown; offset y = (1 − shown) × 6 | OnboardingWelcome.swift:108, 114-116 |
| Item check | Circle stroke black 0.3, line width 1.2, 14 × 14 | OnboardingWelcome.swift:109 |
| Item text | font 13 pt regular; foreground black 0.85 | OnboardingWelcome.swift:110-111 |
| List padding | horizontal 12; top 8; bottom 8 | OnboardingWelcome.swift:126-128 |
| List stack | `VStack(alignment: .leading, spacing: 0)` | OnboardingWelcome.swift:104 |
| "New item" footer | `HStack(spacing: 5)`: SF Symbol `plus` (11 pt bold) and text `New item` (12 pt medium); foreground #d2541c; frame height 28 | OnboardingWelcome.swift:119-123, 124 |

Notes window:

| Item | Value | Source |
|---|---|---|
| Skeleton bars | widths [150, 196, 118, 172], height 7, spacing 9; fill Capsule black 0.13; last bar × grow | OnboardingDemoParts.swift:104-115; OnboardingWelcome.swift:92 |
| Grow | `ramp(t, 8.6, 10.6) × reset` | OnboardingWelcome.swift:92 |
| Skeleton padding | leading 18, top 14 | OnboardingWelcome.swift:93 |

Pointers:

| Pointer | Value | Source |
|---|---|---|
| Agent pointer (companion) | `DemoPointer(kind: .agent)`, frame 210 × 64, positioned at (x + 96, y + 23) | OnboardingDemoParts.swift:59-63 |
| Agent pointer opacity | `ramp(t, 3.2, 3.6) × (1 − ramp(t, 10.8, 11.3))` | OnboardingWelcome.swift:98-99 |
| Agent pointer keys (time, point) | (3.2, (250, 44)), (4.1, (62, 292)), (4.4, (62, 292)), (5.0, (120, 185)), (5.6, (62, 292)), (5.9, (62, 292)), (6.5, (120, 215)), (8.2, (62, 292)), (8.6, (62, 292)), (9.3, (120, 245)), (11, (120, 245)) | OnboardingWelcome.swift:161-162 |
| Your pointer | `DemoPointer(kind: .you)`: system arrow (`NSCursor.arrow`), hot spot aligned to the point | OnboardingDemoParts.swift:53-58 |
| Your pointer drift | (380 + 4 sin(1.3t), 250 + 3 cos(1.1t)) | OnboardingWelcome.swift:166 |
| Your pointer keys | (0, drift), (8.0, drift), (8.8, (300, 172)), (9.6, (420, 160)), (10.4, (345, 214)), (11.6, drift) | OnboardingWelcome.swift:167-168 |
| Pointer movement | `track()` eases between keys with smoothstep | OnboardingStyle.swift:30-41 |

Click ripple: ring stroke ember 2 pt; diameter `10 + 26k` pt; opacity `1 − k`; duration 0.45 s after each click; OnboardingDemoParts.swift:73-88; clicks at OnboardingWelcome.swift:79.

Demo window chrome (`DemoWindow`), used for Groceries and Notes:

| Item | Value | Source |
|---|---|---|
| Header height | 28; padding horizontal 10; HStack spacing 6 | OnboardingDemoParts.swift:28-34 |
| Traffic lights | three circles, 9 × 9 pt, fills #ff5f57, #febc2e, #28c840 | OnboardingDemoParts.swift:29 |
| Title | font 11 pt semibold; foreground black 0.55; leading padding 6 | OnboardingDemoParts.swift:30 |
| Body fill | RoundedRectangle corner 12 (continuous), fill white 0.975 | OnboardingDemoParts.swift:38 |
| Border | stroke black 0.1 (line width system default 1 pt), same corner | OnboardingDemoParts.swift:39 |
| Shadow | black 0.28, radius 16, y 8 | OnboardingDemoParts.swift:40 |
| Frame | from the `frame` rect; position = rect centre | OnboardingDemoParts.swift:35-37, 41 |

Command bar (`DemoBar`), 360 × 40 pt (default width; page 1 uses default):

| Item | Value | Source |
|---|---|---|
| Layout | `HStack(spacing: 10)`: brand badge 22, text, spacer (min 4), trailing icon | OnboardingDemoParts.swift:127-137 |
| Padding | horizontal 12 | OnboardingDemoParts.swift:139 |
| Frame | width 360 (default), height 40 | OnboardingDemoParts.swift:125, 140 |
| Text | font 13 pt medium; foreground white (placeholder: white 0.45); line limit 1; truncation head | OnboardingDemoParts.swift:129-131 |
| Trailing icon | SF Symbol `waveform`, 13 pt semibold, white 0.8 (non-listening) | OnboardingDemoParts.swift:136 |
| Background | Capsule fill white-grey 0.13 at opacity 0.92 | OnboardingDemoParts.swift:141 |
| Stroke | Capsule stroke white 0.16, line width 1 | OnboardingDemoParts.swift:143 |
| Shadow | black 0.35, radius 10, y 4 | OnboardingDemoParts.swift:144 |

### 2.5 Page 1 demo colour and icon summary

| Element | Value | Source |
|---|---|---|
| Window fill | grey 0.975 | OnboardingDemoParts.swift:38 |
| Brand badge (command bar) | `BrandBadge(size: 22)` | OnboardingDemoParts.swift:128 |
| Ring glyph in list | none; the list uses a stroked circle | OnboardingWelcome.swift:109 |

### 2.6 "Next" button (`OnbPrimaryButton`, shared)

| Item | Value | Source |
|---|---|---|
| Title | `Next` | OnboardingWelcome.swift:59 |
| Layout | `HStack(spacing: 12)`: text, then SF Symbol `arrow.right` | OnboardingStyle.swift:76-78 |
| Font | 19 pt semibold | OnboardingStyle.swift:80 |
| Foreground | white, opacity 1 (enabled) or 0.55 (disabled) | OnboardingStyle.swift:81 |
| Padding | horizontal 32 | OnboardingStyle.swift:82 |
| Width | natural; `.infinity` only when `wide` | OnboardingStyle.swift:83 |
| Height | 54 | OnboardingStyle.swift:84 |
| Background (enabled) | Capsule, LinearGradient [flame #fd3717, ember #fd6c26], leading to trailing | OnboardingStyle.swift:85-86 |
| Background (disabled) | Capsule, white 0.1 | OnboardingStyle.swift:87 |
| Stroke | Capsule stroke white 0.28 (enabled) or 0.12 (disabled), line width 1 | OnboardingStyle.swift:88 |
| Shadow | flame at 0.4 (enabled) or 0 (disabled), radius 18, y 6 | OnboardingStyle.swift:89 |
| Hit area | Capsule content shape; `.buttonStyle(.plain)` | OnboardingStyle.swift:90, 92 |
| Keyboard | `.keyboardShortcut(.defaultAction)` | OnboardingStyle.swift:93 |

## 6. Pager dashes (`PagerDashes`)

Source: OnboardingStyle.swift:48-65; placement OnboardingView.swift:31.

| Item | Value | Source |
|---|---|---|
| Count | 3 | OnboardingView.swift:31; OnboardingStyle.swift:50 |
| Layout | `HStack(spacing: 8)` | OnboardingStyle.swift:53 |
| Current dash | Capsule, fill white 0.95; width 28 pt; height 4 pt | OnboardingStyle.swift:56-57 |
| Other dashes | Capsule, fill white 0.28; width 18 pt; height 4 pt | OnboardingStyle.swift:56-57 |
| Hit padding | vertical 6 (so each dash is 16 pt tall) | OnboardingStyle.swift:58 |
| Hit area | `Rectangle` content shape | OnboardingStyle.swift:59 |
| Tap | `withAnimation(.easeInOut(duration: 0.45)) { page = i }` | OnboardingStyle.swift:60 |
| Width / colour animation | `.animation(.spring(duration: 0.35), value: page)`; bounce not set (SwiftUI default) | OnboardingStyle.swift:63 |
| Position | top padding 18 pt, centred horizontally | OnboardingView.swift:31 |
| Tap a dash on any page | yes, including dashes ahead of the current page | OnboardingStyle.swift:60 |

---

## 7. Buttons summary (all onboarding buttons)

| Button | Title (verbatim) | Style | Enabled rule | Action | Source |
|---|---|---|---|---|---|
| Next | `Next` | `OnbPrimaryButton`, 54 pt tall, capsule | always | `next()` | OnboardingWelcome.swift:59 |
| Grant access | `Grant access` | plain; capsule, 30 pt tall, ember 0.22 | row not granted | `permission.request()` | OnboardingPermissions.swift:80-92 |
| Continue | `Continue` | `OnbPrimaryButton`, wide (fills width), 54 pt | `status.allGranted` | `next()` | OnboardingPermissions.swift:40-41 |
| Set up later | `Set up later` | plain; text 15 pt medium, 36 pt tall, full width | always | `next()` | OnboardingPermissions.swift:42-47 |
| Start using OpenSkydive | `Start using OpenSkydive` | `OnbPrimaryButton`, 54 pt | always | `finish` | OnboardingShortcuts.swift:69 |
| Drag-helper close | SF Symbol `xmark` (11 pt bold) | plain; foreground secondary | always | `onClose` | DragHelper.swift:88-90 |

Disabled primary style (`OnbPrimaryButton`, `isEnabled` false): text opacity 0.55; fill white 0.1; stroke white 0.12; no shadow (OnboardingStyle.swift:81, 85-89).


Pages 2 and 3: [onboarding-pages.md](onboarding-pages.md). Backdrop, drag helper, Dock tile, menus, brand: [app-shell.md](app-shell.md).
