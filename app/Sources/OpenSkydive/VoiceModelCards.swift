// Pieces of Settings > Voice > Voice models (VoiceLocalSection): the chip filters, wrapped over as many
// lines as they need, the selected one outlined in the accent colour; the white rounded tile on each card
// with the model maker's official mark (app/Resources/Brands, see NOTICE.md) or Apple's; and the "Add
// model" form.
import AppKit
import SwiftUI

/// A row of filter chips, symbol first; the selected chip has an accent outline.
struct FlowChips: View {
    @Binding var selection: VoiceLocalSection.Filter

    var body: some View {
        WrapLayout(spacing: 8) {
            ForEach(VoiceLocalSection.Filter.allCases, id: \.self) { f in
                let on = f == selection
                Button { selection = f } label: {
                    Label(f.title, systemImage: f.symbol)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(on ? Color.accentColor : .primary)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Capsule().fill(on ? Color.accentColor.opacity(0.12) : Color.secondary.opacity(0.08)))
                        .overlay(Capsule().strokeBorder(on ? Color.accentColor : Color.secondary.opacity(0.25), lineWidth: on ? 1.5 : 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 2)
    }
}

/// Lays its children out left to right and starts a new line when the next one does not fit.
struct WrapLayout: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews)
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows = [Row()]
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(.unspecified)
            if !rows[rows.count - 1].items.isEmpty, rows[rows.count - 1].width + spacing + size.width > width { rows.append(Row()) }
            var r = rows[rows.count - 1]
            r.width += (r.items.isEmpty ? 0 : spacing) + size.width
            r.height = max(r.height, size.height)
            r.items.append(i)
            rows[rows.count - 1] = r
        }
        return rows
    }
}

/// The white rounded tile at the left of a model card: the maker's mark from the app's Brands
/// resources, or an SF Symbol (Apple's logo, a folder for a model the user added).
struct BrandTile: View {
    var brand: String? = nil
    var symbol: String? = nil

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 11, style: .continuous).fill(.white)
            if let image = brand.flatMap(Self.image) {
                Image(nsImage: image).resizable().interpolation(.high).scaledToFit().padding(5)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            } else {
                Image(systemName: symbol ?? "waveform").font(.system(size: 22, weight: .medium)).foregroundStyle(.black)
            }
        }
        .frame(width: 46, height: 46)
        .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(Color.black.opacity(0.08)))
        .shadow(color: .black.opacity(0.15), radius: 2, y: 1)
    }

    private static func image(_ name: String) -> NSImage? {
        Bundle.main.url(forResource: name, withExtension: "png", subdirectory: "Brands").flatMap(NSImage.init(contentsOf:))
    }
}

/// "Add model": a name, a download link to a model archive and an optional checksum.
struct VoiceModelAddForm: View {
    @ObservedObject var local: LocalVoiceModels
    var done: () -> Void
    @State private var name = ""
    @State private var link = ""
    @State private var checksum = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField("Name", text: $name, prompt: Text(verbatim: "Paraformer zh-en"))
            TextField("Download link", text: $link, prompt: Text(verbatim: "https://…/model.tar.bz2"))
            TextField("SHA-256 (optional)", text: $checksum)
            HStack {
                Button("Cancel", action: done)
                Button("Add and download") {
                    Task {
                        let url = link.trimmingCharacters(in: .whitespaces), sum = checksum.trimmingCharacters(in: .whitespaces)
                        if await local.add(name: name, url: url, sha256: sum) != nil { done() }
                    }
                }
                .disabled(!link.hasPrefix("http"))
            }
        }
    }
}
