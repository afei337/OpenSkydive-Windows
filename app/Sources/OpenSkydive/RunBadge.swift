// While the bar's run goes on, the bar is put away (in voice mode too) and all that stays at the top of the
// screen is our mark and a talk capsule under it: what the run is thinking or doing, what the user is saying
// while voice mode listens, and a stop control. The result then appears where the run acted (OutputFloat).
// A click on the mark brings the whole bar back, to type a correction.
import AppKit
import Combine
import SwiftUI

/// Clicks reach the buttons at once, with the panel never taking key: typing stays with the frontmost app.
private final class BadgeHost<V: View>: NSHostingView<V> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class BadgePanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class RunBadge {
    private let model: HUDModel
    private let settings: AppSettings
    /// The factor the panel was last sized for; the content draws at it (ScaledContent).
    private let contentScale: PanelScale
    private let panel: BadgePanel
    private let barVisible: () -> Bool
    private var subs = Set<AnyCancellable>()
    /// Mark and a two-line talk capsule, with a margin for the glass edge. Sized a little over
    /// Skydive's (founder 2026-12-17): its mark is about 47 pt and its status capsule about 26 pt tall.
    static let size = NSSize(width: 400, height: 160)

    init(model: HUDModel, settings: AppSettings, openBar: @escaping () -> Void, barVisible: @escaping () -> Bool) {
        self.model = model
        self.settings = settings
        contentScale = PanelScale(settings.hudScale)
        self.barVisible = barVisible
        panel = BadgePanel(contentRect: NSRect(origin: .zero, size: Self.size),
                           styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView], backing: .buffered, defer: false)
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        let view = ScaledContent(scale: contentScale) { RunBadgeView(model: model, openBar: openBar) }
        panel.contentView = BadgeHost(rootView: LocalizedRoot { view })
        // @Published sinks run before the property changes, so they pass the new value on.
        model.$phase.map { $0 == .running }.removeDuplicates().sink { [weak self] running in
            MainActor.assumeIsolated { self?.sync(running: running) }
        }.store(in: &subs)
        model.$isListening.removeDuplicates().sink { [weak self] listening in
            MainActor.assumeIsolated { self?.sync(listening: listening) }
        }.store(in: &subs)
    }

    /// Shows the badge while the bar is away and its run goes on or voice mode still listens; call it whenever
    /// the bar shows or hides.
    func sync(running: Bool? = nil, listening: Bool? = nil) {
        let up = (running ?? (model.phase == .running)) || (listening ?? model.isListening)
        guard up, !barVisible() else { panel.orderOut(nil); return }
        if !panel.isVisible { place() }
        panel.orderFrontRegardless()
    }

    /// Top centre of where the bar opens (HUDPlacement), its top edge on the bar's.
    private func place() {
        contentScale.set(settings.hudScale)
        let s = CGFloat(settings.hudScale)
        let bar = HUDPlacement.frame(for: NSSize(width: HUDController.size.width * s, height: HUDController.size.height * s))
        let size = NSSize(width: (Self.size.width * s).rounded(), height: (Self.size.height * s).rounded())
        panel.setFrame(NSRect(x: bar.midX - size.width / 2, y: bar.maxY - size.height, width: size.width, height: size.height), display: true)
    }
}

private struct RunBadgeView: View {
    @ObservedObject var model: HUDModel
    var openBar: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            Button(action: openBar) {
                Image(nsImage: BrandMark.companionImage(diameter: 128)).resizable().frame(width: 52, height: 52)
                    .background(Circle().fill(Color.black.opacity(0.01)))
            }
            .buttonStyle(.plain)
            .help("Open the command bar")
            capsule
        }
        .padding(.top, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .environment(\.colorScheme, .dark)
    }

    private var capsule: some View {
        HStack(alignment: .center, spacing: 8) {
            if model.isListening {
                LevelMeter(levels: model.levels).scaleEffect(0.7).frame(width: 28, height: 20)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(line).font(.system(size: 14, weight: .semibold))
                    .lineLimit(heard == nil ? 2 : 1).truncationMode(.head)
                    .shimmer(model.phase == .running)
                if let heard {
                    Text(heard).font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                        .lineLimit(1).truncationMode(.head)
                }
            }
            .frame(width: textWidth, alignment: .leading)
            Button(action: stop) {
                ZStack {
                    Circle().fill(.white)
                    RoundedRectangle(cornerRadius: 1.5).fill(Color.black.opacity(0.85)).frame(width: 8, height: 8)
                }
                .frame(width: 22, height: 22)
            }
            .buttonStyle(.plain)
            .help("Stop")
        }
        .padding(.leading, 16).padding(.trailing, 6).padding(.vertical, 6)
        .frame(minHeight: 34)
        .fixedSize(horizontal: false, vertical: true)
        // The compositor draws the glass; this fill keeps the capsule clickable.
        .background(Capsule().fill(Color.black.opacity(0.01)))
        .darkGlass(in: Capsule())
    }

    /// The run's thinking or step while it goes on; with no run, what voice mode hears, or "Listening" between
    /// takes (Skydive's listening capsule).
    private var line: String {
        if model.phase == .running { return model.activity }
        return model.text.isEmpty ? String(ui: "Listening") : model.text
    }

    /// The capsule hugs its text: the longer line's one-line width, at most textMax (longer text wraps to two lines).
    private var textWidth: CGFloat {
        func width(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight) -> CGFloat {
            (s as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: weight)]).width
        }
        let w = max(width(line, 14, .semibold), heard.map { width($0, 12, .medium) } ?? 0)
        return min(max(ceil(w) + 2, 40), Self.textMax)
    }

    private static let textMax: CGFloat = 290

    /// While a run goes on and voice mode hears a correction, that take under the run's line.
    private var heard: String? {
        guard model.phase == .running, model.isListening, !model.text.isEmpty else { return nil }
        return model.text
    }

    /// Stops the run, keeping voice mode on; with no run, ends voice mode and sends the take in progress.
    private func stop() {
        model.phase == .running ? model.stopRun() : model.toggleListening()
    }
}
