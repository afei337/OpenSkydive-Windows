import AppKit
import ApplicationServices
import Carbon
import CoreGraphics
import Foundation

/// Types Unicode text (including Chinese and emoji) into a background app without stealing focus.
/// `\n` and `\t` are dispatched as Return / Tab key events; printable runs prefer AX selected-text
/// insertion when the target element supports it, falling back to CGEvent Unicode key events to pid.
enum TextInput {
    static func type(pid: pid_t, text: String) throws {
        guard AXIsProcessTrusted() else {
            throw NativeError.permission("accessibility")
        }
        guard !text.isEmpty else { return }
        AXHelpers.enableManualAccessibilityIfNeeded(pid: pid)

        let isElectron = AppResolver.isElectron(pid: pid)
        let editable = findEditableElement(pid: pid, isElectron: isElectron)
        if isElectron, let el = editable {
            _ = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }

        // Multi-line AXTextArea accepts full Unicode + newlines + tabs atomically via AXSelectedText
        // even when the app is in the background (where CGEvent Return/Tab may be ignored).
        if let el = editable, isMultiLineEditor(el) {
            if isElectron {
                let before = AXHelpers.str(el, kAXValueAttribute)
                if insertAndVerify(el, text: text, before: before) { return }
                // Inactive Monaco/virtual code editors reject background CGEvent keyboard input;
                // fail fast so ElectronFocus can handle brief focus without wasting seconds.
                if isVirtualCodeEditor(el),
                   NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
                    throw NativeError.needsFocus("inactive Electron editor requires brief focus")
                }
            } else if insertLanded(el, text: text) {
                return
            }
        }

        let beforeVal = editable.map { AXHelpers.str($0, kAXValueAttribute) }
        var run = ""
        for ch in text {
            if ch == "\n" || ch == "\r" {
                if !run.isEmpty { try sendRun(pid: pid, text: run, editable: editable, isElectron: isElectron); run = "" }
                try KeyInput.postKey(pid: pid, keyCode: CGKeyCode(kVK_Return), chars: "\r", charsIgnoring: "\r")
            } else if ch == "\t" {
                if !run.isEmpty { try sendRun(pid: pid, text: run, editable: editable, isElectron: isElectron); run = "" }
                try KeyInput.postKey(pid: pid, keyCode: CGKeyCode(kVK_Tab), chars: "\t", charsIgnoring: "\t")
            } else {
                run.append(ch)
            }
        }
        if !run.isEmpty {
            try sendRun(pid: pid, text: run, editable: editable, isElectron: isElectron)
        }

