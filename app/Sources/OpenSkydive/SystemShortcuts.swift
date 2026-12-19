// macOS shortcuts that take our keys first: the input-source shortcuts (⌃Space and ⌃⌥Space by
// default) and the action macOS runs on the Fn/🌐 key. Settings shows a conflict and can turn the
// input-source shortcut off for the user.
import AppKit
import Carbon.HIToolbox

enum SystemShortcuts {
    struct Conflict: Equatable {
        let id: Int
        let name: String
    }

    private static let domain = "com.apple.symbolichotkeys" as CFString
    private static let key = "AppleSymbolicHotKeys" as CFString
    /// System shortcuts that macOS enables on a fresh account, with their default key (ASCII, key code,
    /// NSEvent modifier mask). An entry missing from the plist means the default is in force.
    private static let known: [(id: Int, name: String, params: [Int])] = [
        (60, String(ui: "Select the previous input source"), [32, kVK_Space, 262_144]),
        (61, String(ui: "Select next source in Input menu"), [32, kVK_Space, 786_432]),
    ]

    /// The enabled macOS shortcut that uses `combo`, if any.
    static func conflict(with combo: KeyCombo) -> Conflict? {
        let all = CFPreferencesCopyAppValue(key, domain) as? [String: Any] ?? [:]
        for k in known {
            let entry = all[String(k.id)] as? [String: Any]
            let enabled = entry.map { ($0["enabled"] as? NSNumber)?.boolValue ?? false } ?? true
            let value = entry?["value"] as? [String: Any]
            let params = (value?["parameters"] as? [NSNumber])?.map(\.intValue) ?? k.params
            guard enabled, params.count == 3 else { continue }
            if params[1] == Int(combo.keyCode), params[2] == cocoaMask(combo.modifiers) {
                return Conflict(id: k.id, name: k.name)
            }
        }
        return nil
    }

    /// Turns a macOS shortcut off, as unticking it in Keyboard Shortcuts does, and tells the system.
    static func disable(_ conflict: Conflict) {
        var all = CFPreferencesCopyAppValue(key, domain) as? [String: Any] ?? [:]
        let fallback = known.first { $0.id == conflict.id }?.params ?? []
        var entry = all[String(conflict.id)] as? [String: Any]
            ?? ["value": ["parameters": fallback, "type": "standard"] as [String: Any]]
        entry["enabled"] = false
        all[String(conflict.id)] = entry
        CFPreferencesSetAppValue(key, all as CFDictionary, domain)
        CFPreferencesAppSynchronize(domain)
        let apply = Process()
        apply.executableURL = URL(fileURLWithPath:
            "/System/Library/PrivateFrameworks/SystemAdministration.framework/Resources/activateSettings")
        apply.arguments = ["-u"]
        try? apply.run()
        apply.waitUntilExit()
    }

    /// What macOS does when Fn/🌐 is pressed alone: nil when the user never changed it.
    static var fnAction: String? {
        let v = CFPreferencesCopyAppValue("AppleFnUsageType" as CFString, "com.apple.HIToolbox" as CFString)
        switch (v as? NSNumber)?.intValue {
        case 0: return String(ui: "Do Nothing")
        case 1: return String(ui: "Change Input Source")
        case 2: return String(ui: "Show Emoji & Symbols")
        case 3: return String(ui: "Start Dictation")
        default: return nil
        }
    }

    static func openKeyboardSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.Keyboard-Settings.extension") {
            NSWorkspace.shared.open(url)
        }
    }

    /// Carbon modifier flags as the NSEvent mask the symbolic-hotkeys plist stores.
    private static func cocoaMask(_ carbon: UInt32) -> Int {
        var m = 0
        if carbon & UInt32(shiftKey) != 0 { m |= 131_072 }
        if carbon & UInt32(controlKey) != 0 { m |= 262_144 }
        if carbon & UInt32(optionKey) != 0 { m |= 524_288 }
        if carbon & UInt32(cmdKey) != 0 { m |= 1_048_576 }
        return m
    }
}
