// On-screen agent cursors: one click-through small rounded pointer with an agent-name tag per
// active agent. Several agents can operate on screen at once, each moving independently and
// disappearing a few seconds after its last step. The real pointer never moves.
import AppKit
import SwiftUI

@MainActor
final class CursorCompanion {
    private var cursors: [String: AgentCursor] = [:]
    private let idleTimeout: Double = 3.5

    /// Moves or creates the cursor for `id` so its pointer tip lands on `point` (top-left main-screen points).
    func follow(id: String, agent: String, point: CGPoint?, label: String) {
        let cursor = cursors[id] ?? makeCursor(id: id, agent: agent)
        cursor.follow(agent: agent, point: point, idleTimeout: idleTimeout)
    }

    /// Shortens the dismiss timer for one agent's cursor without disturbing other active agents.
    func dismiss(id: String, after seconds: Double) {
        cursors[id]?.dismiss(after: seconds)
    }

    /// For scripted screenshots: one cursor per agent family, plus a second Claude cursor that
    /// shows the fallback colour when a theme colour is already on screen.
    func preview() {
        guard let screen = NSScreen.main else { return }
        let top = (NSScreen.screens.first?.frame.height ?? screen.frame.height) - screen.visibleFrame.maxY
        let agents = ["Claude Code", "DeepSeek", "Codex", "WorkBuddy", "Grok Bot", "Claude Code · plan 2"]
        for (i, agent) in agents.enumerated() {
            let point = CGPoint(x: screen.visibleFrame.midX - 260 + CGFloat(i % 3) * 200, y: top + 200 + CGFloat(i / 3) * 90)
            follow(id: "preview-\(i)", agent: agent, point: point, label: "")
        }
    }

    private func makeCursor(id: String, agent: String) -> AgentCursor {
        let index = cursors.count
        let tint = CursorTint.assign(agent: agent, taken: cursors.values.map(\.tint))
        let cursor = AgentCursor(agent: agent, tint: tint, slot: index) { [weak self] in
            self?.cursors.removeValue(forKey: id)
        }
        cursors[id] = cursor
        return cursor
    }

    /// The agent's colour when it is alone on screen (its theme colour); see CursorTint.
    static func accentColor(for agent: String) -> Color {
        CursorTint.preferred(for: agent).color
    }
}

private final class CursorPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
private final class AgentCursor {
    private let panel: CursorPanel
    private let state: AgentCursorState
    private let slot: Int
    let tint: CursorTint
    private let onDismiss: () -> Void
    private var hideWork: DispatchWorkItem?
    private var cleanupWork: DispatchWorkItem?

    static let glyphSize = NSSize(width: 210, height: 64)
    /// Transparent margin around the glyph so the coloured bottom glow and blur fade-out never clip.
    static let pad: CGFloat = 32
    static let size = NSSize(width: glyphSize.width + pad * 2, height: glyphSize.height + pad * 2)
    /// Pointer tip offset from the panel's top-left corner (matches AgentCursorView layout).
    static let tipOffset = CGPoint(x: pad + 9, y: pad + 9)
    static let disappearDuration: Double = 0.42

    init(agent: String, tint: CursorTint, slot: Int, onDismiss: @escaping () -> Void) {
        let color = tint.color
        self.tint = tint
        let seed = Double(slot) * 1.73 + Double(abs(agent.hashValue % 100)) * 0.0628
        let state = AgentCursorState(agent: agent, accent: color, phaseSeed: seed)
        state.fill = tint.gradient == nil ? nil : tint.fill
        self.state = state
        self.slot = slot
        self.onDismiss = onDismiss
        panel = CursorPanel(contentRect: NSRect(origin: .zero, size: Self.size),
                            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.ignoresMouseEvents = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.contentView = NSHostingView(rootView: LocalizedRoot { AgentCursorView(state: state) })
    }

    func follow(agent: String, point: CGPoint?, idleTimeout: Double) {
        hideWork?.cancel()
        cleanupWork?.cancel()
        state.agent = agent
        let wasVisible = panel.isVisible
        if let point {
            let flippedY = (NSScreen.screens.first?.frame.height ?? 0) - point.y
            move(to: NSPoint(x: point.x, y: flippedY))
        } else if !wasVisible {
            let m = NSEvent.mouseLocation
            let step = CGFloat(slot % 4)
            move(to: NSPoint(x: m.x + 36 + step * 24, y: m.y - 36 - step * 28))
        }
        panel.orderFrontRegardless()
        if !wasVisible {
            // Commit the initial blurred/hidden frame first so SwiftUI animates the appear transition.
            panel.layoutIfNeeded()
            DispatchQueue.main.async { [weak self] in
                guard let self, self.state.presence == .hidden else { return }
                self.state.presence = .visible
            }
        } else if state.presence != .visible {
            state.presence = .visible
        }
        dismiss(after: idleTimeout)
    }

    /// Places the pointer tip on `p` (AppKit bottom-left coordinates).
    private func move(to p: NSPoint) {
        let origin = NSPoint(x: p.x - Self.tipOffset.x, y: p.y - Self.size.height + Self.tipOffset.y)
        let frame = NSRect(origin: origin, size: Self.size)
        if panel.isVisible {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.28
                ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                panel.animator().setFrame(frame, display: true)
            }
        } else {
            panel.setFrame(frame, display: true)
        }
    }

