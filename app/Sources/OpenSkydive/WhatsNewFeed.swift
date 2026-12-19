// What's New: the updates the app tells its users about, newest first. The feed is
// app/WhatsNew/whats-new.json, copied by build.sh to Contents/Resources/WhatsNew with one screenshot per
// update and language (`<slug>.<lang>.webp`, written by app/whats-new-shots.js). Each update says what changed
// in a heading, a lead and a body, in English, Simplified Chinese and Traditional Chinese.
// The window opens by itself once per release, after onboarding; the menus and openskydive://whats-new open it any time.
import AppKit

struct WhatsNewFeed: Decodable {
    /// One piece of copy in every interface language, keyed "en", "zh-Hans" and "zh-Hant".
    struct Copy: Decodable {
        let text: [String: String]
        init(from decoder: Decoder) throws { text = try decoder.singleValueContainer().decode([String: String].self) }

        /// The running language's text; a missing translation reads English.
        var localized: String { text[WhatsNewFeed.language] ?? text["en"] ?? "" }
    }

    enum Tag: String, Decodable {
        case new, improved, fixed

        var title: String {
            switch self {
            case .new: return String(ui: "New")
            case .improved: return String(ui: "Improved")
            case .fixed: return String(ui: "Fixed")
            }
        }
    }

    struct Item: Decodable, Identifiable {
        let slug: String
        let tag: Tag
        let heading: Copy
        let lead: Copy
        let body: Copy?
        /// The launch options app/whats-new-shots.js opens to take the screenshot (`--show …`); nil: no picture.
        let shot: [String]?
        var id: String { slug }

        /// The screenshot in the running language, else the English one; nil when neither ships.
        var image: URL? {
            [WhatsNewFeed.language, "en"].lazy
                .compactMap { WhatsNewFeed.directory?.appendingPathComponent("\(slug).\($0).webp") }
                .first { FileManager.default.fileExists(atPath: $0.path) }
        }
    }

    struct Release: Decodable, Identifiable {
        let version: String
        /// ISO day, "2026-12-16".
        let date: String
        let items: [Item]
        /// The app version can stay the same across releases, so the day is part of the identity.
        var id: String { "\(version)@\(date)" }

        /// "December 16, 2026" in the running language.
        var displayDate: String {
            let parser = DateFormatter()
            parser.locale = Locale(identifier: "en_US_POSIX")
            parser.timeZone = TimeZone(identifier: "UTC")
            parser.dateFormat = "yyyy-MM-dd"
            guard let day = parser.date(from: date) else { return date }
            let out = DateFormatter()
            out.locale = Locale(identifier: WhatsNewFeed.language)
            out.timeZone = parser.timeZone
            out.dateStyle = .long
            return out.string(from: day)
        }
    }

    let releases: [Release]

    // MARK: Loading

    /// The language table the app runs in ("en", "zh-Hans" or "zh-Hant").
    static var language: String { AppLanguage.running }

    /// Contents/Resources/WhatsNew; OPENSKYDIVE_WHATS_NEW points at another folder (app/WhatsNew in a checkout).
    static var directory: URL? {
        if let dir = ProcessInfo.processInfo.environment["OPENSKYDIVE_WHATS_NEW"] { return URL(fileURLWithPath: dir) }
        return Bundle.main.resourceURL?.appendingPathComponent("WhatsNew")
    }

    /// The bundled feed; nil when the build has none or it does not parse (the menus then hide the entry).
    static let shared: WhatsNewFeed? = {
        guard let url = directory?.appendingPathComponent("whats-new.json"), let data = try? Data(contentsOf: url) else { return nil }
        do {
            let feed = try JSONDecoder().decode(WhatsNewFeed.self, from: data)
            return feed.releases.isEmpty ? nil : feed
        } catch {
            NSLog("OpenSkydive: whats-new.json does not parse: \(error)")
            return nil
        }
    }()

    // MARK: Seen

    private static let seenKey = "whatsNewSeen"

    /// The newest release this user has been shown, or nil when they never were.
    static var seen: String? { UserDefaults.standard.string(forKey: seenKey) }

    /// Records the newest release as shown: opening the window, or finishing onboarding on a new install
    /// (a new user learns the current app there, not from a list of changes).
    static func markSeen() {
        guard let newest = shared?.releases.first?.id else { return }
        UserDefaults.standard.set(newest, forKey: seenKey)
    }

    /// True once per release: the bundled feed has a release this user has not been shown.
    static var hasUnseen: Bool {
        guard let newest = shared?.releases.first?.id else { return false }
        return seen != newest
    }
}
