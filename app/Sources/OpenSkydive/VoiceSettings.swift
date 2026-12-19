// Settings > Voice: first the voice model cards (VoiceLocalSection: local, built-in and online, to
// download, use, set up or delete), then listen on open, the vocabulary and the rewrite.
import SwiftUI

struct VoiceSettingsSection: View {
    @ObservedObject var settings: AppSettings
    @ObservedObject var local = LocalVoiceModels.shared

    var body: some View {
        Group {
        // The models come first: picking one is what this page is for (the command bar's Voice capsule
        // picks among the same ones). Each card holds its own settings (Apple's language, Doubao's keys).
        VoiceLocalSection(settings: settings, local: local)
        Section("Voice") {
            Toggle("Start listening when the command bar opens", isOn: $settings.listenOnOpen)
            VocabularyRow(settings: settings)
            Toggle("Rewrite what I say before sending", isOn: $settings.voiceRewrite)
            Text("The agent's model fixes misheard words against the vocabulary, adds punctuation and drops filler words, in the same call that checks a take is meant for the agent.")
                .font(.caption).foregroundStyle(.secondary)
        }
        }
    }

}
