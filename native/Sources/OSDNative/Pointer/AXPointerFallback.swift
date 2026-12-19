import ApplicationServices
import CoreGraphics
import Foundation

@_silgen_name("_AXUIElementGetWindow")
private func pointerAXGetWindow(_ element: AXUIElement, _ outWindowID: UnsafeMutablePointer<CGWindowID>) -> AXError

/// Timeout-bounded AX geometry hit-testing and actions for background windows (including occluded/off-Space).
enum AXPointerFallback {
    private static let maxNodes = 300
    private static let maxDepth = 16
    private static let deadlineSec: TimeInterval = 0.65

    static func hitTest(pid: pid_t, windowID: CGWindowID, globalPoint: CGPoint) -> AXUIElement? {
        let appEl = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(appEl, 0.4)

        if let el = treeHitTest(appEl: appEl, windowID: windowID, point: globalPoint) {
            return el
        }
        var out: AXUIElement?
        if AXUIElementCopyElementAtPosition(appEl, Float(globalPoint.x), Float(globalPoint.y), &out) == .success,
           let out, axString(out, kAXRoleAttribute) != "AXMenuBar" {
            return out
        }
        return nil
    }

    static func performClick(
        pid: pid_t,
        windowID: CGWindowID,
        globalPoint: CGPoint,
        button: String,
        count: Int
    ) -> Bool {
        guard var cur = hitTest(pid: pid, windowID: windowID, globalPoint: globalPoint) else {
            return false
        }
        let isRight = button.lowercased() == "right"
        let wantAction = isRight ? (kAXShowMenuAction as String) : (kAXPressAction as String)

        for _ in 0..<6 {
            // Never open a menu bar title (MenuGuard): the open menu would block the app.
            if axString(cur, kAXRoleAttribute) == MenuGuard.menuBarItemRole { return false }
            let acts = axActions(cur)
            if acts.contains(wantAction) {
                let clicks = isRight ? 1 : max(1, count)
                for idx in 0..<clicks {
                    if AXUIElementPerformAction(cur, wantAction as CFString) != .success {
                        return idx > 0
                    }
                    if idx + 1 < clicks { usleep(35_000) }
                }
                return true
            }
            if !isRight && acts.contains(kAXConfirmAction as String) {
                return AXUIElementPerformAction(cur, kAXConfirmAction as CFString) == .success
            }
            guard let parent = axParent(cur) else { break }
            cur = parent
        }
        return false
    }

    static func performScroll(
        pid: pid_t,
        windowID: CGWindowID,
        globalPoint: CGPoint,
        direction: String,
        pages: Double
    ) -> Bool {
        guard var cur = hitTest(pid: pid, windowID: windowID, globalPoint: globalPoint) else {
            return false
        }
        let dir = direction.lowercased()
        let isHorizontal = (dir == "left" || dir == "right")
        let isPositive = (dir == "down" || dir == "right")
        let pageAction: String
        switch dir {
        case "up": pageAction = "AXScrollUpByPage"
        case "left": pageAction = "AXScrollLeftByPage"
        case "right": pageAction = "AXScrollRightByPage"
        default: pageAction = "AXScrollDownByPage"
        }

        for _ in 0..<14 {
            if axString(cur, kAXRoleAttribute) == (kAXScrollAreaRole as String) {
                let barAttr = isHorizontal ? kAXHorizontalScrollBarAttribute : kAXVerticalScrollBarAttribute
                if adjustScrollBar(scrollArea: cur, barAttr: barAttr, positive: isPositive, pages: pages) {
                    return true
                }
                if axActions(cur).contains(pageAction) {
                    let reps = max(1, Int(pages.rounded(.up)))
                    var anyOk = false
                    for _ in 0..<reps {
                        if AXUIElementPerformAction(cur, pageAction as CFString) == .success {
                            anyOk = true
                        }
                    }
                    if anyOk { return true }
                }
            }
            guard let parent = axParent(cur) else { break }
            cur = parent
        }
        return false
    }

