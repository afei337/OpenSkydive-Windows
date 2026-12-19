// Settings > Voice > Voice models: every voice input model as a card, filtered All / Online / Local.
// A card shows the model's name with what it is best for, one line on it, and chips: accuracy and speed
// (dots), size, languages, and where it runs. On the right a Download button (progress and Cancel while
// it runs), Use, or the model's own settings, which open inside the card: Apple's language, Doubao's App
// ID and Access Token. The model in use is highlighted with a checkmark. Local models are sherpa-onnx
// streaming models the service downloads and runs (src/voice); the first download also fetches the runtime.
import AppKit
import SwiftUI

struct VoiceLocalSection: View {
    @ObservedObject var settings: AppSettings
    @ObservedObject var local: LocalVoiceModels
    @State private var filter = Filter.all
    @State private var adding = false
    @State private var doubaoOpen = false
    @State private var token = ""
    @State private var tokenSaved = false

    /// The chip filters above the cards; a card shows when it has the chip's trait.
    enum Filter: CaseIterable, Hashable {
        case all, online, local, api, fast, accurate, punctuation
        var symbol: String {
            switch self {
            case .all: return "square.grid.2x2"
            case .online: return "cloud"
            case .local: return "internaldrive"
            case .api: return "key"
            case .fast: return "bolt"
            case .accurate: return "scope"
            case .punctuation: return "quote.opening"
            }
        }
        var title: LocalizedStringKey {
            switch self {
            case .all: return "All"
            case .online: return "Online"
            case .local: return "Local"
            case .api: return "API key"
            case .fast: return "Fast"
            case .accurate: return "Accurate"
            case .punctuation: return "Punctuation"
            }
        }
    }

    /// What a card is, for the filters: online, needs a key, and its accuracy, speed and punctuation.
    struct Traits { var online = false; var api = false; var accuracy = 0; var speed = 0; var punctuation = false }

    func shows(_ t: Traits) -> Bool {
        switch filter {
        case .all: return true
        case .online: return t.online
        case .local: return !t.online
        case .api: return t.api
        case .fast: return t.speed >= 5
        case .accurate: return t.accuracy >= 5 || (t.accuracy >= 4 && !t.online)
        case .punctuation: return t.punctuation
        }
    }

    private func traits(_ m: LocalVoiceModel) -> Traits { Traits(accuracy: m.accuracy ?? 0, speed: m.speed ?? 0, punctuation: m.punctuation == true) }
    private let appleTraits = Traits(accuracy: 4, speed: 5, punctuation: true)
    private let doubaoTraits = Traits(online: true, api: true, accuracy: 5, speed: 4, punctuation: true)

    private var models: [LocalVoiceModel] { local.list?.models ?? [] }