    func dismiss(after seconds: Double) {
        hideWork?.cancel()
        cleanupWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.state.presence = .disappearing
            let finish = DispatchWorkItem { [weak self] in
                guard let self, self.state.presence == .disappearing else { return }
                self.panel.orderOut(nil)
                self.onDismiss()
            }
            self.cleanupWork = finish
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.disappearDuration + 0.04, execute: finish)
        }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }
}

private enum CursorPresence {
    case hidden
    case visible
    case disappearing
}

private final class AgentCursorState: ObservableObject {
    @Published var agent: String
    /// Multi-colour fill (the rainbow tint); nil fills with `accent`.
    var fill: AnyShapeStyle?
    @Published var presence: CursorPresence = .hidden
    let accent: Color
    let phaseSeed: Double

    init(agent: String, accent: Color, phaseSeed: Double) {
        self.agent = agent
        self.accent = accent
        self.phaseSeed = phaseSeed
    }
}

private struct AgentCursorView: View {
    @ObservedObject var state: AgentCursorState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let panelTipAnchor = UnitPoint(x: AgentCursor.tipOffset.x / AgentCursor.size.width,
                                                  y: AgentCursor.tipOffset.y / AgentCursor.size.height)

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduceMotion || state.presence == .hidden)) { ctx in
            let active = !reduceMotion && state.presence != .hidden
            let t = ctx.date.timeIntervalSinceReferenceDate + state.phaseSeed
            let pointerTilt: Double = active ? (sin(t * 2.8) * 3.8 + sin(t * 5.9 + 1.1) * 1.2) : 0
            let glowPulse: Double = active ? (0.90 + 0.14 * sin(t * 2.6)) : 1.0

            AgentCursorGlyph(agent: state.agent, accent: state.accent, fill: state.fill, glowIntensity: glowPulse, pointerTilt: pointerTilt)
                .frame(width: AgentCursor.glyphSize.width, height: AgentCursor.glyphSize.height, alignment: .topLeading)
        }
        .padding(AgentCursor.pad)
        .frame(width: AgentCursor.size.width, height: AgentCursor.size.height, alignment: .topLeading)
        .scaleEffect(presenceScale, anchor: Self.panelTipAnchor)
        .offset(y: presenceOffsetY)
        .blur(radius: presenceBlur)
        .opacity(presenceOpacity)
        .animation(presenceAnimation, value: state.presence)
    }

    private var presenceOpacity: Double {
        state.presence == .visible ? 1 : 0
    }

    private var presenceBlur: CGFloat {
        switch state.presence {
        case .hidden: 9
        case .visible: 0
        case .disappearing: 12
        }
    }

    private var presenceScale: CGFloat {
        guard !reduceMotion else { return 1 }
        return switch state.presence {
        case .hidden: 0.72
        case .visible: 1.0
        case .disappearing: 0.86
        }
    }

    private var presenceOffsetY: CGFloat {
        guard !reduceMotion else { return 0 }
        return switch state.presence {
        case .hidden: 4
        case .visible: 0
        case .disappearing: -3
        }
    }

    private var presenceAnimation: Animation {
        switch state.presence {
        case .visible: .spring(response: 0.34, dampingFraction: 0.78)
        case .disappearing: .easeInOut(duration: AgentCursor.disappearDuration)
        case .hidden: .linear(duration: 0.01)
        }
    }
}
