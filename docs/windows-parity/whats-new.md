# GlassDropdown and What's New: Windows parity spec

Read from the Swift source (`File.swift:line` under `app/Sources/OpenSkydive/`); shared rules (units, fonts,
icons, glass, springs, copy swap, tolerances) are in [../windows-app-parity.md](../windows-app-parity.md). Values marked
"system default" are not set in the source; SwiftUI text styles (`.headline`, `.caption`) are measured on the
reference captures. Strings in quotes are verbatim English copy.


## 7. GlassDropdown (`GlassDropdown.swift`)

Used by the command bar's Agent capsule (`AgentMenu.swift:14`). Shared constants come from `Pill.swift`.

### 7.1 Shared metrics (Pill)

| Token | Value | Source |
|---|---|---|
| Capsule height | 40 pt | `Pill.swift:7` |
| Gap between capsules and card | 8 pt | `Pill.swift:9` |
| Capsule inset (horizontal padding) | 16 pt | `Pill.swift:11` |
| Label font | system 16 pt, semibold | `Pill.swift:17` |
| Chevron | `chevron.down`, pill font, `imageScale(.small)`, rotates 180 degrees when open (`PillChevron`) | `Pill.swift:40-47` |

### 7.2 Geometry

| Element | Value | Source |
|---|---|---|
| Morph container spacing | gap + 6 = 14 pt | `GlassDropdown.swift:43` |
| Corner radius (open card) | 18 pt continuous | `GlassDropdown.swift:40`, `:68` |
| Corner radius (closed) | trigger height / 2 = 20 pt (a capsule) | `GlassDropdown.swift:68` |
| Trigger | label in pill font, horizontal padding 16, height 40, content shape capsule, plain button style, dark glass in capsule | `GlassDropdown.swift:44-48` |
| Trigger glass id | "trigger" | `GlassDropdown.swift:49` |
| Trigger measurement | global frame, read on appear and on change (not per frame) | `GlassDropdown.swift:50-54` |
| Card | rows laid out at natural size (`fixedSize`) | `GlassDropdown.swift:69-70` |
| Card size while moving | width and height interpolate between trigger and card size by `expansion` (0 to 1) | `GlassDropdown.swift:77,88` |
| Card anchor | top-leading, offset y = (trigger height + gap) x expansion, so the open card sits 8 pt below the trigger | `GlassDropdown.swift:77,83` |
| Card clip | rounded rectangle, radius as above, continuous | `GlassDropdown.swift:80` |
| Card hit fill | black, opacity 0.01 (so the glass passes clicks) | `GlassDropdown.swift:79` |
| Card glass id | "card" | `GlassDropdown.swift:82` |
| Row fade | row opacity = max(0, expansion x 1.7 - 0.7) | `GlassDropdown.swift:76` |
| Hit testing | card only accepts clicks while open | `GlassDropdown.swift:84` |
| Accessibility | card hidden while closed | `GlassDropdown.swift:85` |

### 7.3 Dark glass (`Glass.swift`)

| Platform | Treatment | Source |
|---|---|---|
| macOS 26 and later | `glassEffect(.regular.tint(Color(white: 0.16, opacity: 0.78)), in: shape)` | `Glass.swift:6-8,18-19` |
| Earlier | `.ultraThinMaterial` in the shape, plus white stroke at opacity 0.18, line width 0.8 | `Glass.swift:9-11` |
| Colour scheme | forced dark inside the glass (`environment colorScheme = .dark`) | `Glass.swift:20`, and `GlassDropdown.swift:57-58` |
| Morph container | `GlassEffectContainer(spacing:)` on macOS 26 and later; plain content earlier | `GlassDropdown.swift:14` |

### 7.4 Morph animation