    private static func adjustScrollBar(
        scrollArea: AXUIElement,
        barAttr: String,
        positive: Bool,
        pages: Double
    ) -> Bool {
        var barRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(scrollArea, barAttr as CFString, &barRef) == .success,
              let barRef, CFGetTypeID(barRef) == AXUIElementGetTypeID() else {
            return false
        }
        let bar = barRef as! AXUIElement
        var valRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(bar, kAXValueAttribute as CFString, &valRef) == .success,
              let num = valRef as? NSNumber else {
            return false
        }
        let step = max(0.05, min(0.95, 0.25 * max(0.2, pages)))
        let next = min(1.0, max(0.0, num.doubleValue + (positive ? step : -step)))
        return AXUIElementSetAttributeValue(bar, kAXValueAttribute as CFString, NSNumber(value: next)) == .success
    }

    private static func treeHitTest(appEl: AXUIElement, windowID: CGWindowID, point: CGPoint) -> AXUIElement? {
        guard let root = findWindow(appEl: appEl, windowID: windowID) else { return nil }
        let deadline = Date().addingTimeInterval(deadlineSec)
        var best: AXUIElement?
        var bestArea = Double.greatestFiniteMagnitude
        var visited = 0

        func walk(_ el: AXUIElement, depth: Int) {
            guard depth < maxDepth, visited < maxNodes, Date() < deadline else { return }
            visited += 1
            if let f = axFrame(el), f.width > 0, f.height > 0 {
                if !f.contains(point) && depth > 0 {
                    let role = axString(el, kAXRoleAttribute)
                    if role != "AXScrollArea" && role != "AXGroup" && role != "AXSplitGroup" && role != "AXWebArea" {
                        return
                    }
                }
                if f.contains(point) {
                    let area = Double(f.width * f.height)
                    if area <= bestArea {
                        bestArea = area
                        best = el
                    }
                }
            }
            var chRef: CFTypeRef?
            if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &chRef) == .success,
               let children = chRef as? [AXUIElement] {
                for c in children.prefix(45) {
                    if visited >= maxNodes || Date() >= deadline { break }
                    walk(c, depth: depth + 1)
                }
            }
        }
        walk(root, depth: 0)
        return best
    }

    private static func findWindow(appEl: AXUIElement, windowID: CGWindowID) -> AXUIElement? {
        var winsRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winsRef) == .success,
           let wins = winsRef as? [AXUIElement] {
            for w in wins {
                var wid: CGWindowID = 0
                if pointerAXGetWindow(w, &wid) == .success, wid == windowID {
                    return w
                }
            }
            if let first = wins.first { return first }
        }
        var mw: CFTypeRef?
        if AXUIElementCopyAttributeValue(appEl, kAXMainWindowAttribute as CFString, &mw) == .success,
           let mw, CFGetTypeID(mw) == AXUIElementGetTypeID() {
            return (mw as! AXUIElement)
        }
        return nil
    }

    private static func axString(_ el: AXUIElement, _ attr: String) -> String {
        var ref: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, attr as CFString, &ref) == .success, let s = ref as? String else {
            return ""
        }
        return s
    }

    private static func axActions(_ el: AXUIElement) -> [String] {
        var arr: CFArray?
        guard AXUIElementCopyActionNames(el, &arr) == .success, let list = arr as? [String] else { return [] }
        return list
    }

    private static func axParent(_ el: AXUIElement) -> AXUIElement? {
        var ref: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, kAXParentAttribute as CFString, &ref) == .success,
              let ref, CFGetTypeID(ref) == AXUIElementGetTypeID() else { return nil }
        return (ref as! AXUIElement)
    }

    private static func axFrame(_ el: AXUIElement) -> CGRect? {
        var posRef: CFTypeRef?
        var sizeRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posRef) == .success,
              AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeRef) == .success,
              let posRef, let sizeRef else { return nil }
        var pt = CGPoint.zero
        var sz = CGSize.zero
        guard AXValueGetValue(posRef as! AXValue, .cgPoint, &pt),
              AXValueGetValue(sizeRef as! AXValue, .cgSize, &sz) else { return nil }
        return CGRect(origin: pt, size: sz)
    }
}
