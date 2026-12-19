// The onboarding look: the brand ring's warm colours (BrandMark.ringColours) for the stage
// (OnboardingBackdrop), pager dashes, the primary capsule button, the feature rows beside each demo and the demo clock.
import SwiftUI

enum Onb {
    static let size = CGSize(width: 1000, height: 660)
    static let flame = Color(hex: 0xfd3717)
    static let ember = Color(hex: 0xfd6c26)
    static let peach = Color(hex: 0xfdc799)
    static let cream = Color(hex: 0xfce8d4)
    static let secondary = Color.white.opacity(0.62)
    /// The page headline: large, tight and lit from white into peach.
    static let headline = LinearGradient(colors: [.white, cream, peach], startPoint: .leading, endPoint: .trailing)
    static let title = Font.system(size: 44, weight: .bold)
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255, opacity: opacity)
    }
}

/// Smoothstep from 0 at `a` to 1 at `b`.
func ramp(_ t: Double, _ a: Double, _ b: Double) -> Double {
    let x = min(1, max(0, (t - a) / (b - a)))
    return x * x * (3 - 2 * x)
}

/// A point that eases from key to key: each key is (time, point), times ascending.
func track(_ t: Double, _ keys: [(Double, CGPoint)]) -> CGPoint {
    guard var prev = keys.first else { return .zero }
    for key in keys.dropFirst() {
        if t < key.0 {
            let k = ramp(t, prev.0, key.0)
            return CGPoint(x: prev.1.x + (key.1.x - prev.1.x) * k, y: prev.1.y + (key.1.y - prev.1.y) * k)
        }
        prev = key
    }
    return prev.1
}

/// Seconds into a looping demo of `period` seconds that started at `start`.
func loopTime(_ now: Date, since start: Date, period: Double) -> Double {
    max(0, now.timeIntervalSince(start)).truncatingRemainder(dividingBy: period)
}

/// One dash per page; the current one is longer and bright. A click on a dash goes to its page.
struct PagerDashes: View {
    let count: Int
    @Binding var page: Int
    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<count, id: \.self) { i in
                Capsule()
                    .fill(Color.white.opacity(i == page ? 0.95 : 0.28))
                    .frame(width: i == page ? 28 : 18, height: 4)
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                    .onTapGesture { withAnimation(.easeInOut(duration: 0.45)) { page = i } }
            }
        }
        .animation(.spring(duration: 0.35), value: page)
    }
}

/// The page's main action: a warm capsule with a trailing arrow.
struct OnbPrimaryButton: View {
    let title: String
    var wide = false
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Text(title)
                Image(systemName: "arrow.right")
            }
            .font(.system(size: 19, weight: .semibold))
            .foregroundStyle(.white.opacity(enabled ? 1 : 0.55))
            .padding(.horizontal, 32)
            .frame(maxWidth: wide ? .infinity : nil)
            .frame(height: 54)
            .background(Capsule().fill(enabled
                ? AnyShapeStyle(LinearGradient(colors: [Onb.flame, Onb.ember], startPoint: .leading, endPoint: .trailing))
                : AnyShapeStyle(Color.white.opacity(0.1))))
            .overlay(Capsule().strokeBorder(Color.white.opacity(enabled ? 0.28 : 0.12), lineWidth: 1))
            .shadow(color: Onb.flame.opacity(enabled ? 0.4 : 0), radius: 18, y: 6)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .keyboardShortcut(.defaultAction)
    }
}

/// A line beside a demo: its symbol and text, lit while the demo shows it, with a thin bar that fills
/// over the part of the demo it stands for. A click jumps the demo to that part.
struct FeatureRow<Lead: View>: View {
    let title: String
    let active: Bool
    let progress: Double
    @ViewBuilder let lead: Lead
    let action: () -> Void

    var body: some View {
        HStack(spacing: 18) {
            lead.frame(minWidth: 44, alignment: .center)
            Text(title).font(.system(size: 18, weight: .medium)).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .foregroundStyle(active ? Color.white : Onb.secondary)
        .padding(.horizontal, 20)
        .padding(.vertical, 18)
        .background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(active ? 0.09 : 0))
            .animation(.easeInOut(duration: 0.3), value: active))
        .overlay(alignment: .bottomLeading) {
            Capsule().fill(Onb.ember.opacity(0.9))
                .frame(width: active ? max(0, 300 * progress) : 0, height: 2)
                .opacity(active ? 1 : 0)
                .padding(.leading, 20)
                .padding(.bottom, 8)
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: action)
    }
}

/// The top of a demo page, under the pager dashes: the mark, the headline and its subtitle. It sits
/// above the stage's glow so it always reads; the page's action goes bottom right.
struct OnbHeader: View {
    let title: String
    let subtitle: String

    var body: some View {
        HStack(alignment: .center, spacing: 20) {
            BrandBadge(size: 64)
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(Onb.title).tracking(-1.4).foregroundStyle(Onb.headline)
                Text(subtitle).font(.system(size: 15)).foregroundStyle(Onb.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}
