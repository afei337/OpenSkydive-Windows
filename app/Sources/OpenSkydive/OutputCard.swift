// The output card: what the run is doing or how it ended, as wide as the command bar. It floats on its own
// (OutputFloat), under the agent's cursor wherever the run acts, not under the bar.
// A capsule while closed, the whole transcript once opened (OutputFloat grows its panel downward).
// Once the run is over a glass close disc splits off the card's end and the two melt back together on
// close: Mars CRM's search capsule and its close disc (`MarsExpandingSearchField`), at the bar's width.
import AppKit
import SwiftUI

struct OutputCard: View {
    @ObservedObject var model: HUDModel
    /// The closed card's laid-out height for the text it shows: OutputFloat sizes its panel by it, since
    /// `closedHeight` only estimates the wrap (CJK text wraps onto more lines than AppKit measures).
    var onClosedHeight: (String, CGFloat) -> Void = { _, _ in }

    @Namespace private var glass
    /// How far the card's end has pulled off the close disc: 0 over it, 1 apart by the gap.
    @State private var apart: CGFloat = 0
    /// True from the close press until the output goes: the disc is being swallowed.
    @State private var closing = false
    /// When the closed card's text started to type in (TypewriterText); reset by each new text.
    @State private var revealStart = Date()

    /// The close disc: the Settings gear's Pill disc, `gap` apart from the card, which is a Pill capsule
    /// while closed. Card and disc together keep the bar's width.
    static let disc = Pill.height
    static let gap = Pill.gap
    static let width = Pill.width
    /// `MarsExpandingSearchField`: the end pulls off the disc on the island spring and swallows it on a
    /// critically damped one; the output goes `fuse` after the press, once the two are one body.
    static let split = Animation.spring(duration: 0.5, bounce: 0.28)
    static let join = Animation.spring(duration: 0.32, bounce: 0).delay(0.02)
    static let fuse: Double = 0.3
    /// The open transcript's most height; OutputFloat sizes its panel from it.
    static let transcriptHeight: CGFloat = 230
    /// Above and below the closed text, so one line sits centred in a Pill-high capsule.
    static let textInset: CGFloat = 10
    /// The closed card's height for `text`: one Pill row, plus a line for each line it wraps onto. The text's
    /// width leaves room for the close disc, the insets and the symbol.
    static func closedHeight(_ text: String) -> CGFloat {
        let width = Self.width - disc - gap - 2 * Pill.inset - Pill.spacing - 24
        let font = NSFont.systemFont(ofSize: 16, weight: .semibold)
        let rect = (text as NSString).boundingRect(with: NSSize(width: width, height: .greatestFiniteMagnitude),
                                                   options: [.usesLineFragmentOrigin, .usesFontLeading],
                                                   attributes: [.font: font])
        return max(Pill.height, ceil(rect.height) + 2 * textInset)
    }
    /// Without a glass container (before macOS 26) the disc under the card would stack a second material.
    static var morphs: Bool {
        if #available(macOS 26.0, *) { return true }
        return false
    }

    /// A finished, failed or queued run has an output to close; a running one does not.
    private var closable: Bool { model.phase != .running && model.phase != .idle }
    private var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    /// The SF Symbol for the run phase.
    private var symbol: String {
        switch model.phase {
        case .running: return "sparkle"
        case .queued: return "tray.and.arrow.down"
        case .failed: return "exclamationmark.triangle"
        default: return "checkmark.circle"
        }
    }

    /// The transcript, or the activity line alone when nothing was noted (a voice error never starts a run).
    private var lines: [String] { model.transcript.isEmpty ? [model.activity] : model.transcript }

