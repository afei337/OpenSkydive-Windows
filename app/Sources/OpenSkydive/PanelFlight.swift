// Anchor animation for the command bar. A Dock click sends our cursor (the companion glyph: ring and pointer)
// flying up out of the Dock tile; on its way to the top of the screen it opens into the bar. Closing folds
// the bar back into the cursor, which flies down into the tile. Opened any other way (hotkey, menu) the bar
// simply appears and disappears. The window is moved frame by frame from a display-synced timer and the
// content is scaled in SwiftUI, so the live glass keeps rendering through the flight (a snapshot would lose it).
import AppKit
import SwiftUI

/// The bar's look during a flight. `morph` runs from 0 (only the cursor glyph) to 1 (only the bar);
/// `opacity` fades both. At rest: scale 1, morph 1, opacity 1.
final class FlightState: ObservableObject {
    @Published var scale: CGFloat = 1
    @Published var morph: Double = 1
    @Published var opacity: Double = 1
}

struct FlightEffect: ViewModifier {
    @ObservedObject var state: FlightState
    private static let glyph = BrandMark.companionImage(diameter: 96)

    func body(content: Content) -> some View {
        ZStack {
            content.scaleEffect(state.scale).opacity(Self.ramp(state.morph, 0.35, 0.85))
            if state.morph < 1 {
                Image(nsImage: Self.glyph).resizable().frame(width: 44, height: 44)
                    .opacity(1 - Self.ramp(state.morph, 0.2, 0.6))
                    .allowsHitTesting(false)
            }
        }
        .opacity(state.opacity)
    }

    /// 0 below `a`, 1 above `b`, smooth in between.
    static func ramp(_ x: Double, _ a: Double, _ b: Double) -> Double {
        let t = min(1, max(0, (x - a) / (b - a)))
        return t * t * (3 - 2 * t)
    }
}

@MainActor
final class PanelFlight: NSObject {
    let state = FlightState()
    /// Where the bar came from, in screen coordinates (the Dock tile under the click); nil for other opens.
    var anchor: NSPoint?
    /// When the bar last finished closing, so a Dock click that closed it is not read as a request to reopen.
    private(set) var landedAt = Date.distantPast
    private(set) var isLanding = false
    /// True from prepare() until a launch or landing ends: the window moves then are the flight's, not the user's.
    var isFlying: Bool { link != nil || state.morph < 1 }
    private var link: CADisplayLink?
    private var tick: ((Double) -> Bool)?

    static let launchDuration: TimeInterval = 0.55
    static let landDuration: TimeInterval = 0.45
    /// Scale of the bar at the Dock tile: a 600 pt bar shrinks to roughly a 64 pt tile.
    static let tileScale: CGFloat = 0.11

    private var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    /// Puts the panel, already placed at its target frame, small and transparent on the anchor.
    /// Call before ordering it front; returns the target frame for `launch`.
    func prepare(_ panel: NSPanel, from anchor: NSPoint) -> NSRect {
        stop()
        isLanding = false
        self.anchor = anchor
        let target = panel.frame
        state.opacity = 0
        if !reduceMotion {
            state.scale = Self.tileScale
            state.morph = 0
            panel.setFrameOrigin(Self.origin(target.size, centredOn: anchor))
        }
        return target
    }

    /// Flies the prepared panel from the anchor to `target`: fast out of the Dock, settling at the top.
    func launch(_ panel: NSPanel, to target: NSRect) {
        let from = panel.frame.origin, motion = !reduceMotion
        run(panel, duration: motion ? Self.launchDuration : 0.15) { [state] t in
            let e = Self.easeOut(t)
            if motion {
                panel.setFrameOrigin(Self.mix(from, target.origin, e))
                state.scale = Self.tileScale + (1 - Self.tileScale) * e
                state.morph = t
            }
            state.opacity = min(1, t * 6)
        } done: {}
    }

