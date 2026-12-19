// Rows of the Agent menu's card: a checkmark row (GlassMenuRow), optionally with a value and a chevron
// on the right for a row that opens a sub-list, and display names for thinking levels and model ids.
import SwiftUI

/// One row: a checkmark column, the title, an optional value and chevron, and a soft highlight under the pointer.
struct GlassMenuRow: View {
    let title: Text
    let checked: Bool
    var detail: Text? = nil
    var chevron = false
    /// Told when the pointer enters (true) or leaves (false) the row.
    var hovered: (Bool) -> Void = { _ in }
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).opacity(checked ? 1 : 0).frame(width: 13)
                title.font(.system(size: 13, weight: .medium)).lineLimit(1)
                if detail != nil || chevron { Spacer(minLength: 16) }
                if let detail { detail.font(.system(size: 12.5)).foregroundStyle(.secondary).lineLimit(1) }
                if chevron { Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary) }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.white.opacity(hover ? 0.16 : 0)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0; hovered($0) }
    }
}

enum MenuNames {
    /// Display name of a thinking level or a Claude model id; the service sends ids, never displayed text.
    static func label(_ id: String) -> String {
        switch id {
        case "off": return String(ui: "Off")
        case "low": return String(ui: "Low")
        case "medium": return String(ui: "Medium")
        case "high": return String(ui: "High")
        case "xhigh": return String(ui: "Extra high")
        case "max": return String(ui: "Max")
        default: return id.prefix(1).uppercased() + id.dropFirst()
        }
    }
}