    var body: some View {
        Section {
            FlowChips(selection: $filter)
            if let problem = local.problem { Text(problem).font(.caption).foregroundStyle(.red) }
        } header: {
            VStack(alignment: .leading, spacing: 4) {
                Text("Voice models").font(.title3.weight(.semibold)).foregroundStyle(.primary)
                Text(filter == .online || filter == .api ? "Online models run in the provider's cloud: strong accuracy, but they need the network and send your audio there."
                     : filter == .local ? "Local models run on this computer: private, and they work offline once downloaded."
                     : "Pick the model that hears you. Local models stay on this computer; online models send audio to their provider.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .textCase(nil)
        }
        // Settings may open before anything else asked for the list, or while the service restarts.
        .onAppear { local.refresh() }
        ForEach(models.filter { $0.recommended == true && shows(traits($0)) }) { localCard($0) }
        if shows(appleTraits) { appleCard }
        if shows(marsTraits) { marsCard }
        if shows(doubaoTraits) { doubaoCard }
        ForEach(models.filter { $0.recommended != true && shows(traits($0)) }) { localCard($0) }
        if filter == .all || filter == .local {
            Section {
                if adding { VoiceModelAddForm(local: local) { adding = false } } else {
                    HStack {
                        Button("Add model…") { adding = true }
                        Button("Add folder…", action: chooseFolder)
                    }
                }
            } footer: {
                footer.font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    // MARK: Cards

    private var appleCard: some View {
        card(icon: BrandTile(symbol: "apple.logo"), name: Text("Apple dictation"), highlight: Text("Built into macOS"), engine: "apple",
             detail: Text("**Streams as you talk** and knows **your vocabulary**; one language per take."),
             chips: [chip("scope", Text("Accuracy"), dots: 4), chip("bolt", Text("Speed"), dots: 5), chip("clock", Text("Real-time")), chip("internaldrive", Text("Local"))]) {
            EmptyView()
        } body: {
            Picker("Language", selection: $settings.speechLanguage) {
                Text("Automatic (follow the input source)").tag(SpeechLanguage.automatic)
                Divider()
                ForEach(SpeechLanguage.choices, id: \.id) { Text($0.name).tag($0.id) }
            }
            .frame(maxWidth: 360)
        }
    }

    private var doubaoCard: some View {
        card(icon: BrandTile(brand: "doubao"),
             name: Text("Doubao streaming ASR 2.0"), highlight: Text("Best for Chinese"), engine: tokenSaved ? "doubao" : nil,
             detail: Text("Volcengine's cloud model: **strong on Chinese, names and mixed speech**. Audio is sent to Volcengine."),
             chips: [chip("scope", Text("Accuracy"), dots: 5), chip("bolt", Text("Speed"), dots: 4), chip("globe", Text("Chinese, English")), chip("clock", Text("Real-time")), chip("cloud", Text("Online"))]) {
            Button { doubaoOpen.toggle() } label: { Label(tokenSaved ? "Settings" : "Set up", systemImage: "gearshape") }
        } body: {
            if doubaoOpen || !tokenSaved && settings.speechEngine == "doubao" {
                TextField("App ID (optional, legacy console)", text: $settings.doubaoAppID)
                HStack {
                    SecureField("API Key or Access Token", text: $token)
                    Button("Save") {
                        DoubaoASR.saveToken(token.trimmingCharacters(in: .whitespacesAndNewlines), appID: settings.doubaoAppID)
                        token = ""
                        refreshToken()
                        if tokenSaved { settings.speechEngine = "doubao"; doubaoOpen = false }
                    }
                    .disabled(token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                Text(tokenSaved ? "Key saved in the Keychain. Speech uses Doubao streaming ASR 2.0 with dual-pass correction and semantic smoothing."
                     : "From the Volcengine speech console: paste an API Key (leave App ID blank), or enter the legacy console's App ID and Access Token. Speech is sent to Volcengine.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .onAppear(perform: refreshToken)
        .onChange(of: settings.doubaoAppID) { refreshToken() }
    }

    private func localCard(_ m: LocalVoiceModel) -> some View {
        let engine = LocalVoiceModels.prefix + m.id
        var chips = [AnyView]()
        if let a = m.accuracy, a > 0 { chips.append(chip("scope", Text("Accuracy"), dots: a)) }
        if let s = m.speed, s > 0 { chips.append(chip("bolt", Text("Speed"), dots: s)) }
        if m.size > 0 { chips.append(chip("shippingbox", Text(verbatim: Self.megabytes(m.size)))) }
        if !m.languages.isEmpty {
            chips.append(chip("globe", Text(verbatim: m.languages.map { AppLanguage.locale.localizedString(forLanguageCode: $0) ?? $0 }.joined(separator: ", "))))
        }
        if m.punctuation == true { chips.append(chip("quote.opening", Text("Punctuation"))) }
        chips.append(m.streaming == false ? chip("text.badge.checkmark", Text("After each pause")) : chip("clock", Text("Real-time")))
        chips.append(chip("internaldrive", m.builtin ? Text("Local") : Text("Added by you")))
        return card(icon: BrandTile(brand: m.brand, symbol: m.builtin ? "waveform" : "folder"),
                    name: Text(verbatim: m.displayName),
                    highlight: m.badge.map { Text(verbatim: localizedLookup($0)) }, engine: m.installed ? engine : nil,
                    detail: Text((try? AttributedString(markdown: m.displayDetail)) ?? AttributedString(m.displayDetail)), chips: chips, error: m.error) {
            if m.downloading {
                ProgressView(value: m.progress).frame(width: 90)
                Button("Cancel") { local.cancel(m.id) }
            } else if !m.installed {
                Button { local.install(m.id) } label: { Label("Download", systemImage: "arrow.down.circle") }
                    .buttonStyle(.borderedProminent)
            }
            if m.installed || !m.builtin {
                Menu {
                    Button(m.builtin ? "Delete" : "Remove", role: .destructive) {
                        if settings.speechEngine == engine { settings.speechEngine = "apple" }
                        local.remove(m.id)
                    }
                } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            }
        } body: { EmptyView() }
    }

    /// One model card. `engine` nil: the model cannot be used yet (not downloaded or not set up).
    func card<Trailing: View, Body: View>(icon: BrandTile, name: Text, highlight: Text?, engine: String?, detail: Text,
                                                  chips: [AnyView], error: String? = nil, @ViewBuilder trailing: () -> Trailing,
                                                  @ViewBuilder body: () -> Body) -> some View {
        let inUse = engine != nil && settings.speechEngine == engine
        return Section {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 12) {
                    icon
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            name.font(.system(size: 14, weight: .semibold))
                            if let highlight {
                                highlight.font(.caption.weight(.semibold)).foregroundStyle(.white)
                                    .padding(.horizontal, 6).padding(.vertical, 1)
                                    .background(Capsule().fill(Color.accentColor))
                            }
                        }
                        detail.font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    if inUse { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.accentColor).font(.system(size: 17)) }
                }
                HStack(alignment: .bottom, spacing: 6) {
                    WrapLayout(spacing: 6) {
                        if inUse { chip("checkmark.circle.fill", Text("In use")) }
                        ForEach(chips.indices, id: \.self) { chips[$0] }
                    }
                    Spacer(minLength: 8)
                    trailing()
                    if let engine, !inUse { Button("Use") { settings.speechEngine = engine } }
                }
                if let error { Text(verbatim: error).font(.caption).foregroundStyle(.red).lineLimit(3) }
                body()
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
            .onTapGesture { if let engine { settings.speechEngine = engine } }
        }
        .listRowBackground(inUse ? Color.accentColor.opacity(0.10) : nil)
    }

    func chip(_ symbol: String, _ label: Text, dots: Int? = nil) -> AnyView {
        AnyView(HStack(spacing: 4) {
            Image(systemName: symbol).imageScale(.small)
            label
            if let dots {
                HStack(spacing: 2) { ForEach(0..<5, id: \.self) { Circle().frame(width: 5, height: 5).opacity($0 < dots ? 0.9 : 0.25) } }
            }
        }
        .font(.caption)
        .padding(.horizontal, 8).padding(.vertical, 3)
        .background(Capsule().fill(Color.secondary.opacity(0.12))))
    }

    // MARK: Helpers

    /// The runtime size only once the service has said it (and only while the runtime is still to download).
    private var footer: Text {
        guard let r = local.list?.runtime, r.size > 0, !r.installed else {
            return Text("Local models recognise speech on this computer, with no account and no network once downloaded. Any sherpa-onnx model works: streaming transducer, paraformer or CTC models, and Whisper, SenseVoice or Parakeet, with their tokens.txt.")
        }
        return Text("Local models recognise speech on this computer, with no account and no network once downloaded. Any sherpa-onnx model works: streaming transducer, paraformer or CTC models, and Whisper, SenseVoice or Parakeet, with their tokens.txt. The first download adds the runtime (\(Self.megabytes(r.size))).")
    }

    private func refreshToken() { tokenSaved = DoubaoASR.readToken(appID: settings.doubaoAppID) != nil }

    /// A folder already on disk: the model is used where it is, never copied or deleted.
    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.message = String(ui: "Choose a folder with a sherpa-onnx streaming model (tokens.txt and .onnx files)")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { _ = await local.add(name: url.lastPathComponent, path: url.path) }
    }

    static func megabytes(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }
}
