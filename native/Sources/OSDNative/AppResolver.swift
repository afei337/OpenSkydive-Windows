import AppKit
import CoreGraphics
import Foundation
import OSDNativeSupport

struct ResolvedApp {
    let pid: pid_t
    let name: String
    let bundleID: String
    let runningApp: NSRunningApplication
}

struct WindowInfo {
    let id: CGWindowID
    let frame: CGRect // global screen points, CoreGraphics top-left origin
    let title: String
}

enum AppResolver {
    private static let electronLock = NSLock()
    private static var electronCache: [pid_t: Bool] = [:]

    static func displayName(for app: NSRunningApplication, fallback: String) -> String {
        if let url = app.bundleURL, let bundle = Bundle(url: url), let info = bundle.infoDictionary {
            if let disp = info["CFBundleDisplayName"] as? String, !disp.isEmpty { return disp }
            if let name = info["CFBundleName"] as? String, !name.isEmpty { return name }
        }
        if let loc = app.localizedName, !loc.isEmpty { return loc }
        return fallback
    }

    static func isElectron(pid: pid_t) -> Bool {
        if let cached = electronLock.withLock({ electronCache[pid] }) {
            return cached
        }
        var detected = false
        if let app = NSRunningApplication(processIdentifier: pid), let url = app.bundleURL {
            let electronFw = url.appendingPathComponent("Contents/Frameworks/Electron Framework.framework")
            let chromiumFw = url.appendingPathComponent("Contents/Frameworks/Chromium Embedded Framework.framework")
            detected = FileManager.default.fileExists(atPath: electronFw.path)
                || FileManager.default.fileExists(atPath: chromiumFw.path)
        }
        electronLock.withLock {
            if electronCache.count > 64 { electronCache.removeAll() }
            electronCache[pid] = detected
        }
        return detected
    }

    /// Resolve bundle id, localized app name or `.app` path to a running application.
    /// Launches in the background (`activates = false`) when not running.
    static func resolve(_ query: String) async throws -> ResolvedApp {
        if let existing = findRunning(query) {
            return existing
        }
        guard let url = findAppURL(query) else {
            throw NativeError.notFound("application not found: \(query)")
        }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = false
        config.hides = false
        config.addsToRecentItems = false
        let app = try await NSWorkspace.shared.openApplication(at: url, configuration: config)
        // Wait briefly for the launched app to finish registering its windows.
        let deadline = Date().addingTimeInterval(3.0)
        while Date() < deadline {
            if mainWindow(pid: app.processIdentifier) != nil { break }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        return ResolvedApp(
            pid: app.processIdentifier,
            name: displayName(for: app, fallback: query),
            bundleID: app.bundleIdentifier ?? query,
            runningApp: app
        )
    }

    static func findRunning(_ query: String) -> ResolvedApp? {
        let byID = NSRunningApplication.runningApplications(withBundleIdentifier: query)
        if let app = pick(byID) {
            return ResolvedApp(pid: app.processIdentifier, name: displayName(for: app, fallback: query), bundleID: app.bundleIdentifier ?? query, runningApp: app)
        }
        let lower = query.lowercased()
        let matches = NSWorkspace.shared.runningApplications.filter { app in
            let name = app.localizedName ?? ""
            let disp = displayName(for: app, fallback: name)
            let path = app.bundleURL?.path ?? ""
            return name == query || disp == query || path == query || name.lowercased() == lower || disp.lowercased() == lower
        }
        guard let app = pick(matches.isEmpty ? partialMatches(query) : matches) else { return nil }
        let disp = displayName(for: app, fallback: app.localizedName ?? "")
        return ResolvedApp(pid: app.processIdentifier, name: disp.isEmpty ? query : disp, bundleID: app.bundleIdentifier ?? query, runningApp: app)
    }

    /// No exact name: running apps whose name contains the query ("剪映" for 剪映专业版), when they
    /// are all one app (one bundle id) with a regular, Dock-visible process among them.
    private static func partialMatches(_ query: String) -> [NSRunningApplication] {
        let lower = query.lowercased()
        guard lower.count >= 2 else { return [] }
        let found = NSWorkspace.shared.runningApplications.filter { app in
            let names = [app.localizedName ?? "", displayName(for: app, fallback: ""), app.bundleURL?.deletingPathExtension().lastPathComponent ?? ""]
            return names.contains { !$0.isEmpty && $0.lowercased().contains(lower) }
        }
        // Background-only processes carry their host app's name ("ThemeWidgetControlViewService
        // (剪映专业版)", a Safari helper): they neither make the match ambiguous nor get picked.
        let apps = found.filter { $0.activationPolicy != .prohibited }
        guard Set(apps.map { $0.bundleIdentifier ?? "" }).count == 1, apps.contains(where: { $0.activationPolicy == .regular }) else { return [] }
        return apps
    }

    /// Several processes may share a bundle id or name (a main app beside its tray helper and
    /// nested service apps, a second browser copy a tool started): take the regular app at the
    /// location LaunchServices opens for its bundle id, else one with a window (InstancePick).
    private static func pick(_ apps: [NSRunningApplication]) -> NSRunningApplication? {
        if apps.count < 2 { return apps.first }
        let candidates = apps.map { app in
            InstanceCandidate(
                pid: app.processIdentifier,
                regular: app.activationPolicy == .regular,
                hasWindow: mainWindow(pid: app.processIdentifier) != nil,
                hidden: app.isHidden,
                registered: app.bundleIdentifier.map {
                    InstancePick.sameBundle(app.bundleURL, NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0))
                } ?? false
            )
        }
        return InstancePick.best(candidates).map { apps[$0] }
    }

