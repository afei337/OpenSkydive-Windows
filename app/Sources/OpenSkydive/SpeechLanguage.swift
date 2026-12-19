// Which language the voice input listens in. The Speech framework recognises one locale per take,
// so a recognizer built from the system region (for example en_SG) turns Chinese speech into English
// words. "Automatic" follows the keyboard input source that is active when listening starts (Pinyin
// means Chinese, ABC means English), then the system locale; a fixed language can be picked in Settings.
import Carbon.HIToolbox
import Foundation
import Speech

enum SpeechLanguage {
    /// Stored value of the automatic choice.
    static let automatic = ""

    /// Recognizer locale for a stored choice; nil only if the Speech framework supports no locale at all.
    static func locale(for choice: String) -> Locale? {
        if choice != automatic, let fixed = match(choice) { return fixed }
        if let source = inputSourceLanguage(), let byInput = match(source) { return byInput }
        return match(Locale.current.identifier) ?? match("en-US")
    }

    /// Supported recognizer locales, sorted by their display name in the app's language.
    static var choices: [(id: String, name: String)] {
        SFSpeechRecognizer.supportedLocales()
            .map { (id: normalized($0.identifier), name: displayName($0)) }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    static func displayName(_ locale: Locale) -> String {
        AppLanguage.locale.localizedString(forIdentifier: locale.identifier) ?? locale.identifier
    }

    /// The supported locale closest to a language identifier such as "zh-Hans", "zh-Hans-SG" or "en_SG":
    /// the exact locale, else the same language with the same region, else its main locale.
    static func match(_ identifier: String) -> Locale? {
        let supported = SFSpeechRecognizer.supportedLocales()
        let id = normalized(identifier)
        if let exact = supported.first(where: { normalized($0.identifier) == id }) { return exact }
        let want = Locale(identifier: id)
        guard let lang = want.language.languageCode?.identifier else { return nil }
        let same = supported.filter { $0.language.languageCode?.identifier == lang }
        if let region = want.region?.identifier, let hit = same.first(where: { $0.region?.identifier == region }) { return hit }
        let main: [String: String] = ["zh": want.language.script?.identifier == "Hant" ? "zh-TW" : "zh-CN",
                                      "en": "en-US", "es": "es-ES", "fr": "fr-FR", "de": "de-DE", "pt": "pt-BR"]
        if let preferred = main[lang], let hit = same.first(where: { normalized($0.identifier) == preferred }) { return hit }
        return same.first
    }

    /// First language of the active keyboard input source, for example "zh-Hans" for Pinyin.
    static func inputSourceLanguage() -> String? {
        guard let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
              let raw = TISGetInputSourceProperty(source, kTISPropertyInputSourceLanguages) else { return nil }
        let langs = Unmanaged<CFArray>.fromOpaque(raw).takeUnretainedValue() as? [String]
        return langs?.first
    }

    private static func normalized(_ id: String) -> String { id.replacingOccurrences(of: "_", with: "-") }
}