| Trigger | Motion | Source |
|---|---|---|
| `isOpen` changes | `animate(open)` runs (`onChange`) | `GlassDropdown.swift:59` |
| Opening | `onRoomNeeded(true)` runs first (the HUD makes room); monitors added | `GlassDropdown.swift:91` |
| Opening motion | `.spring(duration: 0.42, bounce: 0.22)`, `expansion` to 1 | `GlassDropdown.swift:93-96` |
| Closing motion | `.spring(duration: 0.3, bounce: 0)`, `expansion` to 0 | `GlassDropdown.swift:94-96` |
| Reduce motion (system setting) | `.easeInOut(duration: 0.12)` for both directions | `GlassDropdown.swift:92-93` |
| Completion | `withAnimation(..., completionCriteria: .logicallyComplete)`; when closed, `onRoomNeeded(false)` | `GlassDropdown.swift:95-99` |
| Hover or click | none in this file | |

Dismissal (`GlassDropdown.swift:103-116`):
- Esc (key code 53) closes the card and is consumed (the bar stays open).
- Any mouse-down outside the trigger and card closes it (local monitor, and a global monitor for mouse-down).
- Right or left mouse-down inside keeps it open.
- Inside test uses the trigger rect and the card rect below it, offset by the gap (`:123-128`).
- On disappear: monitors removed; state reset; `onRoomNeeded(false)` (`:60-63`).

---

## 8. What's New window

### 8.1 Window (`AppDelegate.swift:146-154,162-173`; `WhatsNewView.swift:7-49`)

| Property | Value | Source |
|---|---|---|
| Title | "What's New" (hidden on screen, see 1.1) | `AppDelegate.swift:150` |
| Size | 680 x 760 pt (fixed, not resizable: same style mask as Settings) | `WhatsNewView.swift:9,34`; `AppDelegate.swift:164` |
| Style mask, transparent title bar, centred, not released | as Settings | `AppDelegate.swift:164-170` |
| Background | `WindowGlass()` (same as Settings) | `WhatsNewView.swift:33` |
| Opening | opening records the newest release as seen; opens by itself once per release after onboarding | `AppDelegate.swift:152`, `AppDelegate.swift:49-51`, `WhatsNewFeed.swift:105-114` |
| Activation | user opens activate the app; scripted opens do not | `AppDelegate.swift:175-182` |

### 8.2 Page layout

| Element | Value | Source |
|---|---|---|
| Scroll | `ScrollView`, default scroll anchor top | `WhatsNewView.swift:12,32` |
| Column | `VStack(alignment: .leading, spacing: 24)`, plain (not lazy, by design) | `WhatsNewView.swift:14` |
| Horizontal padding | 32 | `WhatsNewView.swift:28` |
| Top padding | 40 | `WhatsNewView.swift:29` |
| Bottom padding | 32 | `WhatsNewView.swift:30` |

Header (`WhatsNewView.swift:37-45`):

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Stack | `VStack(spacing: 8)`, full width | | `WhatsNewView.swift:38,44` |
| Icon | 64 x 64 pt; app icon, or `BrandMark.appIcon(size: 128)` when unbundled | | `WhatsNewView.swift:39,48` |
| Title | 24 pt bold | "What's New" | `WhatsNewView.swift:40` |
| Subtitle | 13 pt regular, secondary | "What we changed in OpenSkydive, newest first." | `WhatsNewView.swift:41-42` |

Release block (`WhatsNewView.swift:16-26`):

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Stack | `VStack(alignment: .leading, spacing: 8)` | | `WhatsNewView.swift:17` |
| Heading | 13 pt semibold, secondary, leading padding 4, accessibility header trait | "\(displayDate) • v\(version)" | `WhatsNewView.swift:18-21` |
| Date | long date in the running language (e.g. "December 16, 2026" in English) | | `WhatsNewFeed.swift:57-68` |
| Accessibility identifier | "whats-new-release-\(release id)" | | `WhatsNewView.swift:24-25` |

### 8.3 Card (`WhatsNewCard`, `WhatsNewView.swift:52-80`)

