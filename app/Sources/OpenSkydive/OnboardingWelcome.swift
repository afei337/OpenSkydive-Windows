// Onboarding page 1: what OpenSkydive does, beside a 12-second product demo in three parts. A task is
// typed into the command bar; the agent's pointer adds items to a list in a window behind another
// one; meanwhile your own pointer keeps working in the front window. The feature rows follow the demo.
import SwiftUI

enum WelcomeScene: Int, CaseIterable, Identifiable {
    case ask, background, yours
    static let length = 4.0
    static let period = 12.0
    var id: Int { rawValue }
    var start: Double { Double(rawValue) * Self.length }
    static func at(_ t: Double) -> WelcomeScene { WelcomeScene(rawValue: min(2, Int(t / length))) ?? .ask }
    func progress(_ t: Double) -> Double { min(1, max(0, (t - start) / Self.length)) }

    var symbol: String {
        switch self {
        case .ask: return "waveform"
        case .background: return "macwindow.on.rectangle"
        case .yours: return "cursorarrow.rays"
        }
    }

    var title: String {
        switch self {
        case .ask: return String(ui: "Ask in your own words, by voice or by typing")
        case .background: return String(ui: "Works in apps behind your windows")
        case .yours: return String(ui: "Your pointer and keyboard stay yours")
        }
    }
}

struct WelcomePage: View {
    var next: () -> Void
    @State private var start = Date()

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = loopTime(ctx.date, since: start, period: WelcomeScene.period)
            VStack(spacing: 0) {
                OnbHeader(title: String(ui: "Hand it the busywork"),
                          subtitle: String(ui: "Say or type a task. OpenSkydive does it in the apps you already use, while you keep working."))
                Spacer(minLength: 20)
                HStack(alignment: .center, spacing: 44) {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(WelcomeScene.allCases) { scene in
                            FeatureRow(title: scene.title, active: WelcomeScene.at(t) == scene, progress: scene.progress(t)) {
                                Image(systemName: scene.symbol).font(.system(size: 26, weight: .medium))
                            } action: {
                                start = Date().addingTimeInterval(-scene.start)
                            }
                        }
                    }
                    .frame(width: 380)
                    WelcomeDemo(t: t)
                }
                Spacer(minLength: 20)
                HStack {
                    Spacer()
                    OnbPrimaryButton(title: String(ui: "Next"), action: next)
                }
            }
            .padding(.top, 60)
            .padding(.horizontal, 48)
            .padding(.bottom, 36)
        }
    }
}

/// The demo itself, drawn as a pure function of the loop time `t` (0…12 s).
struct WelcomeDemo: View {
    let t: Double
    static let size = CGSize(width: 480, height: 340)
    static let list = CGRect(x: 24, y: 74, width: 240, height: 240)
    static let notes = CGRect(x: 214, y: 112, width: 244, height: 196)
    static let newItem = CGPoint(x: 62, y: 292)
    static func row(_ i: Int) -> CGPoint { CGPoint(x: 120, y: 125 + 30 * CGFloat(i)) }
    /// When each added item appears (the agent clicked New item just before).
    static let adds: [Double] = [4.3, 5.8, 8.5]
    static let clicks = adds.map { ($0 - 0.1, newItem) }

    private var items: [String] {
        [String(ui: "Bread"), String(ui: "Eggs"), String(ui: "Oat milk"),
         String(ui: "Lemons"), String(ui: "Basil")]
    }
    private var task: String { String(ui: "Add oat milk, lemons and basil to my groceries") }
    private var reset: Double { 1 - ramp(t, 11.3, 11.8) }

    var body: some View {
        DemoStage(size: Self.size) {
            DemoWindow(title: String(ui: "Groceries"), frame: Self.list) { listContent }
            DemoWindow(title: String(ui: "Notes"), frame: Self.notes) {
                SkeletonLines(widths: [150, 196, 118, 172], grow: ramp(t, 8.6, 10.6) * reset)
                    .padding(.leading, 18).padding(.top, 14)
            }
            commandBar
            ClickRipple(t: t, clicks: Self.clicks)
            DemoPointer(kind: .you, at: yourPointer)
            DemoPointer(kind: .agent, at: agentPointer)
                .opacity(ramp(t, 3.2, 3.6) * (1 - ramp(t, 10.8, 11.3)))
        }
    }

    private var listContent: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(0..<items.count, id: \.self) { i in
                let shown = i < 2 ? 1 : ramp(t, Self.adds[i - 2], Self.adds[i - 2] + 0.25) * reset
                let typed = i < 2 ? 1 : ramp(t, Self.adds[i - 2] + 0.1, Self.adds[i - 2] + 0.7)
                HStack(spacing: 8) {
                    Circle().strokeBorder(Color.black.opacity(0.3), lineWidth: 1.2).frame(width: 14, height: 14)
                    Text(String(items[i].prefix(Int((Double(items[i].count) * typed).rounded()))))
                        .font(.system(size: 13)).foregroundStyle(.black.opacity(0.85))
                    Spacer()
                }
                .frame(height: 30)
                .opacity(shown)
                .offset(y: (1 - shown) * 6)
            }
            Spacer(minLength: 0)
            HStack(spacing: 5) {
                Image(systemName: "plus").font(.system(size: 11, weight: .bold))
                Text("New item").font(.system(size: 12, weight: .medium))
            }
            .foregroundStyle(Color(hex: 0xd2541c))
            .frame(height: 28)
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 8)
    }

    @ViewBuilder private var commandBar: some View {
        let shown = ramp(t, 0.1, 0.5) * (1 - ramp(t, 3.0, 3.3))
        let typed = Int((Double(task.count) * ramp(t, 0.6, 2.8)).rounded())
        DemoBar(text: typed == 0 ? String(ui: "Ask OpenSkydive…") : String(task.prefix(typed)), placeholder: typed == 0)
            .scaleEffect(0.9 + 0.1 * shown)
            .opacity(shown)
            .position(x: Self.size.width / 2, y: 38)
        let status = ramp(t, 3.1, 3.4) * (1 - ramp(t, 11.2, 11.6))
        let done = t >= 10
        HStack(spacing: 8) {
            if done {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color(hex: 0x4cd964))
            } else {
                Circle().fill(Onb.ember).frame(width: 7, height: 7).opacity(0.5 + 0.5 * sin(t * 6))
            }
            Text(done ? String(ui: "Done · 3 items added") : String(ui: "Adding to Groceries…"))
        }
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(.white)
        .padding(.horizontal, 14)
        .frame(height: 30)
        .background(Capsule().fill(Color(white: 0.13, opacity: 0.92)))
        .overlay(Capsule().strokeBorder(Color.white.opacity(0.16)))
        .environment(\.colorScheme, .dark)
        .opacity(status)
        .position(x: Self.size.width / 2, y: 38)
    }

    private var agentPointer: CGPoint {
        let n = Self.newItem
        return track(t, [(3.2, CGPoint(x: 250, y: 44)), (4.1, n), (4.4, n), (5.0, Self.row(2)), (5.6, n), (5.9, n),
                         (6.5, Self.row(3)), (8.2, n), (8.6, n), (9.3, Self.row(4)), (11, Self.row(4))])
    }

    private var yourPointer: CGPoint {
        let drift = CGPoint(x: 380 + 4 * sin(t * 1.3), y: 250 + 3 * cos(t * 1.1))
        return track(t, [(0, drift), (8.0, drift), (8.8, CGPoint(x: 300, y: 172)), (9.6, CGPoint(x: 420, y: 160)),
                         (10.4, CGPoint(x: 345, y: 214)), (11.6, drift)])
    }
}
