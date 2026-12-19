// Settings > Voice: the Mars Voice card (MarsVoice). Ready with no setup once signed in with a plan; signed out
// it offers Sign in, which opens Settings > Account. Its language is Apple's language setting.
import SwiftUI

extension VoiceLocalSection {
    var marsTraits: Traits { Traits(online: true, accuracy: 5, speed: 5, punctuation: true) }

    var marsCard: some View {
        MarsVoiceCard(section: self, settings: settings, mars: MarsVoice.shared)
    }
}

private struct MarsVoiceCard: View {
    let section: VoiceLocalSection
    @ObservedObject var settings: AppSettings
    @ObservedObject var mars: MarsVoice

    var body: some View {
        section.card(icon: BrandTile(symbol: "waveform.badge.mic"), name: Text("Mars Voice"), highlight: Text("Included with your plan"),
                     engine: mars.available ? MarsVoice.engine : nil,
                     detail: Text("OpenSkydive's cloud model: **streams as you talk** in Chinese and English, **with punctuation**, and knows **your vocabulary**. Audio is sent to the OpenSkydive account server; it uses your plan's credits."),
                     chips: [section.chip("scope", Text("Accuracy"), dots: 5), section.chip("bolt", Text("Speed"), dots: 5),
                             section.chip("globe", Text("Chinese, English")), section.chip("clock", Text("Real-time")), section.chip("cloud", Text("Online"))]) {
            if !mars.available {
                Button { SettingsView.request(.account) } label: { Label(mars.signedIn ? "Choose a plan" : "Sign in", systemImage: "person.crop.circle") }
            }
        } body: {
            if mars.available && settings.speechEngine == MarsVoice.engine {
                Picker("Language", selection: $settings.speechLanguage) {
                    Text("Automatic (follow the input source)").tag(SpeechLanguage.automatic)
                    Divider()
                    ForEach(SpeechLanguage.choices, id: \.id) { Text($0.name).tag($0.id) }
                }
                .frame(maxWidth: 360)
            }
        }
        .onAppear { mars.refresh() }
    }
}
