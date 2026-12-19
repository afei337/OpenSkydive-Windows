// App-only preferences (UserDefaults). Model, speed and custom instructions live in the service's
// config.json instead (ConfigFile), because the service and the agent loop read them too.
import AppKit
import Carbon.HIToolbox

@MainActor
final class AppSettings: ObservableObject {
    static let shared = AppSettings()
    static let hotkeysChanged = Notification.Name("OpenSkydiveHotkeysChanged")
    private let d = UserDefaults.standard

    /// Ctrl+Space. macOS binds it to "Select the previous input source" by default; that system
    /// shortcut must be off for this one to fire (Settings says so).
    static let defaultLauncher = KeyCombo(keyCode: UInt32(kVK_Space), modifiers: UInt32(controlKey))
    /// Ctrl+Option+Escape.
    static let defaultStop = KeyCombo(keyCode: UInt32(kVK_Escape), modifiers: UInt32(controlKey | optionKey))

    @Published var launcherHotkey: KeyCombo { didSet { save(launcherHotkey, "launcherHotkey"); hotkeysDidChange() } }
    @Published var stopHotkey: KeyCombo { didSet { save(stopHotkey, "stopHotkey"); hotkeysDidChange() } }
    /// The key tapped or held alone for voice input: a VoiceKey raw value, left Control by default.
    @Published var voiceKey: String { didSet { d.set(voiceKey, forKey: "voiceKey"); hotkeysDidChange() } }
    /// Displays of hotkeys that macOS refused to register (another app holds them). Not stored.
    @Published var unavailableHotkeys: Set<String> = []
    @Published var listenOnOpen: Bool { didSet { d.set(listenOnOpen, forKey: "listenOnOpen") } }
    /// Voice input language: a locale identifier such as "zh-CN", or "" (SpeechLanguage.automatic).
    @Published var speechLanguage: String { didSet { d.set(speechLanguage, forKey: "speechLanguage") } }
    /// Voice engine: "apple" (on-device Speech framework, the default) or "doubao" (Volcengine Doubao streaming ASR).
    @Published var speechEngine: String { didSet { d.set(speechEngine, forKey: "speechEngine") } }
    /// Volcengine speech App ID; its Access Token is in the Keychain (DoubaoASR).
    @Published var doubaoAppID: String { didSet { d.set(doubaoAppID, forKey: "doubaoAppID") } }
    /// The user's voice vocabulary (Vocabulary): comma- or newline-separated terms and "heard => meant" fixes.
    @Published var vocabulary: String { didSet { d.set(vocabulary, forKey: "voiceVocabulary") } }
    /// Voice takes are rewritten (recognition errors fixed, fillers dropped) in the intent check's model call.
    @Published var voiceRewrite: Bool { didSet { d.set(voiceRewrite, forKey: "voiceRewrite") } }
    /// Reserved: the executor moves no visible pointer today; kept for a future native backend.
    @Published var mouseSpeed: Double { didSet { d.set(mouseSpeed, forKey: "mouseSpeed") } }
    @Published var onboardingDone: Bool { didSet { d.set(onboardingDone, forKey: "onboardingDone") } }
    /// Show the app in the Dock and the app switcher (default), or run from the menu bar only.
    @Published var showInDock: Bool { didSet { d.set(showInDock, forKey: "showInDock"); applyDockPolicy() } }
    /// The command bar's size, text and layout together: 1 is the design size (HUDScale.range).
    @Published var hudScale: Double { didSet { d.set(hudScale, forKey: "hudScale") } }

    /// Port of the service. OPENSKYDIVE_PORT wins, then the stored value, then 18790.
    var servicePort: Int {
        if let env = ProcessInfo.processInfo.environment["OPENSKYDIVE_PORT"], let p = Int(env) { return p }
        let stored = d.integer(forKey: "servicePort")
        return stored > 0 ? stored : 18790
    }