    private static func findAppURL(_ query: String) -> URL? {
        if query.hasSuffix(".app") {
            let url = URL(fileURLWithPath: query)
            if FileManager.default.fileExists(atPath: url.path) { return url }
        }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: query) {
            return url
        }
        let roots = [
            "/Applications",
            "/System/Applications",
            "/System/Applications/Utilities",
            (NSHomeDirectory() as NSString).appendingPathComponent("Applications"),
        ]
        let candidate = query.hasSuffix(".app") ? query : "\(query).app"
        for root in roots {
            let full = (root as NSString).appendingPathComponent(candidate)
            if FileManager.default.fileExists(atPath: full) {
                return URL(fileURLWithPath: full)
            }
        }
        return nil
    }

    /// The app's window in global screen points (CoreGraphics top-left origin): its AX main window
    /// (the one `ax` dumps and typing reaches) when that is on screen, else its frontmost normal
    /// window. Another document in front in the window list must not take frames, keys or clicks.
    static func mainWindow(pid: pid_t) -> WindowInfo? {
        guard let list = CGWindowListCopyWindowInfo([.excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        let screenWidths = Set(NSScreen.screens.map { Int($0.frame.width.rounded()) })
        let axMain = AXIsProcessTrusted() ? AXHelpers.mainWindowID(pid: pid) : nil
        var infos: [WindowInfo] = []
        var candidates: [WindowCandidate] = []

        for entry in list {
            guard let ownerPID = entry[kCGWindowOwnerPID as String] as? pid_t, ownerPID == pid else { continue }
            guard let layer = entry[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
            guard let boundsDict = entry[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
                  rect.width > 50, rect.height > 50 else { continue }
            guard let num = entry[kCGWindowNumber as String] as? UInt32 else { continue }
            let title = entry[kCGWindowName as String] as? String ?? ""
            let isOn = (entry[kCGWindowIsOnscreen as String] as? Bool) ?? false
            infos.append(WindowInfo(id: CGWindowID(num), frame: rect, title: title))
            candidates.append(WindowCandidate(id: num, width: Double(rect.width), height: Double(rect.height), title: title, onscreen: isOn))
        }
        return WindowPick.main(candidates, axMain: axMain, screenWidths: screenWidths).map { infos[$0] }
    }

    /// The window an AX element sits in, with its frame's pixel size: an indexed click or scroll that
    /// falls back to pointer input lands in the element's own window, never in another one in front.
    static func elementWindow(pid: pid_t, element: AXUIElement) -> (WindowInfo, CGSize)? {
        guard let id = AXHelpers.windowID(of: element), let win = window(pid: pid, id: id) else { return nil }
        let s = scaleFactor(for: win.frame)
        return (win, CGSize(width: win.frame.width * s, height: win.frame.height * s))
    }

    /// Window `id` of `pid`, on or off screen, in global screen points; nil once it is gone.
    static func window(pid: pid_t, id: CGWindowID) -> WindowInfo? {
        guard let entry = (CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]])?.first,
              (entry[kCGWindowOwnerPID as String] as? pid_t) == pid,
              let bounds = entry[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return nil }
        return WindowInfo(id: id, frame: rect, title: entry[kCGWindowName as String] as? String ?? "")
    }

    /// The window frame pixels were measured on, with the frame's size: window `id` (the client's
    /// last frame), else `last` (this helper's last frame of the app) while it exists, else the
    /// frontmost window. A requested window that is gone fails: its pixels mean nothing elsewhere.
    static func measuredWindow(pid: pid_t, name: String, id: Int?, size: CGSize?, last: (WindowInfo, CGSize)?) throws -> (WindowInfo, CGSize) {
        let scaled = { (w: WindowInfo) -> CGSize in
            let s = scaleFactor(for: w.frame)
            return CGSize(width: w.frame.width * s, height: w.frame.height * s)
        }
        if let id {
            guard let win = window(pid: pid, id: CGWindowID(id)) else {
                throw NativeError.notFound("window \(id) of \(name) is gone; take a new screenshot")
            }
            return (win, size ?? scaled(win))
        }
        if let last, let win = window(pid: pid, id: last.0.id) { return (win, last.1) }
        guard let win = mainWindow(pid: pid) else { throw NativeError.notFound("no window for \(name)") }
        return (win, scaled(win))
    }

    /// Backing scale factor of the screen containing the window's centre.
    static func scaleFactor(for windowFrame: CGRect) -> CGFloat {
        let mid = CGPoint(x: windowFrame.midX, y: windowFrame.midY)
        let mainHeight = NSScreen.screens.first?.frame.height ?? 0
        let cocoaPt = CGPoint(x: mid.x, y: mainHeight - mid.y)
        for screen in NSScreen.screens where screen.frame.contains(cocoaPt) {
            return screen.backingScaleFactor
        }
        return NSScreen.main?.backingScaleFactor ?? 2.0
    }
}
