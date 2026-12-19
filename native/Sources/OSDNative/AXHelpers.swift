import ApplicationServices
import Foundation

@_silgen_name("_AXUIElementGetWindow")
private func axGetWindow(_ element: AXUIElement, _ outWindowID: UnsafeMutablePointer<CGWindowID>) -> AXError

enum AXHelpers {
    private static let electronLock = NSLock()
    private static var enabledElectronPIDs: Set<pid_t> = []

    /// Enable Chromium/Electron accessibility tree on demand (`AXManualAccessibility` + `AXEnhancedUserInterface`)
    /// and wait until `AXWebArea` has populated children (Chromium creates an empty AXWebArea before enabling).
    static func enableManualAccessibilityIfNeeded(pid: pid_t) {
        guard AppResolver.isElectron(pid: pid) else { return }
        if electronLock.withLock({ enabledElectronPIDs.contains(pid) }) { return }
        let appEl = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        _ = AXUIElementSetAttributeValue(appEl, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        let deadline = Date().addingTimeInterval(0.8)
        while Date() < deadline {
            if hasPopulatedWebArea(pid: pid) {
                electronLock.withLock { _ = enabledElectronPIDs.insert(pid) }
                return
            }
            usleep(50_000)
        }
    }

    private static func hasPopulatedWebArea(pid: pid_t) -> Bool {
        guard let win = mainWindowElement(pid: pid) else { return false }
        var queue: [(AXUIElement, Int)] = [(win, 0)], visited = 0
        while !queue.isEmpty && visited < 80 {
            let (el, d) = queue.removeFirst(); visited += 1
            if str(el, kAXRoleAttribute) == "AXWebArea" {
                return !children(el).isEmpty
            }
            if d < 12 { queue.append(contentsOf: children(el).map { ($0, d + 1) }) }
        }
        return false
    }

    static func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
        var ref: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(el, name as CFString, &ref)
        guard err == .success, let val = ref else { return nil }
        return val
    }

    static func str(_ el: AXUIElement, _ name: String) -> String {
        guard let v = attr(el, name) else { return "" }
        if let s = v as? String { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return ""
    }

    static func bool(_ el: AXUIElement, _ name: String) -> Bool? {
        guard let v = attr(el, name) else { return nil }
        if let b = v as? Bool { return b }
        if let n = v as? NSNumber { return n.boolValue }
        return nil
    }

    static func children(_ el: AXUIElement) -> [AXUIElement] {
        (attr(el, kAXChildrenAttribute) as? [AXUIElement]) ?? []
    }

    static func actions(_ el: AXUIElement) -> [String] {
        var ref: CFArray?
        guard AXUIElementCopyActionNames(el, &ref) == .success, let arr = ref as? [String] else { return [] }
        return arr
    }

    static func frame(_ el: AXUIElement) -> CGRect? {
        guard let posVal = attr(el, kAXPositionAttribute),
              let sizeVal = attr(el, kAXSizeAttribute),
              CFGetTypeID(posVal) == AXValueGetTypeID(),
              CFGetTypeID(sizeVal) == AXValueGetTypeID() else { return nil }
        var pos = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetValue(posVal as! AXValue, .cgPoint, &pos),
              AXValueGetValue(sizeVal as! AXValue, .cgSize, &size) else { return nil }
        return CGRect(origin: pos, size: size)
    }

    /// CGWindowID of the window `el` sits in (of `el` itself when it is a window), or nil.
    static func windowID(of el: AXUIElement) -> CGWindowID? {
        let win = str(el, kAXRoleAttribute) == (kAXWindowRole as String) ? el : attr(el, kAXWindowAttribute).map { $0 as! AXUIElement }
        var id: CGWindowID = 0
        guard let win, axGetWindow(win, &id) == .success, id != 0 else { return nil }
        return id
    }

    /// CGWindowID of the app's AX main (else focused) window: the window `ax` dumps and typing reaches.
    /// A short messaging timeout keeps a hung app from stalling every caller.
    static func mainWindowID(pid: pid_t) -> CGWindowID? {
        let appEl = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(appEl, 0.25)
        guard let win = attr(appEl, kAXMainWindowAttribute) ?? attr(appEl, kAXFocusedWindowAttribute) else { return nil }
        return windowID(of: win as! AXUIElement)
    }

    static func mainWindowElement(pid: pid_t) -> AXUIElement? {
        let appEl = AXUIElementCreateApplication(pid)
        if let main = attr(appEl, kAXMainWindowAttribute) { return (main as! AXUIElement) }
        if let focused = attr(appEl, kAXFocusedWindowAttribute) { return (focused as! AXUIElement) }
        if let wins = attr(appEl, kAXWindowsAttribute) as? [AXUIElement], let first = wins.first { return first }
        return nil
    }
}
