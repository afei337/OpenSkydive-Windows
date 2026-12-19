// The What's New window: one scrolling page that says what changed, newest release first. Each release is a
// "date • version" heading over one card per update: its kind (New, Improved, Fixed), a heading, the lead
// sentence, the details and a screenshot of the change. A click on a screenshot opens it full size.
import AppKit
import SwiftUI

struct WhatsNewView: View {
    let feed: WhatsNewFeed
    static let size = NSSize(width: 680, height: 760)

    var body: some View {
        ScrollView {
            // A plain VStack: a lazy one re-estimated card heights as screenshots decoded and opened mid-page.
            VStack(alignment: .leading, spacing: 24) {
                header
                ForEach(feed.releases) { release in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(verbatim: "\(release.displayDate) • v\(release.version)")
                            .font(.system(size: 13, weight: .semibold)).foregroundStyle(.secondary)
                            .padding(.leading, 4)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(release.items) { WhatsNewCard(item: $0) }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("whats-new-release-\(release.id)")
                }
            }
            .padding(.horizontal, 32)
            .padding(.top, 40)
            .padding(.bottom, 32)
        }
        .defaultScrollAnchor(.top)
        .background(WindowGlass())
        .frame(width: Self.size.width, height: Self.size.height)
    }

    private var header: some View {
        VStack(spacing: 8) {
            AppIconTile(size: 52)
            Text("What's New").font(.system(size: 24, weight: .bold))
            Text("What we changed in OpenSkydive, newest first.")
                .font(.system(size: 13)).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }
}

/// One update: kind and heading, the lead, the details, then its screenshot.
struct WhatsNewCard: View {
    let item: WhatsNewFeed.Item

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                WhatsNewTag(tag: item.tag)
                Text(verbatim: item.heading.localized)
                    .font(.system(size: 17, weight: .semibold))
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(verbatim: item.lead.localized)
                .font(.system(size: 14, weight: .medium))
                .fixedSize(horizontal: false, vertical: true)
            if let body = item.body?.localized, !body.isEmpty {
                Text(verbatim: body)
                    .font(.system(size: 13)).foregroundStyle(.secondary)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let url = item.image { WhatsNewShot(url: url, label: item.heading.localized) }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("whats-new-item-\(item.slug)")
    }
}

/// The update's kind as a small solid capsule with white text: orange for New, blue for Improved, grey for Fixed.
struct WhatsNewTag: View {
    let tag: WhatsNewFeed.Tag

    private var tint: Color {
        switch tag {
        case .new: return .orange
        case .improved: return .blue
        case .fixed: return .gray
        }
    }

    var body: some View {
        Text(tag.title)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(tint, in: Capsule())
            .alignmentGuide(.firstTextBaseline) { $0[.firstTextBaseline] }
    }
}

/// A screenshot at its own ratio (a grey placeholder when the file does not decode), never taller than 360 pt, centred in the card. A click opens the file in
/// the default viewer, full size.
struct WhatsNewShot: View {
    let url: URL
    let label: String
    /// Read when the card is built: each file is tens of KB, and a picture that arrived later grew its card
    /// after the first layout, which left the page scrolled away from the top.
    private let image: NSImage?

    init(url: URL, label: String) {
        self.url = url
        self.label = label
        image = NSImage(contentsOf: url)
    }

    var body: some View {
        Group {
            if let image {
                Image(nsImage: image).resizable().interpolation(.high).aspectRatio(contentMode: .fit)
                    .frame(maxHeight: 360)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .onTapGesture { NSWorkspace.shared.open(url) }
                    .onHover { inside in if inside { NSCursor.pointingHand.push() } else { NSCursor.pop() } }
                    .help(String(ui: "Open full size"))
            } else {
                RoundedRectangle(cornerRadius: 8, style: .continuous).fill(.quaternary).frame(height: 160)
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityAddTraits(.isImage)
    }
}
