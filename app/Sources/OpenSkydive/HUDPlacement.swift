// Where the command bar opens. By default at the top centre of the screen under the pointer; once the
// user drags the bar, its top-left corner is stored and every later open uses it, kept on screen.
// `defaults delete fun.brezza.openskydive.app hudTopLeft` goes back to the default placement.
import AppKit

@MainActor
enum HUDPlacement {
    private static let key = "hudTopLeft"

    /// The stored top-left corner (AppKit global coordinates), if the user has moved the bar.
    static var saved: NSPoint? {
        // Numbers when the app stored them; strings when set by hand with `defaults write ... -array x y`.
        let v = (UserDefaults.standard.array(forKey: key) ?? []).compactMap { ($0 as? NSNumber)?.doubleValue ?? Double($0 as? String ?? "") }
        guard v.count == 2 else { return nil }
        return NSPoint(x: v[0], y: v[1])
    }

    static func save(topLeft p: NSPoint) {
        UserDefaults.standard.set([Double(p.x), Double(p.y)], forKey: key)
    }

    /// The frame for a bar of `size`: the stored corner when the bar there still overlaps a screen (clamped
    /// so the whole bar is visible), else the top centre of the screen under the pointer, below the menu bar.
    static func frame(for size: NSSize) -> NSRect {
        if let p = saved, let screen = screen(overlapping: NSRect(x: p.x, y: p.y - size.height, width: size.width, height: size.height)) {
            let vf = screen.visibleFrame
            let x = min(max(p.x, vf.minX), vf.maxX - size.width)
            let top = min(max(p.y, vf.minY + size.height), vf.maxY)
            return NSRect(x: x, y: top - size.height, width: size.width, height: size.height)
        }
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.main ?? NSScreen.screens[0]
        let vf = screen.visibleFrame
        return NSRect(x: vf.midX - size.width / 2, y: vf.maxY - size.height - 24, width: size.width, height: size.height)
    }

    /// The screen that shows most of `r`; a bar left on a disconnected display finds none.
    private static func screen(overlapping r: NSRect) -> NSScreen? {
        func area(_ s: NSScreen) -> CGFloat { let i = s.frame.intersection(r); return i.isNull ? 0 : i.width * i.height }
        return NSScreen.screens.filter { area($0) > 0 }.max { area($0) < area($1) }
    }
}
