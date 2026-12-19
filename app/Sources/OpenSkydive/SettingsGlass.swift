// Liquid Glass for the Settings window: the window itself becomes an NSGlassEffectView (macOS 26 and later).
import AppKit
import SwiftUI

/// Put in a window's SwiftUI content: moves the window's content view into an NSGlassEffectView and clears
/// the window background, so the whole window is Liquid Glass. Before macOS 26 it does nothing.
struct WindowGlass: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { Installer() }
    func updateNSView(_ nsView: NSView, context: Context) {}

    private final class Installer: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window else { return }
            // Each pane shows its own title in its header card, so the window title stays hidden.
            window.titleVisibility = .hidden
            guard #available(macOS 26.0, *) else { return }
            // Re-parenting the content view moves this view again; the next pass sees the glass and stops.
            DispatchQueue.main.async { Self.install(in: window) }
        }

        @available(macOS 26.0, *)
        private static func install(in window: NSWindow) {
            guard let content = window.contentView, !(content is NSGlassEffectView) else { return }
            let glass = NSGlassEffectView(frame: content.frame)
            glass.style = .regular
            glass.cornerRadius = 0
            glass.autoresizingMask = [.width, .height]
            window.contentView = glass
            glass.contentView = content
            window.isOpaque = false
            window.backgroundColor = .clear
        }
    }
}
