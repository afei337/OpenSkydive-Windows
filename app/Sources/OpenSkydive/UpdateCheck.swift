// Update check: the newest published release of the public repository (GitHub's `releases/latest`, which
// skips drafts and pre-releases), read 10 s after launch, every 24 h and on "Check for Updates…". A newer
// version turns that menu item into "Update Available (vX)…", which opens the release page with the
// notarized zip. Nothing is downloaded or installed without the user.
// OPENSKYDIVE_UPDATE_FEED overrides the feed URL (a file:// JSON) and --update-result <path> writes one check's
// outcome as JSON, for scripted checks.
import AppKit

@MainActor
final class UpdateCheck {
    static let shared = UpdateCheck()

    struct Release: Decodable {
        let tag_name: String
        let html_url: String
    }

    /// The newer release found by the last check, if any.
    private(set) var available: (version: String, page: URL)?
    private var timer: Timer?

    private static var feed: URL {
        if let custom = ProcessInfo.processInfo.environment["OPENSKYDIVE_UPDATE_FEED"], let url = URL(string: custom) { return url }
        return URL(string: "https://api.github.com/repos/Mars-CRM-Agent/OpenSkydive/releases/latest")!
    }

    static var current: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }

    /// `resultPath` (launch option --update-result, scripted checks): check at once and write the outcome there.
    func start(resultPath: String? = nil) {
        if let resultPath {
            Task {
                let answered = await check()
                let out: [String: Any] = ["answered": answered, "current": Self.current, "available": available?.version ?? NSNull(),
                                          "page": available?.page.absoluteString ?? NSNull(), "menu": menuTitle]
                let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
                FileManager.default.createFile(atPath: resultPath, contents: data)
            }
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { Task { await self.check() } }
        timer = Timer.scheduledTimer(withTimeInterval: 24 * 3600, repeats: true) { _ in
            Task { @MainActor in await UpdateCheck.shared.check() }
        }
    }

    /// Reads the feed; true when it answered. A failure keeps the last result.
    @discardableResult
    func check() async -> Bool {
        var request = URLRequest(url: Self.feed, timeoutInterval: 20)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let release = try? JSONDecoder().decode(Release.self, from: data),
              let page = URL(string: release.html_url) else { return false }
        let version = release.tag_name.hasPrefix("v") ? String(release.tag_name.dropFirst()) : release.tag_name
        available = Self.isNewer(version, than: Self.current) ? (version, page) : nil
        return true
    }

    /// Numeric comparison of dotted versions ("0.1.10" > "0.1.9"); missing parts count as 0.
    nonisolated static func isNewer(_ candidate: String, than current: String) -> Bool {
        let parts = { (s: String) in s.split(separator: ".").map { Int($0.prefix { $0.isNumber }) ?? 0 } }
        let a = parts(candidate), b = parts(current)
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0, y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    /// The menu item's title: the update when one is known, else the manual check.
    var menuTitle: String {
        if let available { return String(ui: "Update Available (v\(available.version))…") }
        return String(ui: "Check for Updates…")
    }

    /// The menu action: open a known update's page, else check now and say the result.
    func menuAction() {
        if let available {
            NSWorkspace.shared.open(available.page)
            return
        }
        Task {
            let answered = await check()
            if let available {
                NSWorkspace.shared.open(available.page)
                return
            }
            let alert = NSAlert()
            alert.messageText = answered ? String(ui: "OpenSkydive is up to date") : String(ui: "Could not check for updates")
            alert.informativeText = answered ? String(ui: "Version \(Self.current) is the newest release.")
                : String(ui: "Check your connection and try again.")
            NSApp.activate(ignoringOtherApps: true)
            alert.runModal()
        }
    }
}