| Element | Value | Source |
|---|---|---|
| Stack | `VStack(alignment: .leading, spacing: 12)` | `WhatsNewView.swift:56` |
| Padding | 16 on all sides | `WhatsNewView.swift:74` |
| Width | max width infinity, leading | `WhatsNewView.swift:75` |
| Background | `.quaternary.opacity(0.5)` in `RoundedRectangle(cornerRadius: 16, style: .continuous)` | `WhatsNewView.swift:76` |
| Accessibility identifier | "whats-new-item-\(slug)" | `WhatsNewView.swift:78` |
| Header row | `HStack(alignment: .firstTextBaseline, spacing: 8)`: tag, heading | `WhatsNewView.swift:57` |
| Heading | 17 pt semibold, `fixedSize` vertical | `WhatsNewView.swift:59-61` |
| Lead | 14 pt medium, `fixedSize` vertical | `WhatsNewView.swift:63-65` |
| Body (only when present) | 13 pt regular, secondary, line spacing 3, `fixedSize` vertical | `WhatsNewView.swift:66-71` |
| Screenshot (only when present) | see 8.5 | `WhatsNewView.swift:72` |

Card text (heading, lead, body) is per update from the feed in three languages (`WhatsNewFeed.swift:9-16`): English, Simplified Chinese (`zh-Hans`), Traditional Chinese (`zh-Hant`). A missing translation falls back to English (`:15`). Copy itself is in `app/WhatsNew/whats-new.json` (not read).

### 8.4 Kind badge (`WhatsNewTag`, `WhatsNewView.swift:83-103`)

| Kind | Title (verbatim) | Badge colour | Source |
|---|---|---|---|
| new | "New" | orange (SwiftUI system orange) | `WhatsNewFeed.swift:23`, `WhatsNewView.swift:88` |
| improved | "Improved" | blue (system blue) | `WhatsNewFeed.swift:24`, `WhatsNewView.swift:89` |
| fixed | "Fixed" | gray (system gray) | `WhatsNewFeed.swift:25`, `WhatsNewView.swift:90` |

Badge layout: text 11 pt semibold, white; horizontal padding 8; vertical padding 3; background tint in a `Capsule`; first text baseline alignment (`WhatsNewView.swift:95-101`).

### 8.5 Screenshot (`WhatsNewShot`, `WhatsNewView.swift:105-138`)

| Element | Value | Source |
|---|---|---|
| File | `<slug>.<lang>.webp` in the running language, else `<slug>.en.webp`; none: no picture | `WhatsNewFeed.swift:40-45` |
| Folder | `Contents/Resources/WhatsNew`, or the folder in env `OPENSKYDIVE_WHATS_NEW` | `WhatsNewFeed.swift:78-82` |
| Load | read once when the card is built (`NSImage(contentsOf:)`) | `WhatsNewView.swift:110-117` |
| Shape | image, resizable, high interpolation, aspect fit; max height 360 pt; width = card width (max infinity) | `WhatsNewView.swift:123-124` |
| Corners | rounded rectangle, radius 8, continuous | `WhatsNewView.swift:125` |
| Placement | centred in the card (frame max width infinity) | `WhatsNewView.swift:133` |
| Placeholder (file does not decode) | rounded rectangle, radius 8, `.quaternary`, height 160 pt | `WhatsNewView.swift:130` |
| Hover | pointing-hand cursor pushed on enter, popped on exit | `WhatsNewView.swift:127` |
| Tooltip | "Open full size" | `WhatsNewView.swift:128` |
| Click | opens the image file with `NSWorkspace.shared.open(url)`: the system default viewer for images, not an OpenSkydive window | `WhatsNewView.swift:126` |
| Accessibility | single image element, label = update heading | `WhatsNewView.swift:134-136` |

Note for the Windows team: there is no in-app full-size viewer in this source. "Full size" means the default app opens the original `.webp`.

### 8.6 Kind-to-data mapping

