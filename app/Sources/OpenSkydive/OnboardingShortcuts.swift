// Onboarding page 3: the keys that call OpenSkydive from any app, read from the user's settings, beside
// a 12-second demo: the launcher opens the command bar, the voice key takes a spoken task, and the stop
// keys halt a running one. Start using OpenSkydive ends onboarding.
import SwiftUI

enum ShortcutScene: Int, CaseIterable, Identifiable {
    case open, voice, stop
    static let length = 4.0
    static let period = 12.0
    var id: Int { rawValue }
    var start: Double { Double(rawValue) * Self.length }
    static func at(_ t: Double) -> ShortcutScene { ShortcutScene(rawValue: min(2, Int(t / length))) ?? .open }
    func progress(_ t: Double) -> Double { min(1, max(0, (t - start) / Self.length)) }

    var title: String {
        switch self {
        case .open: return String(ui: "Open or close the command bar from any app")
        case .voice: return String(ui: "Tap to talk and tap again to send, or hold it while you speak")
        case .stop: return String(ui: "Stop a running task at once")
        }
    }

    /// The keys to show for this scene, one keycap each.
    @MainActor func keys(_ s: AppSettings) -> [String] {
        switch self {
        case .open: return s.launcherHotkey.keycaps
        case .voice: return [(VoiceKey(rawValue: s.voiceKey) ?? .standard).symbol].filter { !$0.isEmpty }
        case .stop: return s.stopHotkey.keycaps
        }
    }
}

extension KeyCombo {
    /// The display split into keycaps: one per modifier symbol, then the key's name.
    var keycaps: [String] {
        let d = display, mods = d.prefix { "⌃⌥⇧⌘".contains($0) }
        return mods.map(String.init) + [String(d.dropFirst(mods.count))]
    }
}

struct ShortcutsPage: View {
    @ObservedObject var settings: AppSettings
    var finish: () -> Void
    @State private var start = Date()

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = loopTime(ctx.date, since: start, period: ShortcutScene.period)
            VStack(spacing: 0) {
                OnbHeader(title: String(ui: "Call it from anywhere"),
                          subtitle: String(ui: "Change these keys any time in Settings › Shortcuts."))
                Spacer(minLength: 20)
                HStack(alignment: .center, spacing: 44) {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(ShortcutScene.allCases) { scene in
                            FeatureRow(title: scene.title, active: ShortcutScene.at(t) == scene, progress: scene.progress(t)) {
                                KeyChip(keys: scene.keys(settings)).fixedSize().frame(width: 104, alignment: .leading)
                            } action: {
                                start = Date().addingTimeInterval(-scene.start)
                            }
                        }
                    }
                    .frame(width: 380)
                    ShortcutDemo(t: t, keys: ShortcutScene.at(t).keys(settings))
                }
                Spacer(minLength: 20)
                HStack {
                    Spacer()
                    OnbPrimaryButton(title: String(ui: "Start using OpenSkydive"), action: finish)
                }
            }
            .padding(.top, 60)
            .padding(.horizontal, 48)
            .padding(.bottom, 36)
        }
    }
}

/// A shortcut written as small keycaps in one rounded chip.
struct KeyChip: View {
    let keys: [String]
    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(keys.enumerated()), id: \.offset) { _, k in
                Text(k).font(.system(size: 12, weight: .semibold, design: .rounded))
                    .padding(.horizontal, 5).frame(minWidth: 20, minHeight: 22)
                    .background(RoundedRectangle(cornerRadius: 5).fill(Color.white.opacity(0.14)))
            }
        }
    }
}

/// The demo, a pure function of the loop time `t` (0…12 s); `keys` are the current scene's keys.
struct ShortcutDemo: View {
    let t: Double
    let keys: [String]
    static let size = CGSize(width: 480, height: 340)

    private var scene: ShortcutScene { .at(t) }
    private var local: Double { t - scene.start }

