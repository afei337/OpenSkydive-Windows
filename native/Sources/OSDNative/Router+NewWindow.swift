import ApplicationServices
import CoreGraphics
import Foundation
import OSDNativeSupport

// A click that opens a window in a background app: the app often keeps its old main window, so
// the next observe, key or element index would address that one while the new window is on screen
// in front of it. The click records the app's windows; the next request of the app makes the
// window it opened the app's main window (AX, without activating the app), as the user would see it.
extension Router {
    func noteClick(pid: pid_t) {
        let ids = windowSnapshot(pid: pid).normalIDs
        stateLock.withLock { clickedFrom[pid] = ids }
    }

    func adoptOpenedWindow(pid: pid_t) {
        guard let before = stateLock.withLock({ clickedFrom.removeValue(forKey: pid) }) else { return }
        guard let list = CGWindowListCopyWindowInfo([.excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return }
        let after: [WindowCandidate] = list.compactMap { e in
            guard (e[kCGWindowOwnerPID as String] as? pid_t) == pid, (e[kCGWindowLayer as String] as? Int) == 0,
                  let b = e[kCGWindowBounds as String] as? [String: Any], let r = CGRect(dictionaryRepresentation: b as CFDictionary),
                  let n = e[kCGWindowNumber as String] as? UInt32 else { return nil }
            return WindowCandidate(id: n, width: Double(r.width), height: Double(r.height),
                                   title: e[kCGWindowName as String] as? String ?? "", onscreen: (e[kCGWindowIsOnscreen as String] as? Bool) ?? false)
        }
        guard let id = NewWindowPick.opened(before: Set(before.map { UInt32($0) }), after: after) else { return }
        let appEl = AXUIElementCreateApplication(pid)
        guard let wins = AXHelpers.attr(appEl, kAXWindowsAttribute) as? [AXUIElement],
              let win = wins.first(where: { AXHelpers.windowID(of: $0) == CGWindowID(id) }) else { return }
        _ = AXUIElementSetAttributeValue(win, kAXMainAttribute as CFString, kCFBooleanTrue)
    }
}
