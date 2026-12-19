// A small panel that docks on the bottom edge of the System Settings window while it shows a
// privacy list, with the app tile to drag into that list. It follows the window and closes when
// the grant arrives or System Settings closes. Window bounds come from CGWindowList, which needs
// no permission.
import AppKit
import SwiftUI

@MainActor
final class DragHelper {
    static let shared = DragHelper()
    private var panel: NSPanel?
    private var timer: Timer?
    private var permission: Permission?
    private var missedTicks = 0

    func present(for permission: Permission) {
        self.permission = permission
        missedTicks = 0
        if panel == nil { panel = makePanel() }
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.track() }
        }
    }

    func close() {
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
    }

    private func track() {
        guard let permission, !permission.granted else { close(); return }
        guard let bounds = Self.settingsWindowBounds() else {
            missedTicks += 1
            if missedTicks > 25 { close() } // ~10 s without a System Settings window
            panel?.orderOut(nil)
            return
        }
        missedTicks = 0
        let screenHeight = NSScreen.screens.first?.frame.height ?? 0
        let width = min(bounds.width - 24, 520)
        let frame = NSRect(x: bounds.midX - width / 2, y: screenHeight - bounds.maxY + 14, width: width, height: 118)
        panel?.setFrame(frame, display: true)
        panel?.orderFrontRegardless()
    }

    /// Bounds (top-left origin) of the frontmost on-screen System Settings window.
    static func settingsWindowBounds() -> CGRect? {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        for w in list {
            guard (w[kCGWindowOwnerName as String] as? String) == "System Settings",
                  (w[kCGWindowLayer as String] as? Int) == 0,
                  let b = w[kCGWindowBounds as String] as? [String: CGFloat],
                  let width = b["Width"], width > 300 else { continue }
            return CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: width, height: b["Height"] ?? 0)
        }
        return nil
    }

    private func makePanel() -> NSPanel {
        let p = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 480, height: 118),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.level = .floating
        p.backgroundColor = .clear
        p.isOpaque = false
        p.hasShadow = true
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.contentView = NSHostingView(rootView: LocalizedRoot { DragHelperView(permission: permission ?? .accessibility,
                                                               onClose: { [weak self] in self?.close() }) })
        return p
    }
}

struct DragHelperView: View {
    let permission: Permission
    var onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 24, weight: .semibold))
                    .foregroundStyle(.white, Color.accentColor)
                Text("Drop **OpenSkydive** onto the list above, then switch it on")
                    .font(.system(size: 13))
                Spacer()
                Button(action: onClose) { Image(systemName: "xmark").font(.system(size: 11, weight: .bold)) }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
            }
            AppTile().frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .glass(in: RoundedRectangle(cornerRadius: 18))
    }
}
