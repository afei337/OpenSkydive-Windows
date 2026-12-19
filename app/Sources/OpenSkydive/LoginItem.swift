// Opens OpenSkydive.app at login. The app hosts the service, so the service then starts with
// the user's session under the app's own Accessibility and Screen Recording grants; a service
// started by launchd runs as a bare node process that macOS denies both.
// UserDefaults "openAtLogin" (default true) turns it off: `defaults write fun.brezza.openskydive.app openAtLogin -bool false`.
import Foundation
import ServiceManagement

enum LoginItem {
    static var wanted: Bool { UserDefaults.standard.object(forKey: "openAtLogin") as? Bool ?? true }

    static func apply() {
        let item = SMAppService.mainApp
        do {
            if wanted, item.status != .enabled { try item.register() }
            if !wanted, item.status == .enabled { try item.unregister() }
        } catch {
            NSLog("OpenSkydive: login item not changed: \(error.localizedDescription)")
        }
    }
}
