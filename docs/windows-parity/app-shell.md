# Onboarding backdrop, drag helper, Dock tile, menus and brand: Windows parity spec

Read from the Swift source (`File.swift:line` under `app/Sources/OpenSkydive/`); shared rules (units, fonts,
icons, glass, springs, copy swap, tolerances) are in [../windows-app-parity.md](../windows-app-parity.md). Values marked
"system default" are not set in the source. Coordinates are points with a top-left origin.

Windows: the Dock tile maps to the taskbar button, the menu bar status item to the system tray icon and its context menu (same items, order and separators, copy swapped per the hub), the main menu has no Windows counterpart.


## 5. ASCII backdrop (`OnboardingBackdrop`)

Source: OnboardingBackdrop.swift:8-33 (stage), 36-117 (shader layer), 120-127 (fallback).

| Item | Value | Source |
|---|---|---|
| Base fill | #0b0b0d | OnboardingBackdrop.swift:19 |
| Alignment | ZStack bottom | OnboardingBackdrop.swift:18 |
| Glow frame | full width; height = window height × 0.6, bottom-aligned | OnboardingBackdrop.swift:13-14, 22 |
| Glow centre per page (field units) | page 0: 0.15; page 1: −0.7; page 2: 0.45 | OnboardingBackdrop.swift:12, 21 |
| Page change animation | `.easeInOut(duration: 1.1)` on `page`; the glow centre is `Animatable`, so it slides | OnboardingBackdrop.swift:28, 36-42 |
| Safe area | ignored | OnboardingBackdrop.swift:29 |
| Hit testing | disabled | OnboardingBackdrop.swift:30 |
| Accessibility | hidden | OnboardingBackdrop.swift:31 |
| Shader | `colorEffect` with `OnboardingASCII.metal` (not read); library path `Contents/Resources/OnboardingASCII.metallib` or env `OPENSKYDIVE_ONBOARDING_METALLIB` | OnboardingBackdrop.swift:2-5, 78-86 |
| Fallback (no metallib) | Ellipse fill ember at 0.45; frame width = container width, height = 0.7 × container height; blur radius 110; offset y = 0.55 × container height | OnboardingBackdrop.swift:120-127 |
| Fallback trigger | `ASCIIGlow.library == nil` | OnboardingBackdrop.swift:20-24 |
| Cell size | 22 pt | OnboardingBackdrop.swift:65 |
| Glyph characters | " 01" (blank, 0, 1); 3 glyphs | OnboardingBackdrop.swift:45, 67 |
| Glyph atlas cell | 60 × 100 pt per character; font 78 pt light monospaced; foreground white; vertical offset 3; rendered at scale 2 | OnboardingBackdrop.swift:89-101 |
| Atlas fallback | SF Symbol `circle` if rendering fails | OnboardingBackdrop.swift:101 |
| Gradient ramp (sRGB, dense to core) | #fd3717, #fd6c26, #fdc799, #fff3e6 (the core is #fff3e6, not `cream`) | OnboardingBackdrop.swift:47, 68-71 |
| Shader scale, softness, flow, variation | 1.0, 0.5, 1, 10 | OnboardingBackdrop.swift:63 |
| Cell size, density, glyph opacity, flicker | 22, 0.8, 0.85, flicker 0.2 (0 under Reduce Motion) | OnboardingBackdrop.swift:65 |
| Gradient opacity, glow, glyph count, centre | 0.9, 0.2, 3, centreX | OnboardingBackdrop.swift:67 |
| Time inputs | elapsed × 0.45 and elapsed × 0.9; intro = min(1, elapsed / 2.4); under Reduce Motion, time 0 and intro 1 | OnboardingBackdrop.swift:49, 58, 61 |
| Frame rate cap | `TimelineView(.animation(minimumInterval: 1/60, paused: reduceMotion))` | OnboardingBackdrop.swift:57 |
| Start | `@State start = Date()`, set on appear | OnboardingBackdrop.swift:52, 75 |
| Colour mapping | sRGB hex converted to OKLab for the shader | OnboardingBackdrop.swift:105-116 |


## 8. Drag helper panel (`DragHelper`, `DragHelperView`)

Source: DragHelper.swift:1-98.

### 8.1 Panel window (`NSPanel`)

