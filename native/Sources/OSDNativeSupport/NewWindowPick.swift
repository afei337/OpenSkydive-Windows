import Foundation

/// The window a click opened. A background app that opens a window from an accessibility press or a
/// posted click often keeps its old main window (Shortcuts' "New Shortcut" leaves "All Shortcuts"
/// main), so the next observe, key or element index would still address the old window while the
/// new one sits on screen in front of it. `opened` names the frontmost window that is on screen now
/// and was not among the app's windows before the click; nil when the click opened none.
public enum NewWindowPick {
    /// `after` is in CGWindowList order (front to back); `before` holds every window id the app had.
    public static func opened(before: Set<UInt32>, after: [WindowCandidate]) -> UInt32? {
        after.first { $0.onscreen && !before.contains($0.id) && $0.width > 120 && $0.height > 80 }?.id
    }
}