        // Verify strict readback on Electron apps so we never report ok when text did not land.
        if isElectron {
            guard let el = editable ?? findEditableElement(pid: pid, isElectron: true) else {
                throw NativeError.needsFocus("no accessible editable element in background Electron app")
            }
            if !waitValueContains(el, text: text, before: beforeVal ?? "", timeoutMs: 250) {
                throw NativeError.needsFocus("background Electron web area/editor did not accept text")
            }
        }
    }

    private static func valueMatchesTyped(_ after: String, text: String, before: String) -> Bool {
        guard after != before else { return false }
        let lines = text.split(whereSeparator: \.isNewline).map { String($0) }.filter { !$0.isEmpty }
        if lines.isEmpty { return true }
        return lines.allSatisfy { after.contains($0) }
    }

    static func waitValueContains(_ el: AXUIElement, text: String, before: String, timeoutMs: Int) -> Bool {
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000.0)
        while true {
            let after = AXHelpers.str(el, kAXValueAttribute)
            if valueMatchesTyped(after, text: text, before: before) { return true }
            if Date() >= deadline { return false }
            usleep(25_000)
        }
    }

    private static func isVirtualCodeEditor(_ el: AXUIElement) -> Bool {
        let roleDesc = AXHelpers.str(el, kAXRoleDescriptionAttribute).lowercased()
        let desc = AXHelpers.str(el, kAXDescriptionAttribute).lowercased()
        return roleDesc == "editor" || desc.contains("not accessible")
    }

    private static func insertAndVerify(_ el: AXUIElement, text: String, before: String) -> Bool {
        if setSelectedText(el, text: text) {
            if waitValueContains(el, text: text, before: before, timeoutMs: 250) { return true }
        }
        // Raw AXValue writes on Monaco's hidden <textarea> mutate DOM value without firing JS input
        // events or dirtying the editor model; skip AXValue fallback for virtual code editors.
        if isVirtualCodeEditor(el) { return false }
        var valSettable = DarwinBoolean(false)
        if AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &valSettable) == .success,
           valSettable.boolValue {
            let next = before + text
            if AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, next as CFTypeRef) == .success {
                if waitValueContains(el, text: text, before: before, timeoutMs: 250) { return true }
            }
        }
        return false
    }

    private static func sendRun(pid: pid_t, text: String, editable: AXUIElement?, isElectron: Bool) throws {
        if let el = editable ?? findEditableElement(pid: pid, isElectron: isElectron) {
            if isElectron {
                let before = AXHelpers.str(el, kAXValueAttribute)
                if insertAndVerify(el, text: text, before: before) { return }
            } else if insertLanded(el, text: text) {
                return
            }
        }
        try postUnicodeEvents(pid: pid, text: text)
    }

    private static func isMultiLineEditor(_ el: AXUIElement) -> Bool {
        let role = AXHelpers.str(el, kAXRoleAttribute)
        if role == "AXTextArea" { return true }
        return AXHelpers.str(el, kAXRoleDescriptionAttribute).lowercased() == "editor"
    }

    /// Inserts text through AXSelectedText and reads the value back. Some controls answer success to
    /// the write and ignore it: when the value is readable and did not change within 250 ms, nothing
    /// landed and the caller posts key events instead. A value that changed counts as landed even if
    /// it does not contain the text verbatim (autocorrect, input filters), so text is never typed twice.
    /// Unreadable values (secure fields) and a selection that already equals the text cannot be checked
    /// and are taken at the write's word.
    static func insertLanded(_ el: AXUIElement, text: String, timeoutMs: Int = 250) -> Bool {
        let before = readValue(el)
        let selected = readString(el, kAXSelectedTextAttribute)
        guard setSelectedText(el, text: text) else { return false }
        guard let before, selected != text else { return true }
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000.0)
        while true {
            if let after = readValue(el), after != before { return true }
            if Date() >= deadline { return false }
            usleep(20_000)
        }
    }

    /// The element's value when it has a readable string value, else nil (absent, secure or not text).
    static func readValue(_ el: AXUIElement) -> String? { readString(el, kAXValueAttribute) }

    private static func readString(_ el: AXUIElement, _ attr: String) -> String? {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
        return v as? String
    }

    /// Insert text at the current selection of an editable text control.
    private static func setSelectedText(_ el: AXUIElement, text: String) -> Bool {
        var settable = DarwinBoolean(false)
        if AXUIElementIsAttributeSettable(el, kAXSelectedTextAttribute as CFString, &settable) == .success,
           settable.boolValue {
            return AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute as CFString, text as CFTypeRef) == .success
        }
        return false
    }

    static func findEditableElement(pid: pid_t, isElectron: Bool = false) -> AXUIElement? {
        let appEl = AXUIElementCreateApplication(pid)
        if let focused = AXHelpers.attr(appEl, kAXFocusedUIElementAttribute) {
            let el = focused as! AXUIElement
            if isEditableText(el, allowUnsettable: isElectron) { return el }
        }
        guard let win = AXHelpers.mainWindowElement(pid: pid) else { return nil }
        // A modal sheet (Save, Open, alert) blocks the document behind it: never search behind it.
        let sheets = (AXHelpers.attr(win, "AXSheets") as? [AXUIElement]) ?? []
        let root = sheets.last ?? win
        if let focused = AXHelpers.attr(root, kAXFocusedUIElementAttribute) {
            let el = focused as! AXUIElement
            if isEditableText(el, allowUnsettable: isElectron) { return el }
        }
        let maxNodes = isElectron ? 1500 : 800
        let maxDepth = isElectron ? 32 : 24
        var queue: [(AXUIElement, Int)] = [(root, 0)]
        var visited = 0
        var fallbackEditable: AXUIElement?
        while !queue.isEmpty && visited < maxNodes {
            let (el, d) = queue.removeFirst()
            visited += 1
            let role = AXHelpers.str(el, kAXRoleAttribute)
            if role == "AXWebArea", let webFocused = AXHelpers.attr(el, kAXFocusedUIElementAttribute) {
                let fel = webFocused as! AXUIElement
                if isEditableText(fel, allowUnsettable: isElectron) { return fel }
            }
            if isEditableText(el, allowUnsettable: isElectron) {
                if isMultiLineEditor(el) { return el }
                if fallbackEditable == nil { fallbackEditable = el }
            }
            if d < maxDepth {
                for c in AXHelpers.children(el) { queue.append((c, d + 1)) }
            }
        }
        return fallbackEditable
    }

    private static func isEditableText(_ el: AXUIElement, allowUnsettable: Bool = false) -> Bool {
        let role = AXHelpers.str(el, kAXRoleAttribute)
        let roleDesc = AXHelpers.str(el, kAXRoleDescriptionAttribute).lowercased()
        let isTextRole = role == "AXTextArea" || role == "AXTextField" || role == "AXComboBox" || roleDesc == "editor"
        guard isTextRole else { return false }
        var settable = DarwinBoolean(false)
        if AXUIElementIsAttributeSettable(el, kAXSelectedTextAttribute as CFString, &settable) == .success && settable.boolValue {
            return true
        }
        if AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue {
            return true
        }
        return allowUnsettable && (role == "AXTextArea" || roleDesc == "editor")
    }

    /// Send text via window-tagged KeyInput events (`\n` -> Return, `\t` -> Tab, Unicode intact).
    static func sendWindowTaggedText(pid: pid_t, text: String, paceUs: useconds_t = 4_000) throws {
        for ch in text {
            if ch == "\n" || ch == "\r" {
                try KeyInput.postKey(pid: pid, keyCode: CGKeyCode(kVK_Return), paceUs: paceUs)
            } else if ch == "\t" {
                try KeyInput.postKey(pid: pid, keyCode: CGKeyCode(kVK_Tab), paceUs: paceUs)
            } else {
                let utf16 = Array(String(ch).utf16)
                if ch.isASCII, let (code, shift) = KeyInput.keyCode(for: String(ch)) {
                    let flags: CGEventFlags = shift ? .maskShift : []
                    try KeyInput.postKey(pid: pid, keyCode: code, flags: flags, unicode: utf16, paceUs: paceUs)
                } else {
                    try KeyInput.postKey(pid: pid, keyCode: 0, flags: [], unicode: utf16, paceUs: paceUs)
                }
            }
        }
    }

    /// Post CGEvent keyboard events directly to `pid` carrying UTF-16 payloads.
    /// Single ASCII characters also carry their virtual keycode so keycode-sensitive apps (e.g. Calculator) accept them.
    private static func postUnicodeEvents(pid: pid_t, text: String) throws {
        for ch in text {
            let utf16 = Array(String(ch).utf16)
            if ch.isASCII, let (code, shift) = KeyInput.keyCode(for: String(ch)) {
                let flags: CGEventFlags = shift ? .maskShift : []
                try KeyInput.postKey(pid: pid, keyCode: code, flags: flags, unicode: utf16)
            } else {
                try KeyInput.postKey(pid: pid, keyCode: 0, flags: [], unicode: utf16)
            }
        }
    }
}
