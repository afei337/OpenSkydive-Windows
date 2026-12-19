// What is under the pointer when the user starts speaking or typing, so the agent can resolve
// "this", "here" or "that button". Read-only: the pointer never moves and no app is activated.
// Points use a top-left origin on the main display, like the service's step events.
import AppKit
import ApplicationServices

struct PointerContext {
    var point: CGPoint
    var bundleID: String?
    var appName: String?
    var windowTitle: String?
    var role: String?
    var label: String?
    var value: String?

    /// The context under the pointer now, or nil when the pointer is over one of OpenSkydive's own
    /// interactive windows (the command bar): then the context captured when the bar opened stands.
    @MainActor static func capture() -> PointerContext? {
        guard let point = CGEvent(source: nil)?.location else { return nil }
        var ctx = PointerContext(point: point)
        let me = ProcessInfo.processInfo.processIdentifier
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] ?? []
        for w in windows {
            guard let b = w[kCGWindowBounds as String] as? [String: CGFloat],
                  CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0).contains(point),
                  let pid = w[kCGWindowOwnerPID as String] as? pid_t else { continue }
            if pid == me {
                let number = w[kCGWindowNumber as String] as? Int ?? 0
                if let own = NSApp.window(withWindowNumber: number), !own.ignoresMouseEvents { return nil }
                continue
            }
            // Layer 0 holds ordinary app windows; skip the menu bar, Dock and overlays.
            guard (w[kCGWindowLayer as String] as? Int ?? 0) == 0 else { continue }
            let app = NSRunningApplication(processIdentifier: pid)
            ctx.bundleID = app?.bundleIdentifier
            ctx.appName = app?.localizedName ?? w[kCGWindowOwnerName as String] as? String
            ctx.windowTitle = (w[kCGWindowName as String] as? String).flatMap { $0.isEmpty ? nil : $0 }
            break
        }
        if AXIsProcessTrusted() { ctx.readElement(ownPID: me) }
        return ctx
    }

    /// Role, label and value of the accessibility element under the pointer, with a short timeout
    /// so an unresponsive app cannot stall the command bar.
    private mutating func readElement(ownPID: pid_t) {
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.25)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit) == .success,
              let element = hit else { return }
        var pid: pid_t = 0
        AXUIElementGetPid(element, &pid)
        guard pid != ownPID else { return }
        AXUIElementSetMessagingTimeout(element, 0.25)
        role = Self.string(element, kAXRoleAttribute)
        label = [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute]
            .lazy.compactMap { Self.string(element, $0) }.first
        value = Self.string(element, kAXValueAttribute)
        if windowTitle == nil, let window = Self.attribute(element, kAXWindowAttribute) {
            windowTitle = Self.string(window as! AXUIElement, kAXTitleAttribute)
        }
        if bundleID == nil, let app = NSRunningApplication(processIdentifier: pid) {
            bundleID = app.bundleIdentifier
            appName = app.localizedName
        }
    }

    private static func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var out: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &out) == .success ? out : nil
    }

    private static func string(_ element: AXUIElement, _ name: String) -> String? {
        let raw: String?
        switch attribute(element, name) {
        case let s as String: raw = s
        case let n as NSNumber: raw = n.stringValue
        default: raw = nil
        }
        guard let s = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        return s.count > 120 ? String(s.prefix(119)) + "…" : s
    }

    /// The `context` object of POST /agent and /agent/steer; every field is optional.
    var json: [String: Any] {
        var o: [String: Any] = ["pointer": ["x": Int(point.x.rounded()), "y": Int(point.y.rounded())]]
        if let bundleID { o["app"] = bundleID }
        if let appName { o["app_name"] = appName }
        if let windowTitle { o["window_title"] = windowTitle }
        var el: [String: Any] = [:]
        if let role { el["role"] = role }
        if let label { el["label"] = label }
        if let value { el["value"] = value }
        if !el.isEmpty { o["element"] = el }
        return o
    }
}
