import AppKit
import ApplicationServices
import Carbon
import Foundation
import OSDNativeSupport

/// Founder 2026-12-16 exception: background Electron web-area editors (e.g. Monaco in Cursor/VS Code)
/// drop synthetic keyboard events while inactive. Only for Electron apps, briefly activate the target,
/// wait until its window is key (`AXMain`/`AXFocused`), deliver text atomically (pasteboard + Cmd-V,
/// falling back once to window-tagged key events only for unchanged/missing-suffix), verify readback,
/// and immediately restore the previous front app and key window. Never used for any other app class.
enum ElectronFocus {
    static func typeWithBriefFocus(app: ResolvedApp, text: String) throws -> [String: Any] {
        AXHelpers.enableManualAccessibilityIfNeeded(pid: app.pid)
        let preEditable = TextInput.findEditableElement(pid: app.pid, isElectron: true)
        let before = preEditable.map { AXHelpers.str($0, kAXValueAttribute) } ?? ""

        let ms = try withBriefFocus(app: app) {
            let editable = preEditable ?? TextInput.findEditableElement(pid: app.pid, isElectron: true)
            if let el = editable {
                _ = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                usleep(15_000)
            }
            // Primary: atomic paste via saved/restored NSPasteboard + window-tagged Cmd-V (~60 ms).
            try pasteWithSavedClipboard(pid: app.pid, text: text)

            guard let el = editable ?? TextInput.findEditableElement(pid: app.pid, isElectron: true) else {
                throw NativeError.needsFocus("no accessible editable element in Electron app")
            }
            let afterPaste = waitForChange(el, before: before, wanted: text, timeoutMs: 220)
            switch PartialLanding.evaluate(before: before, after: afterPaste, wanted: text) {
            case .complete:
                return
            case .corrupted:
                throw NativeError.needsFocus("partial/corrupted text landed in Electron editor; not resending")
            case .sendSuffix(let suffix):
                try TextInput.sendWindowTaggedText(pid: app.pid, text: suffix, paceUs: 5_000)
                let afterSuffix = waitForChange(el, before: afterPaste, wanted: text, timeoutMs: 220)
                if PartialLanding.evaluate(before: before, after: afterSuffix, wanted: text) != .complete {
                    throw NativeError.needsFocus("Electron editor did not accept remaining suffix")
                }
            case .unchanged:
                // Paste did not land at all (0 chars); try window-tagged key events once.
                try TextInput.sendWindowTaggedText(pid: app.pid, text: text, paceUs: 5_000)
                let afterKeys = waitForChange(el, before: before, wanted: text, timeoutMs: 250)
                if PartialLanding.evaluate(before: before, after: afterKeys, wanted: text) != .complete {
                    throw NativeError.needsFocus("Electron editor did not accept text with brief focus")
                }
            }
        }
        return ["focusTaken": true, "focusMs": ms]
    }

    static func keyWithBriefFocus(app: ResolvedApp, spec: String) throws -> [String: Any] {
        let ms = try withBriefFocus(app: app) {
            try KeyInput.press(pid: app.pid, spec: spec)
            usleep(120_000)
        }
        return ["focusTaken": true, "focusMs": ms]
    }

    private static func pasteWithSavedClipboard(pid: pid_t, text: String) throws {
        try ScopedClipboard.withTemporaryText(text, on: .general) {
            try KeyInput.postKey(pid: pid, keyCode: CGKeyCode(kVK_ANSI_V), flags: .maskCommand, paceUs: 6_000)
            usleep(80_000)
        }
    }

    private static func waitForChange(_ el: AXUIElement, before: String, wanted: String, timeoutMs: Int) -> String {
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000.0)
        var latest = before
        while true {
            latest = AXHelpers.str(el, kAXValueAttribute)
            if PartialLanding.evaluate(before: before, after: latest, wanted: wanted) == .complete {
                return latest
            }
            if Date() >= deadline { return latest }
            usleep(20_000)
        }
    }

    private static func withBriefFocus(app: ResolvedApp, body: () throws -> Void) throws -> Int {
        let prev = NSWorkspace.shared.frontmostApplication
        let prevWin = prev.flatMap { AXHelpers.mainWindowElement(pid: $0.processIdentifier) }
        if prev?.processIdentifier == app.pid {
            try body()
            return 0
        }

        let t0 = Date()
        let targetAX = AXUIElementCreateApplication(app.pid)
        _ = AXUIElementSetAttributeValue(targetAX, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
        DispatchQueue.main.sync { _ = app.runningApp.activate(options: []) }
        let targetWin = AXHelpers.mainWindowElement(pid: app.pid)
        if let targetWin {
            _ = AXUIElementPerformAction(targetWin, "AXRaise" as CFString)
        }

        // Wait until the app is frontmost AND its window is key (AXMain / AXFocused), up to 400 ms.
        let keyDeadline = Date().addingTimeInterval(0.4)
        while Date() < keyDeadline {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.pid {
                let isKey = targetWin.map {
                    AXHelpers.bool($0, kAXMainAttribute) == true || AXHelpers.bool($0, kAXFocusedAttribute) == true
                } ?? (AXHelpers.attr(targetAX, kAXFocusedWindowAttribute) != nil)
                if isKey { break }
            }
            usleep(15_000)
        }

        var bodyError: Error?
        do { try body() } catch { bodyError = error }

        if let prev { restore(prev: prev, prevWindow: prevWin) }
        let elapsedMs = Int(Date().timeIntervalSince(t0) * 1000)
        if let bodyError { throw bodyError }
        return elapsedMs
    }

    private static func restore(prev: NSRunningApplication, prevWindow: AXUIElement?) {
        let prevAX = AXUIElementCreateApplication(prev.processIdentifier)
        for _ in 0..<3 {
            _ = AXUIElementSetAttributeValue(prevAX, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
            DispatchQueue.main.sync { _ = prev.activate(options: []) }
            if let prevWindow { _ = AXUIElementPerformAction(prevWindow, "AXRaise" as CFString) }
            usleep(35_000)
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == prev.processIdentifier { return }
        }
    }
}