    /// Flies the panel back into the anchor, then runs `done` (which orders it out) and resets the content.
    /// Without an anchor `done` runs at once.
    func land(_ panel: NSPanel, done: @escaping () -> Void) {
        if isLanding { return }
        // A hidden panel's display link never fires, so a landing started on it would never end and
        // would block every later close.
        guard let anchor, panel.isVisible else { cancel(); done(); landedAt = Date(); return }
        isLanding = true
        let from = panel.frame.origin, to = Self.origin(panel.frame.size, centredOn: anchor), motion = !reduceMotion
        run(panel, duration: motion ? Self.landDuration : 0.15) { [state] t in
            let e = Self.easeIn(t)
            if motion {
                panel.setFrameOrigin(Self.mix(from, to, e))
                state.scale = 1 - (1 - Self.tileScale) * e
                state.morph = 1 - min(1, t * 1.6)
            }
            state.opacity = min(1, (1 - t) * 7)
        } done: { [weak self] in
            self?.isLanding = false
            done()
            self?.state.scale = 1
            self?.state.morph = 1
            self?.state.opacity = 1
            self?.landedAt = Date()
        }
    }

    /// Calls `step` with progress 0…1 on every display refresh of the panel's screen for `duration`, then `done`.
    private func run(_ panel: NSPanel, duration: TimeInterval, step: @escaping (Double) -> Void,
                     done: @escaping () -> Void) {
        stop()
        let start = CACurrentMediaTime()
        step(0)
        tick = { now in
            let t = min(1, (now - start) / duration)
            step(t)
            if t >= 1 { done(); return false }
            return true
        }
        let link = panel.displayLink(target: self, selector: #selector(frame(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
        // The display link pauses when the panel leaves every screen; finish the flight on time anyway.
        DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.25) { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.link === link else { return }
                self.frame(link)
            }
        }
    }

    /// Ends any flight at once without running its completion and puts the content back at rest.
    func cancel() {
        stop()
        isLanding = false
        state.scale = 1
        state.morph = 1
        state.opacity = 1
    }

    @objc private func frame(_ link: CADisplayLink) {
        if tick?(CACurrentMediaTime()) != true { stop() }
    }

    private func stop() {
        link?.invalidate()
        link = nil
        tick = nil
    }

    private static func easeOut(_ t: Double) -> CGFloat { CGFloat(1 - pow(1 - t, 3)) }
    private static func easeIn(_ t: Double) -> CGFloat { CGFloat(t * t) }

    private static func mix(_ a: NSPoint, _ b: NSPoint, _ e: CGFloat) -> NSPoint {
        NSPoint(x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e)
    }

    private static func origin(_ size: NSSize, centredOn p: NSPoint) -> NSPoint {
        NSPoint(x: p.x - size.width / 2, y: p.y - size.height / 2)
    }
}

extension PanelFlight {
    /// Centre of this app's Dock tile in screen coordinates, read from the Dock's accessibility tree, so the
    /// anchor is the tile also when the click came from the keyboard or an accessibility client.
    static func dockTileCentre() -> NSPoint? {
        guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first,
              let screen = NSScreen.screens.first else { return nil }
        let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "OpenSkydive"
        for list in children(AXUIElementCreateApplication(dock.processIdentifier)) where string(list, kAXRoleAttribute) == "AXList" {
            for item in children(list) where string(item, kAXTitleAttribute) == name {
                guard let p = point(item), let s = size(item) else { continue }
                // AX uses top-left global coordinates; AppKit's origin is the primary screen's bottom left.
                return NSPoint(x: p.x + s.width / 2, y: screen.frame.maxY - p.y - s.height / 2)
            }
        }
        return nil
    }

    private static func attribute(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
        var v: CFTypeRef?
        return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
    }

    private static func children(_ e: AXUIElement) -> [AXUIElement] {
        attribute(e, kAXChildrenAttribute) as? [AXUIElement] ?? []
    }

    private static func string(_ e: AXUIElement, _ name: String) -> String? {
        attribute(e, name) as? String
    }

    private static func point(_ e: AXUIElement) -> CGPoint? {
        guard let v = attribute(e, kAXPositionAttribute), CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
        var out = CGPoint.zero
        return AXValueGetValue(v as! AXValue, .cgPoint, &out) ? out : nil
    }

    private static func size(_ e: AXUIElement) -> CGSize? {
        guard let v = attribute(e, kAXSizeAttribute), CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
        var out = CGSize.zero
        return AXValueGetValue(v as! AXValue, .cgSize, &out) ? out : nil
    }
}
