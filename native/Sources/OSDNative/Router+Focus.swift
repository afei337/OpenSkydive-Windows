import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

// Focus guard for key and text input: notice when the target app took the front and give it back,
// unless the input opened a new window, sheet or panel the user asked for.
extension Router {
    struct WindowSnap {
        let normalIDs: Set<CGWindowID>   // all layer-0 windows (on- or off-screen)
        let panelIDs: Set<CGWindowID>    // on-screen floating panels/sheets (layer > 0)
        let sheets: Int
    }

    func windowSnapshot(pid: pid_t) -> WindowSnap {
        var normalIDs = Set<CGWindowID>()
        var panelIDs = Set<CGWindowID>()
        if let list = CGWindowListCopyWindowInfo([.excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
            for entry in list {
                guard let owner = entry[kCGWindowOwnerPID as String] as? pid_t, owner == pid else { continue }
                guard let bounds = entry[kCGWindowBounds as String] as? [String: Any],
                      let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
                      rect.width > 50, rect.height > 50,
                      let num = entry[kCGWindowNumber as String] as? UInt32 else { continue }
                let layer = (entry[kCGWindowLayer as String] as? Int) ?? 0
                let isOn = (entry[kCGWindowIsOnscreen as String] as? Bool) ?? false
                if layer == 0 {
                    normalIDs.insert(CGWindowID(num))
                } else if isOn && rect.width > 180 && rect.height > 60 {
                    panelIDs.insert(CGWindowID(num))
                }
            }
        }
        var sheets = 0
        if AXIsProcessTrusted(), let win = AXHelpers.mainWindowElement(pid: pid),
           let arr = AXHelpers.attr(win, "AXSheets") as? [AnyObject] {
            sheets = arr.count
        }
        return WindowSnap(normalIDs: normalIDs, panelIDs: panelIDs, sheets: sheets)
    }

    func handleFocusAfterInput(
        prev: NSRunningApplication?, targetPID: pid_t, before: WindowSnap, waitMs: Int, allowNewPanel: Bool
    ) -> [String: Any] {
        guard let prev, prev.processIdentifier != targetPID else { return [:] }
        let deadline = Date().addingTimeInterval(Double(waitMs) / 1000.0)
        var stolen = false
        while true {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == targetPID { stolen = true; break }
            if Date() >= deadline { break }
            usleep(15_000)
        }
        guard stolen else { return [:] }
        if allowNewPanel {
            let remaining = deadline.timeIntervalSinceNow
            if remaining > 0 { usleep(useconds_t(min(remaining, 0.3) * 1_000_000)) }
            let after = windowSnapshot(pid: targetPID)
            let openedNew = !after.normalIDs.subtracting(before.normalIDs).isEmpty
                || !after.panelIDs.subtracting(before.panelIDs).isEmpty
                || after.sheets > before.sheets
            if openedNew {
                return ["frontChanged": true, "frontChangedReason": "target opened a new window, sheet, or panel"]
            }
        }
        let prevAX = AXUIElementCreateApplication(prev.processIdentifier)
        for _ in 0..<2 {
            _ = AXUIElementSetAttributeValue(prevAX, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
            DispatchQueue.main.sync { _ = prev.activate(options: []) }
            usleep(50_000)
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == prev.processIdentifier { break }
        }
        return ["frontChanged": true, "frontChangedReason": "restored previous front app"]
    }
}