    /// The disc stays mounted under the card's trailing end; the card pulls away from it on `apart`, so
    /// the container draws the liquid neck sideways between them (liquid-morph: never `if closable`).
    var body: some View {
        GlassMorph(spacing: Self.gap) {
            ZStack(alignment: .topTrailing) {
                closeDisc
                card.padding(.trailing, (Self.disc + Self.gap) * apart)
            }
        }
        // The container draws its glass in its own colour scheme: without this it follows a light system
        // appearance, so the card came out lighter than the bar and its text turned black.
        .environment(\.colorScheme, .dark)
        .frame(maxWidth: Self.width, alignment: .leading)
        .onAppear { revealStart = Date(); if closable { split() } }
        .onChange(of: closable) { _, now in
            if now { revealStart = Date(); split() } else if !closing { withAnimation(reduceMotion ? nil : Self.join) { apart = 0 } }
        }
        .onChange(of: model.activity) { revealStart = Date() }
    }

    /// A click on the text opens or closes the transcript. It is a Button: the panel moves by its
    /// background, which swallows plain tap gestures.
    private var card: some View {
        // Closed it is a Pill capsule as wide as its line (at most the bar's width, then the text wraps onto
        // more lines and the card grows down); open, the transcript hangs under a one-line header at the full width.
        let shape = RoundedRectangle(cornerRadius: Pill.height / 2, style: .continuous)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: Pill.spacing) {
                Button { withAnimation(.easeOut(duration: 0.18)) { model.outputOpen.toggle() } } label: {
                    HStack(alignment: .firstTextBaseline, spacing: Pill.spacing) {
                        Image(systemName: symbol)
                        Group {
                            if model.outputOpen {
                                Text(String(ui: "Output")).lineLimit(1)
                            } else {
                                TypewriterText(text: model.activity, start: revealStart)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in
                                        onClosedHeight(model.activity, max(Pill.height, ceil(h) + 2 * Self.textInset))
                                    }
                            }
                        }
                        // Running: light sweeps across the text, left to right (the rainbow is for listening only).
                        .shimmer(model.phase == .running && !model.outputOpen)
                        if model.outputOpen { Spacer(minLength: 0) }
                    }
                    .padding(.vertical, Self.textInset)
                    .frame(minHeight: Pill.height)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(model.outputOpen ? "Collapse the output" : "Expand the output")
                if model.phase == .running {
                    PillChevron(open: model.outputOpen).foregroundStyle(.secondary)
                }
            }
            if model.outputOpen { transcript.padding(.bottom, Pill.inset) }
        }
        .font(Pill.font)
        .padding(.horizontal, Pill.inset)
        .frame(maxWidth: model.outputOpen ? .infinity : nil, alignment: .leading)
        .darkGlass(in: shape)
        .glassID("card", in: glass)
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                        Text(line).font(.system(size: 12)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading).id(i)
                    }
                }
            }
            .frame(maxHeight: Self.transcriptHeight)
            .onChange(of: model.transcript.count) { proxy.scrollTo(model.transcript.count - 1, anchor: .bottom) }
            .onChange(of: model.transcript.last) { proxy.scrollTo(model.transcript.count - 1, anchor: .bottom) }
        }
    }

    /// The cross, 0–1: it grows in as the disc leaves the card and goes at once on the close press.
    private var glyph: CGFloat { closing || !closable ? 0 : min(1, max(0, (apart - 0.3) / 0.5)) }

    private var closeDisc: some View {
        Button(action: close) {
            Image(systemName: "xmark")
                .scaleEffect(0.5 + 0.5 * glyph)
                .opacity(glyph)
                .animation(closing ? .easeOut(duration: 0.12) : nil, value: closing)
                .pillDisc()
                .glassID("close", in: glass)
        }
        .buttonStyle(.plain)
        .opacity(Self.morphs ? 1 : apart)
        .allowsHitTesting(closable && !closing)
        .accessibilityHidden(!closable)
        .help("Close the output")
    }

    private func split() {
        withAnimation(reduceMotion ? nil : Self.split) { apart = 1 }
    }

    /// The disc melts back into the card; once they are one body the output goes and the bar is idle.
    private func close() {
        guard closable, !closing else { return }
        closing = true
        withAnimation(reduceMotion ? nil : Self.join) { apart = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + (reduceMotion ? 0 : Self.fuse)) {
            withAnimation(.easeOut(duration: 0.18)) { model.dismissOutput() }
            closing = false
        }
    }
}
