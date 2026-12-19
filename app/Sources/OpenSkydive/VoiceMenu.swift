// The Voice capsule at the left of the command bar's status row: a GlassDropdown that picks, with
// checkmarks, the voice input model (Apple on this Mac, Mars Voice in the account's cloud, Doubao streaming ASR
// 2.0 on Volcengine, or a local model downloaded in Settings) and, for Apple, the recognition language. Picking Doubao without
// an App ID and Access Token, or asking for more local models, opens Settings > Voice, where each model
// is set up.
import SwiftUI

struct VoiceMenu: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var settings = AppSettings.shared
    @ObservedObject var local = LocalVoiceModels.shared
    @ObservedObject var mars = MarsVoice.shared
    /// Opens the Settings window (after Settings > Voice is requested).
    var openSettings: () -> Void
    @State private var open = false
    /// Doubao has an App ID and an Access Token in the Keychain; read on appear and when the card opens,
    /// not on every redraw (the row redraws with the level meter).
    @State private var doubaoReady = false

    var body: some View {
        GlassDropdown(isOpen: $open, onRoomNeeded: { model.menu("voice", needsRoom: $0) }) {
            HStack(spacing: Pill.spacing) {
                Image(systemName: LocalVoiceModels.modelID(engine: settings.speechEngine) != nil ? "cpu" : "waveform")
                Text("Voice · \(title)").lineLimit(1)
                PillChevron(open: open).animation(.spring(duration: 0.3), value: open)
            }
        } rows: { dismiss in
            VStack(alignment: .leading, spacing: 0) { rows(dismiss) }
                .padding(6)
                .frame(minWidth: 250, alignment: .leading)
        }
        .onChange(of: model.expanded) { _, e in if !e && open { open = false } }
        .onChange(of: open) { refresh() }
        .onChange(of: settings.doubaoAppID) { refresh() }
        // `--voice-menu-open` opens the card once after launch, for scripted screenshots.
        .onAppear {
            refresh()
            guard CommandLine.arguments.contains("--voice-menu-open") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { open = true }
        }
    }

    @ViewBuilder private func rows(_ dismiss: @escaping () -> Void) -> some View {
        header("Voice input model")
        pick(Text("Apple · on this Mac"), "apple", dismiss)
        GlassMenuRow(title: Text("Mars Voice · cloud"), checked: settings.speechEngine == MarsVoice.engine,
                     detail: mars.available ? Text("Plan credits") : Text("Sign in…")) {
            dismiss()
            if mars.available { settings.speechEngine = MarsVoice.engine } else { SettingsView.request(.account); openSettings() }
        }
        GlassMenuRow(title: Text("Doubao streaming ASR 2.0 · Volcengine"), checked: settings.speechEngine == "doubao",
                     detail: doubaoReady ? nil : Text("Set up…")) {
            dismiss()
            settings.speechEngine = "doubao"
            if !doubaoReady { showVoiceSettings() }
        }
        ForEach(local.installed) { m in
            pick(Text(verbatim: m.displayName), LocalVoiceModels.prefix + m.id, dismiss, detail: Text("Local"))
        }
        GlassMenuRow(title: Text("Download local models…"), checked: false) {
            dismiss()
            showVoiceSettings()
        }
        if settings.speechEngine == "apple" || settings.speechEngine == MarsVoice.engine {
            separator
            header("Language")
            GlassMenuRow(title: Text("Automatic (follow the input source)"), checked: settings.speechLanguage == SpeechLanguage.automatic) {
                dismiss()
                settings.speechLanguage = SpeechLanguage.automatic
            }
            ForEach(languages, id: \.self) { id in
                GlassMenuRow(title: Text(verbatim: Self.languageName(id)), checked: settings.speechLanguage == id) {
                    dismiss()
                    settings.speechLanguage = id
                }
            }
        }
        separator
        GlassMenuRow(title: Text("Voice settings…"), checked: false) {
            dismiss()
            showVoiceSettings()
        }
    }

    private func pick(_ title: Text, _ engine: String, _ dismiss: @escaping () -> Void, detail: Text? = nil) -> some View {
        GlassMenuRow(title: title, checked: settings.speechEngine == engine, detail: detail) {
            dismiss()
            settings.speechEngine = engine
        }
    }

    /// Chinese and English, plus a fixed language picked in Settings if it is another one.
    private var languages: [String] {
        var ids = ["zh-CN", "en-US"]
        let picked = settings.speechLanguage
        if picked != SpeechLanguage.automatic, !ids.contains(picked) { ids.append(picked) }
        return ids
    }

    private func refresh() {
        doubaoReady = DoubaoASR.credentials(appID: settings.doubaoAppID) != nil
        local.refresh()
        mars.refresh()
    }

    private func showVoiceSettings() {
        SettingsView.request(.voice)
        openSettings()
    }

    /// "Apple", "Apple · Chinese (China)", "Doubao 2.0", "Doubao · not set up", a local model's name.
    private var title: String {
        if let id = LocalVoiceModels.modelID(engine: settings.speechEngine) {
            guard let m = local.model(id) else { return local.list == nil ? id : String(ui: "Local · removed") }
            return m.installed ? m.displayName : String(ui: "\(m.displayName) · not downloaded")
        }
        if settings.speechEngine == "doubao" {
            return doubaoReady ? String(ui: "Doubao 2.0") : String(ui: "Doubao · not set up")
        }
        if settings.speechEngine == MarsVoice.engine {
            return mars.available ? String(ui: "Mars Voice") : String(ui: "Mars Voice · sign in")
        }
        guard settings.speechLanguage != SpeechLanguage.automatic else { return "Apple" }
        return "Apple · " + Self.languageName(settings.speechLanguage)
    }

    static func languageName(_ id: String) -> String {
        SpeechLanguage.displayName(Locale(identifier: id))
    }

    private func header(_ title: LocalizedStringKey) -> some View {
        Text(title)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 10)
            .padding(.top, 6)
            .padding(.bottom, 3)
    }

    private var separator: some View {
        Rectangle().fill(Color.white.opacity(0.14)).frame(height: 1).padding(.horizontal, 10).padding(.vertical, 5)
    }
}