    var body: some View {
        DemoStage(size: Self.size) {
            DemoWindow(title: String(ui: "Screenshots"), frame: CGRect(x: 40, y: 40, width: 400, height: 190)) {
                HStack(spacing: 10) {
                    ForEach(0..<4, id: \.self) { i in
                        VStack(spacing: 6) {
                            RoundedRectangle(cornerRadius: 6).fill(Color(hex: [0xc9d6ea, 0xe8cfc0, 0xd3e4cf, 0xe4d8ef][i])).frame(height: 70)
                            Capsule().fill(Color.black.opacity(0.12)).frame(width: 54, height: 6)
                        }
                    }
                }
                .padding(16)
            }
            .opacity(0.92)
            bar
            if scene == .stop {
                DemoPointer(kind: .agent, at: agentPointer).opacity(ramp(local, 0, 0.3) * (1 - ramp(local, 1.8, 2.1)))
            }
            HStack(spacing: 8) {
                ForEach(Array(keys.enumerated()), id: \.offset) { i, k in Keycap(label: k, down: down(i)) }
            }
            .position(x: Self.size.width / 2, y: 290)
        }
    }

    /// Whether keycap `i` is held: modifiers go down first, the last key a beat later.
    private func down(_ i: Int) -> Bool {
        let late = i == keys.count - 1 && keys.count > 1 ? 0.2 : 0
        switch scene {
        case .open: return local > 0.6 + late && local < 1.3
        case .voice: return (local > 0.5 && local < 0.75) || (local > 3.0 && local < 3.2)
        case .stop: return local > 1.6 + late && local < 2.3
        }
    }

    @ViewBuilder private var bar: some View {
        let speech = String(ui: "Rename these screenshots by date")
        switch scene {
        case .open:
            DemoBar(text: String(ui: "Ask OpenSkydive…"), placeholder: true, width: 340)
                .scaleEffect(0.9 + 0.1 * ramp(local, 0.9, 1.2))
                .opacity(ramp(local, 0.9, 1.2) * (1 - ramp(local, 3.4, 3.8)))
                .position(x: Self.size.width / 2, y: 150)
        case .voice:
            let typed = Int((Double(speech.count) * ramp(local, 1.2, 2.8)).rounded())
            DemoBar(text: typed == 0 ? String(ui: "I'm all ears…") : String(speech.prefix(typed)),
                    listening: local < 3.1, t: t, width: 340)
                .opacity(ramp(local, 0.7, 1.0) * (1 - ramp(local, 3.4, 3.8)))
                .position(x: Self.size.width / 2, y: 150)
        case .stop:
            let stopped = local > 1.9
            DemoBar(text: stopped ? String(ui: "Stopped") : String(ui: "Renaming screenshots · step 3"), width: 340)
                .opacity(ramp(local, 0, 0.3) * (1 - ramp(local, 3.4, 3.8)))
                .position(x: Self.size.width / 2, y: 150)
        }
    }

    private var agentPointer: CGPoint {
        track(local, [(0, CGPoint(x: 110, y: 120)), (0.8, CGPoint(x: 205, y: 120)), (1.6, CGPoint(x: 300, y: 124)),
                      (2.0, CGPoint(x: 310, y: 126))])
    }
}

/// One keyboard key; it sinks and lights up while held.
struct Keycap: View {
    let label: String
    let down: Bool
    var body: some View {
        Text(label)
            .font(.system(size: 17, weight: .semibold, design: .rounded))
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .frame(minWidth: 52, minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 10).fill(down ? Onb.ember.opacity(0.85) : Color(white: 0.16))
                .shadow(color: down ? Onb.flame.opacity(0.6) : .black.opacity(0.5), radius: down ? 12 : 0, y: down ? 0 : 4))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.white.opacity(down ? 0.5 : 0.18)))
            .offset(y: down ? 3 : 0)
            .environment(\.colorScheme, .dark)
            .animation(.easeOut(duration: 0.08), value: down)
    }
}
