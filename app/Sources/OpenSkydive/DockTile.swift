// The Dock tile follows the command bar (founder 2026-12-16): at rest it shows the cursor, the ring with
// the pointer; while the bar is open the pointer has flown out and the tile shows the check instead.
// At rest the app sets no image, so macOS draws the bundle's Icon Composer icon itself: Liquid Glass, white
// tile in light mode and black in dark (founder 2026-12-16). The open tile is a flat image per appearance
// (AppIconOpen-light/-dark.png, rendered by design/src/icon-doc.js through ictool), swapped when the
// appearance changes while the bar is open. A bundle without them falls back to AppIconOpen.icns.
import AppKit

@MainActor
enum DockTile {
    private static func image(_ name: String, _ ext: String) -> NSImage? {
        Bundle.main.url(forResource: name, withExtension: ext).flatMap(NSImage.init(contentsOf:))
    }
    private static let openLight = image("AppIconOpen-light", "png") ?? image("AppIconOpen", "icns")
    private static let openDark = image("AppIconOpen-dark", "png") ?? openLight
    private static var isOpen: Bool?
    private static var appearanceWatch: NSKeyValueObservation?

    private static var isDark: Bool {
        NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    }

    static func show(open: Bool) {
        guard isOpen != open else { return }
        isOpen = open
        apply()
        if appearanceWatch == nil {
            appearanceWatch = NSApp.observe(\.effectiveAppearance) { _, _ in
                MainActor.assumeIsolated { if DockTile.isOpen == true { DockTile.apply() } }
            }
        }
    }

    private static func apply() {
        // nil restores the bundle icon, which the Dock renders live for the current appearance.
        NSApp.applicationIconImage = isOpen == true ? (isDark ? openDark : openLight) : nil
    }
}
