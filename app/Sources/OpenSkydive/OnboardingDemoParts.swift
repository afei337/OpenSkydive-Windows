// Pieces the onboarding demos are drawn from: a transparent stage, a light app window,
// the two pointers (the system arrow and the agent's companion cursor), a click ripple, a switch, placeholder
// text lines and a small command bar.
import SwiftUI

/// The demo stage: a transparent area the mock windows sit on, straight over the ASCII backdrop (no wallpaper,
/// border or card shadow, so the page stays clean). Children are placed in its own points.
struct DemoStage<Content: View>: View {
    let size: CGSize
    @ViewBuilder let content: Content
    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            content
        }
        .frame(width: size.width, height: size.height)
        .environment(\.colorScheme, .light)
    }
}

/// A light macOS-style window: traffic lights, a title, and its content under the title bar.
struct DemoWindow<Content: View>: View {
    let title: String
    let frame: CGRect
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                ForEach([0xff5f57, 0xfebc2e, 0x28c840] as [UInt32], id: \.self) { Circle().fill(Color(hex: $0)).frame(width: 9, height: 9) }
                Text(title).font(.system(size: 11, weight: .semibold)).foregroundStyle(.black.opacity(0.55)).padding(.leading, 6)
                Spacer()
            }
            .padding(.horizontal, 10)
            .frame(height: 28)
            content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .frame(width: frame.width, height: frame.height)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(white: 0.975)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.black.opacity(0.1)))
        .shadow(color: .black.opacity(0.28), radius: 16, y: 8)
        .position(x: frame.midX, y: frame.midY)
    }
}

/// A pointer whose tip sits on `at`, drawn exactly as on screen: yours is the system arrow (NSCursor.arrow);
/// the agent's is the companion's own glyph (AgentCursorGlyph) in its tag colour, with its name tag.
struct DemoPointer: View {
    enum Kind { case agent, you }
    let kind: Kind
    let at: CGPoint

    var body: some View {
        switch kind {
        case .you:
            let arrow = NSCursor.arrow, size = arrow.image.size
            Image(nsImage: arrow.image)
                .frame(width: size.width, height: size.height)
                .position(x: at.x + size.width / 2 - arrow.hotSpot.x, y: at.y + size.height / 2 - arrow.hotSpot.y)
        case .agent:
            AgentCursorGlyph(agent: "OpenSkydive", accent: CursorCompanion.accentColor(for: "OpenSkydive"))
                .environment(\.colorScheme, Self.systemScheme)
                .frame(width: 210, height: 64, alignment: .topLeading)
                .position(x: at.x + 105 - 9, y: at.y + 32 - 9)
        }
    }

    /// The companion follows the system appearance, not the window's.
    static var systemScheme: ColorScheme {
        NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .dark : .light
    }
}

/// A ring that grows and fades from `at` during the 0.45 s after each time in `clicks`.
struct ClickRipple: View {
    let t: Double
    let clicks: [(Double, CGPoint)]
    var body: some View {
        ForEach(Array(clicks.enumerated()), id: \.offset) { _, click in
            let k = (t - click.0) / 0.45
            if k >= 0 && k <= 1 {
                Circle().strokeBorder(Onb.ember, lineWidth: 2)
                    .frame(width: 10 + 26 * k, height: 10 + 26 * k)
                    .opacity(1 - k)
                    .position(click.1)
            }
        }
    }
}

/// A switch that is `on` from 0 to 1.
struct DemoSwitch: View {
    let on: Double
    var body: some View {
        ZStack(alignment: .leading) {
            Capsule().fill(Color(white: 0.84).mix(Color(hex: 0x2f7cf6), on))
            Circle().fill(.white).shadow(color: .black.opacity(0.2), radius: 1, y: 0.5)
                .frame(width: 15, height: 15).offset(x: 2 + 13 * on)
        }
        .frame(width: 32, height: 19)
    }
}

/// A row of grey bars standing in for text; `grow` from 0 to 1 types the last bar out.
struct SkeletonLines: View {
    let widths: [CGFloat]
    var grow: Double = 1
    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(Array(widths.enumerated()), id: \.offset) { i, w in
                Capsule().fill(Color.black.opacity(0.13))
                    .frame(width: i == widths.count - 1 ? w * grow : w, height: 7)
            }
        }
    }
}

/// The command bar in small: dark glass capsule with the brand ring, its text and a trailing glyph.
/// Listening uses the real bar's pieces, the grey LevelMeter and the colour voice glow along the bottom
/// edge (HUDEffects), fed a simulated voice.
struct DemoBar: View {
    let text: String
    var placeholder = false
    var listening = false
    var t: Double = 0
    var width: CGFloat = 360
    var body: some View {
        HStack(spacing: 10) {
            BrandBadge(size: 22)
            Text(text).font(.system(size: 13, weight: .medium))
                .foregroundStyle(placeholder ? Color.white.opacity(0.45) : .white)
                .lineLimit(1).truncationMode(.head)
            Spacer(minLength: 4)
            if listening {
                LevelMeter(levels: levels).scaleEffect(0.72).frame(height: 20)
            } else {
                Image(systemName: "waveform").font(.system(size: 13, weight: .semibold)).foregroundStyle(.white.opacity(0.8))
            }
        }
        .padding(.horizontal, 12)
        .frame(width: width, height: 40)
        .background(Capsule().fill(Color(white: 0.13, opacity: 0.92)))
        .overlay { if listening { BottomGlow(shape: Capsule(), level: levels.last) } }
        .overlay(Capsule().strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
        .shadow(color: .black.opacity(0.35), radius: 10, y: 4)
        .environment(\.colorScheme, .dark)
    }

    /// A voice's mic levels in SpeechInput's scale (rms × 12, floored at 0.12): syllables that rise and
    /// fall, with short pauses between words.
    private var levels: [CGFloat] {
        (0..<6).map { k in
            let u = t - Double(5 - k) * 0.05
            let syllable = abs(sin(u * 9.0)) * (0.6 + 0.4 * sin(u * 2.3))
            let word = max(0, sin(u * 3.1 + 0.6))
            return CGFloat(0.12 + 0.88 * min(1, 1.3 * syllable * word))
        }
    }
}

extension Color {
    /// This colour moved `k` of the way (0…1) to `other`, in sRGB.
    func mix(_ other: Color, _ k: Double) -> Color {
        let a = NSColor(self).usingColorSpace(.sRGB) ?? .gray, b = NSColor(other).usingColorSpace(.sRGB) ?? .gray
        let f = CGFloat(min(1, max(0, k)))
        return Color(.sRGB, red: Double(a.redComponent + (b.redComponent - a.redComponent) * f),
                     green: Double(a.greenComponent + (b.greenComponent - a.greenComponent) * f),
                     blue: Double(a.blueComponent + (b.blueComponent - a.blueComponent) * f))
    }
}
