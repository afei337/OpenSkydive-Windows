import Foundation
import OSDNativeSupport
import ScreenCaptureKit

/// ScreenCaptureKit windows kept between captures of one request.
///
/// `SCShareableContent` enumerates every window on the host (about 130 ms with a thousand windows),
/// which used to be most of a frame or hash. A capture needs only the `SCWindow` for its filter: the
/// window's current frame comes from `WindowInfo` (CGWindowList, read per request), so a cached
/// entry stays right when the window moves or resizes. Entries are dropped by `reset` (the request
/// ended), by a capture that fails with them, and after `ttl` without use, so a client that never
/// resets cannot keep stale windows. Nothing here holds a stream: every capture stays single-shot.
final class WindowCache: @unchecked Sendable {
    static let shared = WindowCache()

    private struct Entry {
        let window: SCWindow
        let pid: pid_t
        var used: Date
    }

    private let lock = NSLock()
    private var entries: [CGWindowID: Entry] = [:]
    private let ttl: TimeInterval
    private let enumerate: () async throws -> [SCWindow]

    init(ttl: TimeInterval = 30, enumerate: @escaping () async throws -> [SCWindow] = {
        try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false).windows
    }) {
        self.ttl = ttl
        self.enumerate = enumerate
    }

    /// The `SCWindow` for `window` (or, when that id is gone, the app's first real window): cached
    /// when it can be, enumerated otherwise. `fresh` skips the cache (a retry after a failed capture).
    func window(pid: pid_t, window: WindowInfo, fresh: Bool = false) async throws -> SCWindow {
        if !fresh, let hit = lookup(window.id) { return hit }
        let all = try await enumerate()
        let scWin: SCWindow
        if let exact = all.first(where: { $0.windowID == window.id }) {
            scWin = exact
        } else {
            let owned = all.filter { $0.owningApplication?.processID == pid && $0.frame.width > 50 && $0.frame.height > 50 }
            let cands = owned.map { WindowCandidate(id: $0.windowID, width: Double($0.frame.width), height: Double($0.frame.height), title: $0.title ?? "", onscreen: $0.isOnScreen) }
            guard let idx = WindowPick.captureFallback(cands) else {
                throw NativeError.notFound("window \(window.id) not found in ScreenCaptureKit")
            }
            scWin = owned[idx]
        }
        store(scWin, pid: pid)
        return scWin
    }

    /// Runs `capture` with the window's cached `SCWindow`; when that fails, enumerates once more and
    /// retries, since a cached window may have closed or been replaced.
    func with<T>(pid: pid_t, window: WindowInfo, _ capture: (SCWindow) async throws -> T) async throws -> T {
        let cached = lookup(window.id) != nil
        let first = try await self.window(pid: pid, window: window)
        do {
            return try await capture(first)
        } catch {
            guard cached else { throw error }
            drop(windowID: first.windowID)
            return try await capture(try await self.window(pid: pid, window: window, fresh: true))
        }
    }

    func clear() { lock.withLock { entries.removeAll() } }
    func clear(pid: pid_t) { lock.withLock { entries = entries.filter { $0.value.pid != pid } } }
    func drop(windowID: CGWindowID) { lock.withLock { entries[windowID] = nil } }
    var count: Int { lock.withLock { entries.count } }

    private func lookup(_ id: CGWindowID) -> SCWindow? {
        lock.withLock {
            let now = Date()
            entries = entries.filter { now.timeIntervalSince($0.value.used) < ttl }
            guard var e = entries[id] else { return nil }
            e.used = now
            entries[id] = e
            return e.window
        }
    }

    private func store(_ w: SCWindow, pid: pid_t) {
        lock.withLock { entries[w.windowID] = Entry(window: w, pid: pid, used: Date()) }
    }
}
