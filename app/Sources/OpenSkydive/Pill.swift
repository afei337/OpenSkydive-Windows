// The command bar's one capsule style. Everything under the bar uses it: the status row (MCP, Agent and
// the Settings gear), the output card and its close disc, and the task rows. Every size is a multiple of 8.
import SwiftUI

enum Pill {
    /// A capsule's height, and the diameter of a round control beside it.
    static let height: CGFloat = 40
    /// Between two capsules in a row, and between two rows.
    static let gap: CGFloat = 8
    /// From a capsule's rounded end to its content.
    static let inset: CGFloat = 16
    /// Between the symbol, the text and a trailing chevron inside a capsule.
    static let spacing: CGFloat = 8
    /// The bar and every row under it are this wide at most.
    static let width: CGFloat = 560
    /// The one type for every capsule label and glyph.
    static let font = Font.system(size: 16, weight: .semibold)
}

extension View {
    /// A capsule label: the pill's inset and height on dark glass.
    func pill() -> some View {
        self.font(Pill.font)
            .padding(.horizontal, Pill.inset)
            .frame(height: Pill.height)
            .contentShape(Capsule())
            .darkGlass(in: Capsule())
    }

    /// A round control as tall as a capsule (the gear, the output's close).
    func pillDisc() -> some View {
        self.font(Pill.font)
            .frame(width: Pill.height, height: Pill.height)
            .contentShape(Circle())
            .darkGlass(in: Circle())
    }
}

/// The down chevron of a capsule that opens something: the pill type, one step smaller.
struct PillChevron: View {
    var open: Bool
    var body: some View {
        Image(systemName: "chevron.down")
            .font(Pill.font)
            .imageScale(.small)
            .rotationEffect(.degrees(open ? 180 : 0))
    }
}