    private init() {
        launcherHotkey = Self.load("launcherHotkey") ?? Self.defaultLauncher
        stopHotkey = Self.load("stopHotkey") ?? Self.defaultStop
        voiceKey = d.string(forKey: "voiceKey") ?? VoiceKey.standard.rawValue
        // On unless the user turned it off: the bar opens listening, with the field ready for typing too.
        listenOnOpen = d.object(forKey: "listenOnOpen") as? Bool ?? true
        speechLanguage = d.string(forKey: "speechLanguage") ?? SpeechLanguage.automatic
        speechEngine = d.string(forKey: "speechEngine") ?? "apple"
        doubaoAppID = d.string(forKey: "doubaoAppID") ?? ""
        // "doubaoHotwords" is the vocabulary's key from when only Doubao took hotwords.
        vocabulary = d.string(forKey: "voiceVocabulary") ?? d.string(forKey: "doubaoHotwords") ?? ""
        voiceRewrite = d.object(forKey: "voiceRewrite") as? Bool ?? true
        mouseSpeed = d.object(forKey: "mouseSpeed") as? Double ?? 1.0
        onboardingDone = d.bool(forKey: "onboardingDone")
        showInDock = d.object(forKey: "showInDock") as? Bool ?? true
        // double(forKey:) also reads a launch argument (`-hudScale 0.7`), which arrives as a string.
        hudScale = HUDScale.clamp(d.object(forKey: "hudScale") == nil ? 1 : d.double(forKey: "hudScale"))
    }

    /// Regular apps get a Dock tile; accessory apps live in the menu bar only.
    func applyDockPolicy() {
        NSApp.setActivationPolicy(showInDock ? .regular : .accessory)
    }

    func restoreDefaultShortcuts() {
        launcherHotkey = Self.defaultLauncher
        stopHotkey = Self.defaultStop
        voiceKey = VoiceKey.standard.rawValue
    }

    private func hotkeysDidChange() { NotificationCenter.default.post(name: Self.hotkeysChanged, object: nil) }

    private func save(_ combo: KeyCombo, _ key: String) {
        d.set(try? JSONEncoder().encode(combo), forKey: key)
    }

    private static func load(_ key: String) -> KeyCombo? {
        guard let data = UserDefaults.standard.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(KeyCombo.self, from: data)
    }
}

/// A global hotkey: a virtual key code plus Carbon modifier flags.
struct KeyCombo: Codable, Equatable {
    var keyCode: UInt32
    var modifiers: UInt32

    var display: String {
        var s = ""
        if modifiers & UInt32(controlKey) != 0 { s += "⌃" }
        if modifiers & UInt32(optionKey) != 0 { s += "⌥" }
        if modifiers & UInt32(shiftKey) != 0 { s += "⇧" }
        if modifiers & UInt32(cmdKey) != 0 { s += "⌘" }
        return s + Self.keyName(keyCode)
    }

    static func keyName(_ code: UInt32) -> String {
        switch Int(code) {
        case kVK_Space: return "Space"
        case kVK_Escape: return "Esc"
        case kVK_Return: return "↩"
        case kVK_Tab: return "⇥"
        case kVK_Delete: return "⌫"
        default: break
        }
        let names: [Int: String] = [
            kVK_ANSI_A: "A", kVK_ANSI_B: "B", kVK_ANSI_C: "C", kVK_ANSI_D: "D", kVK_ANSI_E: "E", kVK_ANSI_F: "F",
            kVK_ANSI_G: "G", kVK_ANSI_H: "H", kVK_ANSI_I: "I", kVK_ANSI_J: "J", kVK_ANSI_K: "K", kVK_ANSI_L: "L",
            kVK_ANSI_M: "M", kVK_ANSI_N: "N", kVK_ANSI_O: "O", kVK_ANSI_P: "P", kVK_ANSI_Q: "Q", kVK_ANSI_R: "R",
            kVK_ANSI_S: "S", kVK_ANSI_T: "T", kVK_ANSI_U: "U", kVK_ANSI_V: "V", kVK_ANSI_W: "W", kVK_ANSI_X: "X",
            kVK_ANSI_Y: "Y", kVK_ANSI_Z: "Z", kVK_ANSI_0: "0", kVK_ANSI_1: "1", kVK_ANSI_2: "2", kVK_ANSI_3: "3",
            kVK_ANSI_4: "4", kVK_ANSI_5: "5", kVK_ANSI_6: "6", kVK_ANSI_7: "7", kVK_ANSI_8: "8", kVK_ANSI_9: "9",
            kVK_ANSI_Period: ".", kVK_ANSI_Comma: ",", kVK_ANSI_Slash: "/", kVK_ANSI_Semicolon: ";",
            kVK_F1: "F1", kVK_F2: "F2", kVK_F3: "F3", kVK_F4: "F4", kVK_F5: "F5", kVK_F6: "F6",
            kVK_F7: "F7", kVK_F8: "F8", kVK_F9: "F9", kVK_F10: "F10", kVK_F11: "F11", kVK_F12: "F12",
        ]
        return names[Int(code)] ?? "#\(code)"
    }
}