| Item | Value | Source |
|---|---|---|
| Initial content rect | 480 × 118 pt | DragHelper.swift:62 |
| Style mask | `.borderless`, `.nonactivatingPanel` | DragHelper.swift:63 |
| Backing | buffered | DragHelper.swift:63 |
| Level | `.floating` | DragHelper.swift:64 |
| Background | clear; `isOpaque = false` | DragHelper.swift:65-66 |
| Shadow | `hasShadow = true` (system shadow) | DragHelper.swift:67 |
| Collection behaviour | `.canJoinAllSpaces`, `.fullScreenAuxiliary` | DragHelper.swift:68 |
| Content | `NSHostingView(DragHelperView(permission, onClose))` | DragHelper.swift:69-70 |
| Lifecycle | created once; shown with `present(for:)`; re-tracked every 0.4 s by a repeating `Timer` | DragHelper.swift:16-24 |

Placement while tracking:

| Item | Value | Source |
|---|---|---|
| Target window | frontmost on-screen System Settings window: owner `System Settings`, layer 0, width > 300 | DragHelper.swift:49-57 |
| Width | `min(settings window width − 24, 520)` | DragHelper.swift:42 |
| Height | 118 | DragHelper.swift:43 |
| X | `bounds.midX − width / 2` (centred under the window) | DragHelper.swift:43 |
| Y | `screenHeight − bounds.maxY + 14` (14 pt below the window's bottom edge, top-left origin converted) | DragHelper.swift:41, 43 |
| Tick interval | 0.4 s | DragHelper.swift:21 |
| Missed ticks | closes after more than 25 (about 10 s) with no System Settings window; hides the panel meanwhile | DragHelper.swift:34-37 |
| Close triggers | the permission is granted; the missed-tick limit; the close button; `close()` | DragHelper.swift:26-30, 33, 36, 70 |
| Show trigger | scripted surface `draghelper` (launch option `--show draghelper`): opens System Settings in the background and calls `DragHelper.shared.present(for: .accessibility)`. No `openskydive://` URL opens it in this file set | AppDelegate.swift:106-108, 93-95 |

### 8.2 Panel content (`DragHelperView`)

| Item | Value | Source |
|---|---|---|
| Layout | `VStack(alignment: .leading, spacing: 10)`, padding 14, frame max width and height `.infinity` | DragHelper.swift:80, 94-95 |
| Top row | `HStack(spacing: 10)`: icon, text, spacer, close button | DragHelper.swift:81-91 |
| Icon | SF Symbol `arrow.up.circle.fill`; font 24 pt semibold; foreground style white (primary) and `Color.accentColor` (secondary) | DragHelper.swift:82-84 |
| Text | `Drop **OpenSkydive** onto the list above, then switch it on` (bold via Markdown); font 13 pt regular | DragHelper.swift:85-86 |
| Close | SF Symbol `xmark` 11 pt bold; plain; foreground `.secondary` | DragHelper.swift:88-90 |
| Tile row | `AppTile`, frame max width, leading alignment | DragHelper.swift:92 |
| Background | `.glass(in: RoundedRectangle(cornerRadius: 18))` (glass modifier defined outside this file set) | DragHelper.swift:96 |
| Note | the `permission` property is stored but not read in `body` | DragHelper.swift:76, 79-97 |

Accent colour: `Color.accentColor` follows the user's system accent (system default).

---

## 9. Dock tile (`DockTile`)

Source: DockTile.swift:1-38.

| Item | Value | Source |
|---|---|---|
| Rest state | `NSApp.applicationIconImage = nil`: macOS draws the bundle's Icon Composer icon (Liquid Glass, white tile in light mode, black in dark) | DockTile.swift:3-4, 35-36 |
| Open state (light) | image `AppIconOpen-light.png`; fallback `AppIconOpen.icns` | DockTile.swift:14 |
| Open state (dark) | image `AppIconOpen-dark.png`; fallback is the light image | DockTile.swift:15 |
| Dark detection | `NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua` | DockTile.swift:19-21 |
| Show | `show(open:)`: no-op if the state is unchanged; sets the icon and observes `effectiveAppearance`; re-applies on appearance change while open | DockTile.swift:23-32 |
| Initial call | `DockTile.show(open: false)` at launch | AppDelegate.swift:25 |
| Pixel size and bundle layout of the icon images | not read (asset files) | see "Not checked" |

---

## 10. Menu bar status item and its menu

### 10.1 Status item

Source: AppDelegate.swift:201-207 (install), 209-224 (menu), 226-230 (item helper); image BrandMark.swift:53-72.

| Item | Value | Source |
|---|---|---|
| Length | `NSStatusItem.squareLength` (variable; system menu bar height) | AppDelegate.swift:202 |
| Button image | `BrandMark.menuBarImage()`, template image | AppDelegate.swift:203; BrandMark.swift:53-55, 70 |
| Template image source | asset `MenuBarTemplate` if present; otherwise drawn into an 18 × 18 pt canvas | BrandMark.swift:54-58 |
| Fallback drawing | split ring with wider cuts plus the pointer, filled black (template) | BrandMark.swift:58-69 |
| Menu | `NSMenu` with delegate `AppDelegate`; rebuilt in `menuNeedsUpdate` (all items removed and re-added each time the menu opens) | AppDelegate.swift:204-206, 209-210 |
| Item target | every item except separators and the status line has `target = self` | AppDelegate.swift:226-229 |

### 10.2 Menu items (in order)

The status-item menu is built in `menuNeedsUpdate` (AppDelegate.swift:209-224). Each row lists the title as it appears, the key equivalent, and the action.

| # | Item | Title (verbatim) | Key equivalent | Enabled | Action | Source |
|---|---|---|---|---|---|---|
| 1 | Status line | `supervisor.summary` (dynamic text) | none | no (disabled) | none | AppDelegate.swift:211-212 |
| 2 | Separator | | | | | AppDelegate.swift:214 |
| 3 | Open command bar | `Open Command Bar  (<launcherHotkey.display>)` (two spaces before the parenthesis) | none set (the hotkey is shown in the title) | yes | `toggleHUD` | AppDelegate.swift:215 |
| 4 | Stop | `Stop  (<stopHotkey.display>)` (two spaces) | none set | yes | `stopRun` | AppDelegate.swift:216 |
| 5 | Separator | | | | | AppDelegate.swift:217 |
| 6 | Permissions | `Permissions…` | none | yes | `openOnboarding` (page 1) | AppDelegate.swift:218, 234 |
| 7 | What's New (conditional) | `What's New` shown only when `WhatsNewFeed.shared != nil` | none | yes | `openWhatsNew` | AppDelegate.swift:219 |
| 8 | Settings | `Settings…` | `,` (⌘, by AppKit default) | yes | `openSettings` | AppDelegate.swift:220 |
| 9 | Contact support | `Contact Support…` | none | yes | `contactSupport` | AppDelegate.swift:221 |
| 10 | Separator | | | | | AppDelegate.swift:222 |
| 11 | Quit | `Quit OpenSkydive` | `q` (⌘Q by AppKit default) | yes | `quit` → `NSApp.terminate` | AppDelegate.swift:223, 238 |

The `…` in "Permissions…", "Settings…" and "Contact Support…" is U+2026.

The `<…display>` parts are read from `AppSettings` at menu-open time and are not in this file set (see "Not checked").

### 10.3 Main menu (`MainMenu.install`), shown while the app is the active Dock app

Source: MainMenu.swift:7-52. Shortcuts shown are the key equivalent plus its modifier mask. A key with no stated modifier uses the AppKit default (⌘).

| Menu | Item (verbatim) | Key | Action | Source |
|---|---|---|---|---|
| OpenSkydive (app menu, title `OpenSkydive`) | About OpenSkydive | none | `orderFrontStandardAboutPanel` | MainMenu.swift:10-11 |
| | separator | | | MainMenu.swift:12 |
| | Settings… | ⌘, | `openSettings` | MainMenu.swift:13 |
| | Open Command Bar | none | `toggleHUD` | MainMenu.swift:15 |
| | Permissions… | none | `openOnboarding` | MainMenu.swift:17 |
| | Contact Support… | none | `contactSupport` | MainMenu.swift:19 |
| | What's New (conditional on `WhatsNewFeed.shared != nil`) | none | `openWhatsNew` | MainMenu.swift:21-24 |
| | separator | | | MainMenu.swift:25 |
| | Hide OpenSkydive | ⌘H | `NSApplication.hide` | MainMenu.swift:26 |
| | Hide Others | ⌥⌘H (modifiers command + option) | `hideOtherApplications` | MainMenu.swift:27-28 |
| | Show All | none | `unhideAllApplications` | MainMenu.swift:29 |
| | separator | | | MainMenu.swift:30 |
| | Quit OpenSkydive | ⌘Q | `terminate` | MainMenu.swift:31 |
| Edit (title `Edit`) | Undo | ⌘Z | `undo:` | MainMenu.swift:34-35 |
| | Redo | ⇧⌘Z (command + shift) | `redo:` | MainMenu.swift:36-37 |
| | separator | | | MainMenu.swift:38 |
| | Cut | ⌘X | `cut:` | MainMenu.swift:39 |
| | Copy | ⌘C | `copy:` | MainMenu.swift:40 |
| | Paste | ⌘V | `paste:` | MainMenu.swift:41 |
| | Select All | ⌘A | `selectAll:` | MainMenu.swift:42 |
| Window (title `Window`) | Minimize | ⌘M | `performMiniaturize` | MainMenu.swift:45-46 |
| | Close | ⌘W | `performClose` | MainMenu.swift:47 |

`NSApp.windowsMenu` is set to the Window menu (MainMenu.swift:49). The app-menu title is the `NSMenu` title `OpenSkydive` (MainMenu.swift:10); the menu bar shows that title (AppKit behaviour).

---

## 11. Brand mark use

Source: BrandMark.swift:1-106; BrandBadge is used by the onboarding files (its definition is outside this file set).

### 11.1 Where the mark appears on onboarding surfaces

| Surface | Use | Size | Source |
|---|---|---|---|
| Page 1 and 3 header | `BrandBadge` | 64 pt | OnboardingStyle.swift:137 |
| Command bar (demo and listening) | `BrandBadge` | 22 pt | OnboardingDemoParts.swift:128 |
| App tile (page 2, helper panel) | `BrandBadge` | 28 pt | OnboardingPermissions.swift:104 |
| Demo tile (page 2 helper panel) | `BrandBadge` | 18 pt | OnboardingPermissionDemo.swift:128 |
| Demo list row (OpenSkydive row) | `BrandBadge` | 20 pt | OnboardingPermissionDemo.swift:87 |
| Agent pointer | `AgentCursorGlyph` with name `OpenSkydive` and the accent from `CursorCompanion.accentColor` (outside this set) | frame 210 × 64 | OnboardingDemoParts.swift:60-62 |
| Menu bar | template image | 18 × 18 pt (fallback) | BrandMark.swift:58; AppDelegate.swift:203 |

### 11.2 Drawing rules (`BrandMark`)

| Item | Value | Source |
|---|---|---|
| Coordinate setup | origin moved to centre; y flipped; scale applied (`enterMark`) | BrandMark.swift:8-11 |
| Image helper | `NSImage(size:, flipped: false)`, drawing closure gets the current CGContext | BrandMark.swift:13-19 |
| App icon tile | grid unit u = width / 1024; tile inset 100u; corner radius 185u | BrandMark.swift:25-26 |
| Tile fill | #111213; shadow offset (0, −10u), blur 20u, black 0.3 | BrandMark.swift:28, 30 |
| Tile gradient | linear, #151618 at the top to #111213 at the bottom (y from maxY to minY) | BrandMark.swift:36-37 |
| Tile edge | stroke grey #7a7a7a at 0.8 opacity, width 14u | BrandMark.swift:39-40 |
| Ring scale | 0.86u × ringScale | BrandMark.swift:42 |
| Outer edge | stroke grey #9a9a9a at 0.9 opacity, width max(0.5, 2u) | BrandMark.swift:46-47 |
| Menu bar template | 18 × 18 pt canvas, scale 0.5 × 16.4 / R; cut width 1.3 / scale; black fill; pointer path; `isTemplate = true` | BrandMark.swift:58-70 |
| Companion coin | diameter d; mark scale d / 1024 × 1.06 × ringScale; circle radius 452 (mark units); fill #141516; stroke #7a7a7a, width 6 (mark units) | BrandMark.swift:77-84 |
| Companion asset | `companion-256` if present | BrandMark.swift:76 |
| Iconset output | sizes 16, 32, 128, 256, 512, each at 1× and 2× | BrandMark.swift:89-104 |

The onboarding colours (flame, ember, peach, cream) are hard-coded in OnboardingStyle.swift:7-10. The comment in OnboardingStyle.swift:2 refers to `BrandMark.ringColours`, which does not exist in BrandMark.swift.

---

## 12. Animation index (all onboarding motion)

| Motion | Duration / curve | Trigger | Source |
|---|---|---|---|
| Page slide-in/out (opacity + x offset ±48) | easeInOut 0.45 s | `next()`, pager dash tap | OnboardingView.swift:29-30, 38; OnboardingStyle.swift:60 |
| Pager dash width/colour | spring, duration 0.35 s, bounce default | `page` change | OnboardingStyle.swift:63 |
| Backdrop glow slide | easeInOut 1.1 s | `page` change | OnboardingBackdrop.swift:28 |
| Glow shader intro | 2.4 s linear ramp of the intro parameter, then steady; no curve | view appears | OnboardingBackdrop.swift:49, 61 |
| Feature row background fill | easeInOut 0.3 s | row `active` change | OnboardingStyle.swift:116 |
| Welcome and shortcut demos | loop 12 s, smoothstep ramps, linear progress | `TimelineView(.animation)` | OnboardingWelcome.swift:37-38; OnboardingShortcuts.swift:47-48 |
| Permission demo | loop 9 s | `TimelineView(.animation)` | OnboardingPermissions.swift:13-14; OnboardingPermissionDemo.swift:7 |
| Click ripple | 0.45 s; diameter 10 → 36; opacity 1 → 0 | click times in each demo | OnboardingDemoParts.swift:78-84 |
| Keycap press | easeOut 0.08 s | `down` change | OnboardingShortcuts.swift:180 |
| Feature row tap | restarts the loop at the scene's start | row tap | OnboardingStyle.swift:125; OnboardingWelcome.swift:49; OnboardingShortcuts.swift:59 |
| Status icon pulse | opacity 0.5 + 0.5 sin(6t) | command-bar status while running | OnboardingWelcome.swift:144 |
| Glow flicker | 0.2 amplitude (0 under Reduce Motion) | shader | OnboardingBackdrop.swift:65 |
| Shader frame cap | 60 fps minimum interval (paused under Reduce Motion) | `TimelineView` | OnboardingBackdrop.swift:57 |

Reduce Motion: the glow stops (time 0, intro 1) and flicker is 0 (OnboardingBackdrop.swift:57-65). The other demos do not check Reduce Motion in these files.

## Not checked

1. `Permission` enum (`Permissions.swift` or equivalent, outside this file set): the three approvals' SF Symbols, titles, detail copy, order, `request()`, `granted`, `allGranted`, `settingsURL`. The page 2 rows and the demo's Accessibility text are only partly covered here.
2. `PermissionStatus`: how `granted` and `allGranted` update, and the timing of polling.
3. `BrandBadge(size:)`: its drawing, colours and any padding.
4. `AgentCursorGlyph`, `CursorCompanion.accentColor(for:)`: the companion glyph's size and colour.
5. `LevelMeter`, `BottomGlow`, `HUDEffects`: the listening visuals on page 3 and their settings.
6. `glass(in:)` modifier used by the drag helper panel: material, tint and blur.
7. `AppSettings`: `launcherHotkey`, `stopHotkey` (display, keycaps), `voiceKey`, `VoiceKey.symbol` and the default values. The keycap labels depend on them.
8. `KeyCombo.display`: the display format of key names outside the modifier symbols.
9. `ServiceSupervisor.summary`: the status-line text (dynamic).
10. `WhatsNewFeed` (its `shared` value gates two menu items), `WhatsNewView.size`, `SettingsView` (640 × 600 is the window size set in AppDelegate.swift:141, not the content).
11. `HotkeyCenter`, `LoginItem`, `PanelFlight.dockTileCentre()`, `HUDController` (DockTile callers other than AppDelegate.swift:25).
12. The Metal shader `OnboardingASCII.metal` (colour math, glyph sampling) and the build step in `app/build.sh` that compiles it.
13. Asset files: `AppIconOpen-light.png`, `AppIconOpen-dark.png`, `AppIconOpen.icns`, `MenuBarTemplate` (size and rendering), `companion-256`, and the app's Icon Composer icon.
14. `BrandMark` helpers used but not defined in `BrandMark.swift`: `ringScale`, `R`, `drawRing`, `clipRing`, `pointer`, `rgb`, `gradient`.
15. `NSCursor.arrow` image and hot spot (system asset, used for "your pointer").
16. `Color.accentColor` (system accent; user-set).
17. System defaults used without an explicit value: stroke line width of 1 pt where `lineWidth` is omitted; `.spring(duration:)` bounce (0); `.keyboardShortcut(.defaultAction)` mapping to Return; `.buttonStyle(.plain)` behaviour on macOS; the Divider thickness and colour, except for the overlay opacity; `NSStatusItem.squareLength` height.
18. Rendered text metrics (line heights, wrapping at 450 pt and 380 pt widths, the derived 938 pt row on page 2), which need a device or screenshot check.
19. Other AppDelegate surfaces (settings, support window, HUD) beyond the onboarding and menu parts.
20. Localisation: the source uses `String(localized:)` for most copy, but the `.strings` files (`zh-Hans`, `zh-Hant`) are not read, and the Chinese strings are not part of this spec.
