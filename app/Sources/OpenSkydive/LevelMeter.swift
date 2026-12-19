// The command bar's voice meter, at the bar's right end while listening: six grey bars that grow and
// shrink about their vertical centre with the microphone level. Each bar ripples on its own phase, so the
// row moves like a voice, and a low breath keeps it alive while the room is quiet. The middle of the bar
// shows only the recognised text; this meter is the only waveform. It stays one neutral grey: colour is
// only in the listening glow along the bar's bottom edge (HUDEffects).
import SwiftUI

struct LevelMeter: View {
    /// The last few 0...1 mic levels, oldest first (HUDModel.levels: rms × 12, floored at 0.12).
    var levels: [CGFloat]

    /// Light grey on the bar's dark glass, which is dark in either system appearance.
    private static let color = Color.white.opacity(0.62)
    private static let bars = 6
    /// Taller in the middle of the row, like a voice's spectrum.
    private static let profile: [Double] = [0.55, 0.85, 1.0, 0.92, 0.72, 0.5]
    private static let barWidth: CGFloat = 3.5
    private static let minHeight: CGFloat = 4
    private static let maxHeight: CGFloat = 26

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            HStack(alignment: .center, spacing: 3) {
                ForEach(0..<Self.bars, id: \.self) { i in
                    Capsule().fill(Self.color).frame(width: Self.barWidth, height: height(i, t))
                }
            }
        }
        .frame(height: Self.maxHeight)
        .animation(.easeOut(duration: 0.12), value: levels)
        .accessibilityHidden(true)
    }

    /// Bar `i`'s height at time `t`: a quiet breath plus the loudness of its sample, scaled by the row's
    /// profile and a ripple out of phase with its neighbours.
    func height(_ i: Int, _ t: Double) -> CGFloat {
        let sample = levels.isEmpty ? 0.12 : levels[min(levels.count - 1, i * levels.count / Self.bars)]
        let loud = max(0, (Double(sample) - 0.12) / 0.88)
        let ripple = 0.5 + 0.5 * sin(t * 6.0 + Double(i) * 1.1)
        let breath = 0.14 + 0.14 * (0.5 + 0.5 * sin(t * 2.2 + Double(i) * 0.8))
        let v = min(1, breath + loud * Self.profile[i] * (0.7 + 0.3 * ripple))
        return Self.minHeight + (Self.maxHeight - Self.minHeight) * CGFloat(v)
    }
}
