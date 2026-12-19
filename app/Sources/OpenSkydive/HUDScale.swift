// The command bar's size: one factor for its text and layout together, kept in AppSettings.hudScale.
// It changes from the Settings slider, ⌘- / ⌘= / ⌘0 in the bar, and openskydive://scale, which the
// agents' resize_bar tool sends when the user says "把这个输入框变小一点" (src/agent/bar.js):
//   openskydive://scale?change=smaller|larger[&steps=n]   n 10% steps (1 by default)
//   openskydive://scale?change=reset                       the default size
//   openskydive://scale?percent=90                         an exact size, in percent of the default
import SwiftUI

enum HUDScale {
    static let range: ClosedRange<Double> = 0.7...1.6
    static let step = 0.1

    /// Rounded to whole percent and kept in range.
    static func clamp(_ v: Double) -> Double {
        min(max((v * 100).rounded() / 100, range.lowerBound), range.upperBound)
    }

    static func stepped(_ current: Double, by steps: Int) -> Double { clamp(current + Double(steps) * step) }

    /// The new scale an openskydive://scale link asks for, or nil when it says nothing usable.
    static func target(of url: URL, from current: Double) -> Double? {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        if let p = value("percent").flatMap(Double.init) { return clamp(p / 100) }
        let steps = max(1, value("steps").flatMap(Int.init) ?? 1)
        switch value("change") {
        case "smaller": return stepped(current, by: -steps)
        case "larger": return stepped(current, by: steps)
        case "reset": return 1
        default: return nil
        }
    }
}

/// The scale a panel was last sized for. Its controller sets it just before `setFrame`, so the drawing and the
/// panel always use one factor. Reading AppSettings.hudScale here instead lagged one step: the controllers
/// resize from a @Published sink, which runs before the property changes, and the layout that resize forces
/// evaluated the content with the old factor and used up its refresh, so a 130% bar stayed drawn at 100%
/// (or the reverse) and its ends were cut off by the panel.
@MainActor
final class PanelScale: ObservableObject {
    @Published var value: CGFloat
    init(_ value: Double) { self.value = CGFloat(value) }
    /// Takes the new factor; assigning an equal one would only redraw.
    func set(_ s: Double) { if abs(value - CGFloat(s)) > 0.0001 { value = CGFloat(s) } }
}

/// Lays `content` out at its design size and draws it scaled from the top-left corner, so every font,
/// padding and control changes in proportion. The panel around it is sized by the same factor
/// (HUDController), and clicks follow the scaled drawing.
struct ScaledContent<Content: View>: View {
    @ObservedObject var scale: PanelScale
    @ViewBuilder var content: Content

    var body: some View {
        let s = scale.value
        GeometryReader { geo in
            content
                .frame(width: geo.size.width / s, height: geo.size.height / s)
                .scaleEffect(s, anchor: .topLeading)
        }
    }
}