| Field | Source |
|---|---|
| `tag` values `new`, `improved`, `fixed` | `WhatsNewFeed.swift:18-19` |
| `heading`, `lead`, `body`, `shot` | `WhatsNewFeed.swift:30-37` |
| Feed file `whats-new.json` in the bundle | `WhatsNewFeed.swift:85-94` (nil when missing or it does not parse) |

---

## 9. Not checked

Values and copy that the Settings, What's New and GlassDropdown files reference but that live outside the files in scope:

1. Runtime window size and rendering: the 640 x 600 vs 780 x 620 conflict (C1) is not resolved by source. Needs a screenshot or a live window measurement.
2. `LanguagePicker` (`AppLanguage.swift:76`): options, labels and layout.
3. `HotkeyRecorder` (`Hotkeys.swift:51`): its appearance, recording state, and the key-combo display format.
4. `SystemShortcuts` (conflict detection, `fnAction`, `disable`, `openKeyboardSettings`).
5. `VoiceKey` titles and `symbol` (`VoiceKey.swift:11`), and `SpeechLanguage.choices` (`SpeechLanguage.swift:9`).
6. `HUDScale.range`, `HUDScale.step` (`HUDScale.swift:9`): the command bar size slider limits.
7. `ConfigFile` (`ConfigFile.swift:31`): providers, `conventions`, save, `url`, `savedAt`, `error`, `activeIndex`.
8. `AccountClient.swift` models: `AccountPlan` (line 20), `AccountFile` (29), `MemoryNote` (30), `AccountStatus`, plan features and prices.
9. `Permissions.swift`: `Permission` titles and detail copy (line 6), `PermissionStatus` (line 79), request behaviour.
10. `SupportWindow.swift`: the window size, style and messenger behaviour.
11. `BrandMark.swift` (line 6): the drawn fallback icon.
12. `AppSettings` defaults and `AppSettings.shared` keys (`showInDock`, `keepFocusInHUD`, `listenOnOpen`, `speechEngine`, etc.).
13. `ServiceSupervisor`: `status`, `mode`, `health`, `ownsService`, `baseURL`, `restartOwnedService`.
14. `AgentMenu.swift` (the command bar Agent capsule, the one user of GlassDropdown, `AgentMenu.swift:14`): its rows and the room the HUD makes.
15. `OutputCard.swift:84` and `PillChevron` use elsewhere: not checked beyond `Pill.swift:40-47`.
16. `whats-new.json` and the screenshot images under `app/WhatsNew/`: all headings, leads, bodies, images and their pixel sizes.
17. The Settings and What's New windows on macOS earlier than 26: the glass path (`SettingsGlass.swift:17`, `Glass.swift:9-11`) was read, not exercised.
18. System default values for Form, Section, Toggle, Picker (menu and segmented), Slider, Button, TextField, SecureField, TextEditor, LabeledContent, ProgressView, List and sidebar style, NavigationSplitView, searchable field, Label, Divider, NSAlert: the spec marks each as system default and does not give pixel values for them.
19. System text style sizes (`.caption`, `.callout`, `.headline`, `.title2`, `.body`): not in the source. Only explicit sizes (11, 12, 13, 14, 16, 17, 22, 24, 26, 28 pt) are given.
20. Dark and light appearance behaviour of system colours (`.secondary`, `.quaternary`, `.orange`, `.blue`, `.gray`, `.green`, `.red`, `.primary`): the spec gives names only.
21. The keyboard shortcut "s" default modifier (`ModelSettings.swift:69`) is assumed to be Command (SwiftUI default). Not verified in source.
22. Whether a new `SettingsView` appears at the initial size or animates (no animation code in the window code).
23. SF Symbols are named, not drawn here: `arrow.clockwise`, `checkmark.circle.fill`, `trash`, `exclamationmark.triangle.fill`, `bubble.left.and.exclamationmark.bubble.right`, `chevron.down`. Their glyph design and weight are system default.

