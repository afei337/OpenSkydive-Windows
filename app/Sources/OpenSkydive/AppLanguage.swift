// Interface language. The strings live in Contents/Resources/<lang>.lproj/Localizable.strings
// (app/Resources, copied by build.sh); English text is the key, so English needs no table entry.
// The language switches live (founder 2026-12-16), without a relaunch:
// - SwiftUI literals (Text("…"), Button("…"), .help("…")) resolve against the `locale` environment, which
//   `LocalizedRoot` sets at every hosted view and rebuilds the view under when the language changes.
// - Strings built in code go through `String(ui:)`, never `String(localized:)`: the latter is fixed to the
//   language macOS picked at launch. A key known only at run time goes through `localizedLookup`.
// - AppKit surfaces (menus, window titles) are set again on `AppLanguage.changed` (AppDelegate).
// The choice is also saved as the app's own AppleLanguages, so system-drawn text follows at the next launch.
import AppKit
import os
import SwiftUI

extension String {
    /// `String(localized:)` in the app's current interface language. The compiler still lists the literal
    /// for the l10n check, as it does for `String(localized:)`.
    init(ui resource: LocalizedStringResource) {
        var r = resource
        r.locale = AppLanguage.locale
        self.init(localized: r)
    }
}

/// A key known only at run time (a service state, a step action, a model kind), looked up in Runtime.strings
/// because the compiler cannot list it; a key the table lacks comes back unchanged.
func localizedLookup(_ key: String) -> String {
    AppLanguage.bundle.localizedString(forKey: key, value: key, table: "Runtime")
}

enum AppLanguage: String, CaseIterable, Identifiable {
    case system = ""
    case english = "en"
    case simplifiedChinese = "zh-Hans"
    case traditionalChinese = "zh-Hant"

    var id: String { rawValue }

    /// Language names are written in their own language, as macOS lists them.
    var title: String {
        switch self {
        case .system: return String(ui: "Same as macOS")
        case .english: return "English"
        case .simplifiedChinese: return "简体中文"
        case .traditionalChinese: return "繁體中文"
        }
    }

    /// Posted on the main thread after the interface language changed.
    static let changed = Notification.Name("OpenSkydive.languageChanged")

    private static let key = "AppleLanguages"

    /// The choice saved in the app's own defaults (not the global list macOS keeps).
    static var chosen: AppLanguage {
        guard let id = Bundle.main.bundleIdentifier,
              let list = UserDefaults.standard.persistentDomain(forName: id)?[key] as? [String],
              let first = list.first else { return .system }
        return allCases.first { $0 != .system && first.hasPrefix($0.rawValue) } ?? .system
    }

    /// Saves the choice and switches the running app to it at once.
    @MainActor static func choose(_ language: AppLanguage) {
        if language == .system {
            UserDefaults.standard.removeObject(forKey: key)
        } else {
            UserDefaults.standard.set([language.rawValue], forKey: key)
        }
        let table = language.table
        guard table != running else { return }
        state.withLock { $0 = Running(table) }
        LanguageState.shared.table = table
        NotificationCenter.default.post(name: changed, object: nil)
    }

    /// The table the app shows now ("en", "zh-Hans" or "zh-Hant").
    static var running: String { state.withLock { $0.table } }
    /// The locale `String(ui:)` and SwiftUI resolve strings in.
    static var locale: Locale { state.withLock { $0.locale } }
    /// The running table's .lproj, for lookups by key.
    static var bundle: Bundle { state.withLock { $0.bundle } }

    /// The table a launch picks with this choice: for `.system`, the first of the macOS language list
    /// (read from the global domain, so an earlier app-only choice does not count) the app has.
    var table: String {
        let wanted = self == .system
            ? CFPreferencesCopyAppValue("AppleLanguages" as CFString, kCFPreferencesAnyApplication) as? [String] ?? []
            : [rawValue]
        return Bundle.preferredLocalizations(from: Bundle.main.localizations, forPreferences: wanted).first ?? "en"
    }

    private struct Running: @unchecked Sendable {
        let table: String
        let locale: Locale
        let bundle: Bundle
        init(_ table: String) {
            self.table = table
            // The launch language keeps the user's region (dates, numbers); another one takes its own.
            locale = table == (Bundle.main.preferredLocalizations.first ?? "en") ? .current : Locale(identifier: table)
            bundle = Bundle.main.path(forResource: table, ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main
        }
    }

    /// Read from any thread (strings are built off the main thread too); written on the main thread.
    private static let state = OSAllocatedUnfairLock(initialState: Running(Bundle.main.preferredLocalizations.first ?? "en"))
}

/// The running language for SwiftUI: `LocalizedRoot` watches it.
@MainActor
final class LanguageState: ObservableObject {
    static let shared = LanguageState()
    @Published fileprivate(set) var table = AppLanguage.running
}

/// The root of every hosted SwiftUI view: resolves literals in the interface language and builds the view
/// again when it changes, so strings made in code (`String(ui:)`) are made again too. State kept outside the
/// view (models, settings) survives; a view's own @State starts over.
struct LocalizedRoot<Content: View>: View {
    @ObservedObject private var language = LanguageState.shared
    @ViewBuilder var content: Content

    var body: some View {
        content
            .environment(\.locale, AppLanguage.locale)
            .id(language.table)
    }
}

/// Settings › General › App: the interface language, applied at once.
struct LanguagePicker: View {
    @State private var choice = AppLanguage.chosen

    var body: some View {
        Picker("Interface language", selection: $choice) {
            ForEach(AppLanguage.allCases) { Text($0.title).tag($0) }
        }
        .onChange(of: choice) { _, value in AppLanguage.choose(value) }
    }
}
