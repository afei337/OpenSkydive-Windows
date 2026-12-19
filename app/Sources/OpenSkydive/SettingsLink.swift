// openskydive://set: the agents' change_settings tool (src/agent/appsettings.js) changes the app's own
// settings in place, the same values the Settings window holds:
//   language=system|en|zh-Hans|zh-Hant   interface language (system follows macOS)
//   showInDock|listenOnOpen|voiceRewrite=true|false
//   speechLanguage=zh-CN|en-US|…|""      voice input language ("" is automatic)
// A new interface language applies at once, the command bar included (AppLanguage).
import AppKit

@MainActor
enum SettingsLink {
    /// Applies the link to `settings`.
    static func apply(_ url: URL, to settings: AppSettings, model: HUDModel) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        var changed = false
        for item in items {
            guard let value = item.value else { continue }
            let flag = value == "true" ? true : value == "false" ? false : nil
            switch (item.name, flag) {
            case ("language", _):
                guard let language = AppLanguage(rawValue: value == "system" ? "" : value) else { return reject(url) }
                AppLanguage.choose(language)
            case ("showInDock", let on?): settings.showInDock = on
            case ("listenOnOpen", let on?): settings.listenOnOpen = on
            case ("voiceRewrite", let on?): settings.voiceRewrite = on
            case ("speechLanguage", _): settings.speechLanguage = value
            default: return reject(url)
            }
            changed = true
        }
        if !changed { reject(url) }
    }

    private static func reject(_ url: URL) { NSLog("OpenSkydive: unusable link \(url)") }
}
