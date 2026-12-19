// Glass surfaces: Liquid Glass on macOS 26 and later, a translucent material before that.
import SwiftUI

extension View {
    @ViewBuilder
    func glass<S: Shape>(in shape: S, tint: Color? = nil) -> some View {
        if #available(macOS 26.0, *) {
            self.glassEffect(tint.map { Glass.regular.tint($0) } ?? .regular, in: shape)
        } else {
            self.background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(Color.white.opacity(0.18), lineWidth: 0.8))
        }
    }
}

extension View {
    /// The command bar's one surface: dark grey liquid glass with light content, whatever the system appearance.
    func darkGlass<S: Shape>(in shape: S) -> some View {
        self.glass(in: shape, tint: Color(white: 0.16, opacity: 0.78))
            .environment(\.colorScheme, .dark)
    }
}

/// The app icon as a SwiftUI image: the bundled design/ icon, or the drawn fallback outside a bundle.
struct BrandBadge: View {
    var size: CGFloat = 22
    private var icon: NSImage {
        Bundle.main.url(forResource: "AppIcon", withExtension: "icns") != nil ? NSApp.applicationIconImage : BrandMark.appIcon(size: size * 2)
    }
    var body: some View {
        Image(nsImage: icon)
            .resizable()
            .frame(width: size, height: size)
    }
}

/// The app's tile as it names itself (Settings sidebar, What's New): white by day and black at night, as the
/// Dock draws the bundle icon, edge to edge so it lines up with the icons beside it. The tiles are
/// design/icon/OpenSkydive-tile-{light,dark}.png; a bundle without them shows the bundle icon.
struct AppIconTile: View {
    var size: CGFloat
    @Environment(\.colorScheme) private var scheme

    private static func image(_ name: String) -> NSImage? {
        Bundle.main.url(forResource: name, withExtension: "png").flatMap(NSImage.init(contentsOf:))
    }
    private static let light = image("AppTile-light")
    private static let dark = image("AppTile-dark") ?? light
    /// Captured at first use: DockTile swaps NSApp.applicationIconImage while the bar is open.
    private static let fallback = Bundle.main.bundleIdentifier == nil ? BrandMark.appIcon(size: 128) : NSApp.applicationIconImage!

    var body: some View {
        Image(nsImage: (scheme == .dark ? Self.dark : Self.light) ?? Self.fallback)
            .resizable()
            .interpolation(.high)
            .frame(width: size, height: size)
    }
}
