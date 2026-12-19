// Settings > General > Shortcuts: the command bar and stop hotkeys, the voice key, and the macOS
// shortcuts that would take those keys first.
import SwiftUI

struct ShortcutSettingsSection: View {
    @ObservedObject var settings: AppSettings
    /// Bumped after a system change, so the conflict checks run again.
    @State private var recheck = 0

    var body: some View {
        Section("Shortcuts") {
            LabeledContent("Open or close the command bar") { HotkeyRecorder(combo: $settings.launcherHotkey) }
            hotkeyWarnings(settings.launcherHotkey)
            LabeledContent("Stop the current task") { HotkeyRecorder(combo: $settings.stopHotkey) }
            hotkeyWarnings(settings.stopHotkey)
            Picker("Voice input key", selection: $settings.voiceKey) {
                ForEach(VoiceKey.allCases) { Text($0.title).tag($0.rawValue) }
            }
            fnWarning
            Text(hint).font(.caption).foregroundStyle(.secondary)
            Button("Restore default shortcuts") { settings.restoreDefaultShortcuts() }
        }
        .id(recheck)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in recheck += 1 }
    }

    private var hint: String {
        let key = VoiceKey(rawValue: settings.voiceKey) ?? .standard
        let voice = key == .off ? String(ui: "The voice key is off; click the waveform in the bar to speak.")
            : String(ui: "Tap \(key.symbol) on its own, anywhere, to open the bar and start talking; tap again to send. Or hold \(key.symbol) while you talk and let go to send.") + " "
                + String(ui: "While a task runs, a tap stops it and opens the bar for a new instruction.")
        return String(ui: "Click a shortcut, then press the new keys (Esc cancels). \(voice) Esc in the bar stops listening, then the task.")
    }

    @ViewBuilder private func hotkeyWarnings(_ combo: KeyCombo) -> some View {
        if let conflict = SystemShortcuts.conflict(with: combo) {
            HStack {
                Label("macOS uses \(combo.display) for “\(conflict.name)”, so OpenSkydive never sees it.",
                      systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange).font(.caption)
                Spacer()
                Button("Turn off in macOS") {
                    SystemShortcuts.disable(conflict)
                    recheck += 1
                    NotificationCenter.default.post(name: AppSettings.hotkeysChanged, object: nil)
                }
            }
        } else if settings.unavailableHotkeys.contains(combo.display) {
            Label("\(combo.display) is taken by another app. Pick another shortcut.", systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(.orange).font(.caption)
        }
    }

    @ViewBuilder private var fnWarning: some View {
        if settings.voiceKey == VoiceKey.fn.rawValue {
            let action = SystemShortcuts.fnAction
            if action != String(ui: "Do Nothing") {
                HStack {
                    Text(action.map { String(ui: "macOS also runs “\($0)” when you press Fn. Set “Press 🌐 key to” to Do Nothing in Keyboard settings.") }
                         ?? String(ui: "If macOS also reacts to Fn (emoji picker, input source, dictation), set “Press 🌐 key to” to Do Nothing in Keyboard settings."))
                        .font(.caption).foregroundStyle(action == nil ? Color.secondary : Color.orange)
                    Spacer()
                    Button("Keyboard Settings…") { SystemShortcuts.openKeyboardSettings() }
                }
            }
        }
    }
}
