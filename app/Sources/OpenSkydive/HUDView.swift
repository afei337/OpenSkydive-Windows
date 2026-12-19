// The command bar: a floating glass capsule with the input, a voice level meter while listening,
// the mic or a stop control, and under it the status row: the voice input model, the agent's model, Settings.
// What the run is doing floats on its own, where the run acts (OutputFloat). A caption over the input says whether the next message steers the
// running task, continues the last one, or starts a new one (⌘N, handled by HUDController).
import AppKit
import SwiftUI

struct HUDView: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var supervisor: ServiceSupervisor
    /// The other tasks acting on the Mac, one row each under the status row (TaskList).
    @ObservedObject var board: TaskBoard
    /// Opens the Settings window (the gear capsule in the status row).
    var openSettings: () -> Void = {}
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 8) {
            bar
            status
            TaskList(board: board)
        }
        // Liquid Glass is drawn by the compositor, so the panel's own pixels under a glass capsule are
        // fully transparent, and macOS passes clicks on such pixels to the window below: without this
        // invisible fill the gear and Agent capsules (and the gaps around them) never get a click.
        .background(Color.black.opacity(0.01))
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onAppear { focused = true }
        .onChange(of: model.focusRequest) { focused = true }
    }

    private var bar: some View {
        HStack(spacing: 12) {
            input
            if model.isListening { LevelMeter(levels: model.levels) }
            controls
        }
        .padding(.leading, 22)
        .padding(.trailing, 8)
        .frame(width: 560, height: 56)
        // Dark grey liquid glass; light text on it whatever the system appearance.
        .darkGlass(in: Capsule())
        .overlay { if model.isListening { VoiceGlow(shape: Capsule(), levels: model.levels) } }
    }

    @ViewBuilder private var input: some View {
        if model.isListening {
            // One line: the field, which shows the take being recognised and takes typing too (a keystroke
            // ends voice mode and keeps what is in the field); between takes, the voice status ("Sent: …",
            // "Checking: …") on the right, vertically centred.
            HStack(spacing: 12) {
                TextField(text: Binding(get: { model.text }, set: { model.typed($0) }),
                          prompt: Text("I'm all ears… or type").foregroundStyle(.primary)) { EmptyView() }
                    .textFieldStyle(.plain)
                    // A take streaming in, or the field taking focus, would leave the heard text selected: the caret goes after it.
                    .onChange(of: model.text) { Self.caretToEnd() }
                    .onChange(of: model.focusRequest) { Self.caretToEnd() }
                    .onAppear { Self.caretToEnd() }
                    .font(.system(size: 17, weight: model.text.isEmpty ? .semibold : .medium))
                    .focused($focused)
                    .onSubmit { model.submit() }
                if model.text.isEmpty {
                    Text(model.listeningLanguage).font(.system(size: 15, weight: .medium)).foregroundStyle(.secondary)
                        .lineLimit(1).truncationMode(.tail)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                if let caption { Text(caption).font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary) }
                TextField(placeholder, text: $model.text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 17, weight: .medium))
                    .focused($focused)
                    .onSubmit { model.submit() }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Puts the field editor's caret after its text, on the next turn of the run loop (after focus selects it all).
    static func caretToEnd() {
        DispatchQueue.main.async {
            guard let editor = (NSApp.keyWindow.map { [$0] } ?? NSApp.windows).lazy.compactMap({ $0.firstResponder as? NSTextView }).first else { return }
            editor.setSelectedRange(NSRange(location: (editor.string as NSString).length, length: 0))
        }
    }

    private var caption: String? {
        switch model.mode {
        case .steer: return String(ui: "Steering the running task")
        case .continueLast: return String(ui: "Continuing the last task · ⌘N for a new one")
        case .fresh: return model.startFresh ? (model.phase == .running ? String(ui: "New task · replaces the running one") : String(ui: "New task")) : nil
        }
    }

    private var placeholder: String {
        switch model.mode {
        case .steer: return String(ui: "Add a correction, or press Esc to stop")
        case .continueLast: return String(ui: "Follow up on the last task")
        case .fresh: return String(ui: "Tell OpenSkydive what to do")
        }
    }

    /// One control at a time. While listening, a stop button ends voice mode and sends the take in
    /// progress (Esc discards it); while a run is going, a stop button ends the run (Fn still speaks a
    /// correction); otherwise the mic.
    @ViewBuilder private var controls: some View {
        if model.isListening {
            stopButton(action: model.toggleListening).help("Stop voice mode (Esc discards what you are saying)")
        } else if model.isBusy {
            stopButton(action: model.stop).help("Stop (Esc)")
        } else {
            Button(action: model.toggleListening) {
                Image(systemName: "waveform")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .frame(width: 38, height: 38)
                    .background(Circle().fill(Color.white.opacity(0.14)))
            }
            .buttonStyle(.plain)
            .help("Voice mode: keeps listening and runs what is meant for OpenSkydive until you stop it")
        }
    }

    private func stopButton(action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack {
                Circle().fill(.white)
                RoundedRectangle(cornerRadius: 3).fill(Color.black.opacity(0.85)).frame(width: 12, height: 12)
            }
            .frame(width: 38, height: 38)
        }
        .buttonStyle(.plain)
    }

    /// Two capsules say which model hears voice input and which one plans for the command bar (the MCP tools'
    /// model and quota are in Settings > Service); the gear capsule opens Settings. The row stays during a run: the output card floats
    /// apart from the bar (OutputFloat).
    private var status: some View {
        HStack(spacing: Pill.gap) {
            // The Voice capsule keeps its full text; the longer Agent name is the one that truncates.
            VoiceMenu(model: model, openSettings: openSettings)
                .help("Click to pick the voice input model. Set each one up in Settings > Voice.")
                .layoutPriority(1)
            if let models = supervisor.health?.models {
                // The Agent capsule stretches to the gear, so every gap in the row is Pill.gap.
                agentCapsule(models)
            } else {
                capsule(statusSymbol, statusText)
                Spacer(minLength: 0)
            }
            settingsCapsule
        }
        .frame(maxWidth: Pill.width)
    }

    private var settingsCapsule: some View {
        Button(action: openSettings) {
            Image(systemName: "gearshape").pillDisc()
        }
        .buttonStyle(.plain)
        .help("Settings")
    }

    @ViewBuilder private func agentCapsule(_ models: ModelStatus) -> some View {
        if let d = supervisor.health?.decider {
            // A Liquid Glass card that grows out of the capsule (NSMenu cannot draw Liquid Glass).
            AgentMenu(model: model, supervisor: supervisor, models: models, decider: d)
                .help("Click to switch the command bar's decision model. Current: \(models.agent?.model ?? "?") (\(models.agent?.provider ?? "?")).")
        } else {
            capsule(models.agentSymbol, String(ui: "Agent · \(models.agentLabel)"), fills: true)
                .help("The command bar's agent plans with \(models.agent?.model ?? "?") (\(models.agent?.provider ?? "?")).")
        }
    }

    /// "claude-code/2.1.348 (opus) · mcp" -> "claude-code (opus) · mcp": the client version only crowds the row.
    static func agentTitle(_ label: String) -> String {
        middleTruncated(label.replacingOccurrences(of: "/[0-9][0-9.]*", with: "", options: .regularExpression), 26)
    }

    static func middleTruncated(_ s: String, _ limit: Int) -> String {
        guard s.count > limit, limit > 2 else { return s }
        let head = (limit - 1) / 2
        return String(s.prefix(head)) + "…" + String(s.suffix(limit - 1 - head))
    }

    /// `fills`: the capsule takes the row's remaining width, its text left-aligned.
    private func capsule(_ symbol: String, _ text: String, fills: Bool = false) -> some View {
        HStack(spacing: Pill.spacing) {
            Image(systemName: symbol)
            Text(text).lineLimit(1).truncationMode(.middle)
                .frame(maxWidth: fills ? .infinity : nil, alignment: .leading)
        }
        .pill()
    }

    private var statusSymbol: String {
        switch model.phase {
        case .running: return "sparkle"
        case .queued: return "tray.and.arrow.down"
        case .failed: return "exclamationmark.triangle"
        case .finished: return "checkmark.circle"
        default:
            if case .down = supervisor.mode { return "bolt.slash" }
            return "cpu"
        }
    }

    private var statusText: String {
        switch model.phase {
        case .running, .queued, .failed, .finished:
            let a = model.activity
            return a.count > 72 ? String(a.prefix(71)) + "…" : a
        default:
            guard let h = supervisor.health else { return supervisor.status }
            return String(ui: "\(h.model ?? "model") · \(h.provider ?? "provider") · ready")
        }
    }
}
