// The command bar's light: VoiceGlowKit's voice glow (Libraries.dev, vendored in Sources/VoiceGlowKit)
// along the bottom edge, with the configuration tuned in the Libraries.dev Studio kept exactly:
// type .standard, cornerRadius 20, the dark theme's palette. Only listening shows it, driven by the mic
// level; a running task shows a text shimmer instead (TextShimmer).
import SwiftUI
import VoiceGlowKit

struct BottomGlow<S: Shape>: View {
    /// The host's outline. The Studio's cornerRadius 20 stays as tuned; the glow is clipped to this shape
    /// so its square-ish corners never spill past the 56 pt capsule (radius 28).
    var shape: S
    /// 0...1 loudness from SpeechInput (rms × 12, floored at 0.12), or nil for a running task.
    var level: CGFloat?

    var body: some View {
        let level = Self.glowLevel(level)
        VoiceGlowKit.VoiceGlow(
            type: .standard,
            levelProvider: { level },
            cornerRadius: 20
        ) {
            Color.clear
        }
        // The bar is dark grey glass in either system appearance, so the glow uses its dark theme,
        // the look the Studio preview was tuned in.
        .environment(\.colorScheme, .dark)
        .clipShape(shape)
        .allowsHitTesting(false)
    }

    /// VoiceGlowKit's own meter feeds it rms × 15.5 (base gain 5 × sensitivity 3.1); SpeechInput gives
    /// rms × 12 with a 0.12 floor for the level bars. Undo the floor (silence reads 0) and match the gain.
    static func glowLevel(_ level: CGFloat?) -> Double {
        guard let level, level > 0.121 else { return 0 }
        return min(1, Double(level) * 15.5 / 12)
    }
}

/// Listening: the glow follows the mic level.
struct VoiceGlow<S: Shape>: View {
    var shape: S
    var levels: [CGFloat]
    var body: some View { BottomGlow(shape: shape, level: levels.last ?? 0.12) }
}
