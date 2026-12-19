import AppKit
import CoreGraphics
import Foundation

/// Background pointer driver discovered by `PointerLocator.shared` via `@objc(OSDPointerDriver)`.
/// Delivers clicks, drags, and scrolls into non-frontmost windows without moving the real cursor
/// or changing the frontmost app / key window.
@objc(OSDPointerDriver)
final class PointerDriver: NSObject, BackgroundPointer {
    private let cacheLock = NSLock()
    private var electronCache: [pid_t: Bool] = [:]

    required override init() {
        super.init()
    }

    func click(
        pid: pid_t,
        windowID: CGWindowID,
        windowFrame: CGRect,
        frameSize: CGSize,
        point: CGPoint,
        button: String,
        count: Int,
        holdMs: Int,
        flags: UInt64
    ) throws {
        let resolved = WindowEventPoster.resolvePoints(
            pixelPoint: point,
            windowFrame: windowFrame,
            frameSize: frameSize
        )

        // Electron/Chromium ignores synthetic background NSEvents; prefer bounded AX-tree actions.
        if isElectronApp(pid: pid) {
            if AXPointerFallback.performClick(
                pid: pid,
                windowID: windowID,
                globalPoint: resolved.global,
                button: button,
                count: count
            ) {
                return
            }
        }

        // Primary for AppKit, SwiftUI, and Mac Catalyst: window-targeted NSEvent -> CGEventPostToPid.
        do {
            try WindowEventPoster.click(
                pid: pid,
                windowID: windowID,
                localTopLeft: resolved.localTopLeft,
                button: button,
                count: count,
                holdMs: holdMs,
                flags: flags
            )
        } catch {
            if AXPointerFallback.performClick(
                pid: pid,
                windowID: windowID,
                globalPoint: resolved.global,
                button: button,
                count: count
            ) {
                return
            }
            throw error
        }
    }

    func drag(
        pid: pid_t,
        windowID: CGWindowID,
        windowFrame: CGRect,
        frameSize: CGSize,
        from: CGPoint,
        to: CGPoint,
        flags: UInt64
    ) throws {
        let fromResolved = WindowEventPoster.resolvePoints(
            pixelPoint: from,
            windowFrame: windowFrame,
            frameSize: frameSize
        )
        let toResolved = WindowEventPoster.resolvePoints(
            pixelPoint: to,
            windowFrame: windowFrame,
            frameSize: frameSize
        )
        try WindowEventPoster.drag(
            pid: pid,
            windowID: windowID,
            fromLocal: fromResolved.localTopLeft,
            toLocal: toResolved.localTopLeft,
            flags: flags
        )
    }

    func scroll(
        pid: pid_t,
        windowID: CGWindowID,
        windowFrame: CGRect,
        frameSize: CGSize,
        point: CGPoint,
        direction: String,
        pages: Double
    ) throws {
        let resolved = WindowEventPoster.resolvePoints(
            pixelPoint: point,
            windowFrame: windowFrame,
            frameSize: frameSize
        )
        // CGEventPostToPid drops scrollWheel events for background windows on macOS 27;
        // use bounded AXScrollArea / scrollbar manipulation instead.
        if AXPointerFallback.performScroll(
            pid: pid,
            windowID: windowID,
            globalPoint: resolved.global,
            direction: direction,
            pages: pages
        ) {
            return
        }
        throw NativeError.needsFocus(
            "background scroll requires an accessible AXScrollArea/scrollbar (CGEventPostToPid drops scrollWheel on macOS 27)"
        )
    }

    private func isElectronApp(pid: pid_t) -> Bool {
        if let cached = cacheLock.withLock({ electronCache[pid] }) {
            return cached
        }
        var detected = false
        if let app = NSRunningApplication(processIdentifier: pid), let bundleURL = app.bundleURL {
            let electronFw = bundleURL.appendingPathComponent("Contents/Frameworks/Electron Framework.framework")
            detected = FileManager.default.fileExists(atPath: electronFw.path)
        }
        cacheLock.withLock {
            if electronCache.count > 64 { electronCache.removeAll() }
            electronCache[pid] = detected
        }
        return detected
    }
}
