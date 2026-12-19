// The working state of a run: a band of light that sweeps across the text from left to right, over
// the text dimmed a little. The rainbow glow (HUDEffects) is only for listening.
import SwiftUI

struct TextShimmer: ViewModifier {
    var active: Bool
    /// Seconds for one pass, left edge to right edge.
    var period: Double = 1.8

    func body(content: Content) -> some View {
        if active {
            // White text dimmed into the dark grey glass, and a white band over it: the bar's glass is dark
            // whatever the system appearance, so both colours are fixed rather than taken from the scheme.
            content
                .foregroundStyle(Color.white.opacity(0.45))
                .overlay {
                    TimelineView(.animation) { ctx in
                        let p = ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period
                        GeometryReader { geo in
                            let band = max(40, geo.size.width * 0.35)
                            LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .white, location: 0.5),
                                                   .init(color: .clear, location: 1)],
                                           startPoint: .leading, endPoint: .trailing)
                                .frame(width: band, height: geo.size.height)
                                // From fully left of the text to fully right of it.
                                .offset(x: -band + p * (geo.size.width + band))
                        }
                    }
                    .mask(content)
                    .allowsHitTesting(false)
                }
        } else {
            content
        }
    }
}

extension View {
    func shimmer(_ active: Bool) -> some View { modifier(TextShimmer(active: active)) }
}
