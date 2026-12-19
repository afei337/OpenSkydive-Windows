import ApplicationServices
import Foundation

/// Menus opened through accessibility. AXPress on a menu bar title (or AXShowMenu, or a pop-up
/// button) starts a menu-tracking loop on the app's main thread, and in an app that is not in front
/// nothing ends it: until it does, the app defers every Apple event (AppleScript reads time out, a
/// document `open` waits) and keeps its old key window, so text typed next lands in another document.
/// The AX dump lists menu titles only, so an agent that opens one cannot pick an item either.
enum MenuGuard {
    static let menuBarItemRole = "AXMenuBarItem"
    private static let lock = NSLock()
    /// Elements this helper pressed or asked for a menu, per app: an open context or pop-up menu
    /// hangs under the element that opened it.
    private static var owners: [pid_t: [AXUIElement]] = [:]

    /// A click on a menu bar title opens nothing: it fails with a hint to use the key shortcut.
    static func refuseMenuTitle(_ el: AXUIElement) throws {
        guard AXHelpers.str(el, kAXRoleAttribute) == menuBarItemRole else { return }
        let title = AXHelpers.str(el, kAXTitleAttribute)
        throw NativeError.invalidArgs(
            "menu \"\(title)\" was not opened: an open menu keeps the app busy until it is closed "
                + "(documents stop opening and typed text can land in another window). "
                + "Use the command's key shortcut instead, e.g. {key: \"cmd+s\"} for File > Save."
        )
    }

    /// Remembers an element that may have opened a menu (AXShowMenu, a pressed pop-up button).
    static func opened(_ el: AXUIElement, pid: pid_t) {
        lock.withLock { owners[pid, default: []].append(el) }
    }

    /// Closes every menu `pid` still has open (menu bar menus, pop-up and context menus opened here)
    /// with AXCancel, as Escape would, and forgets the app's menu owners. Returns how many it closed.
    @discardableResult
    static func closeOpen(pid: pid_t) -> Int {
        let pressed = lock.withLock { owners.removeValue(forKey: pid) ?? [] }
        guard AXIsProcessTrusted() else { return 0 }
        let appEl = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(appEl, 0.5)
        var parents = pressed
        // A menu bar title whose menu is open reports AXSelected.
        if let bar = AXHelpers.attr(appEl, kAXMenuBarAttribute) {
            parents += AXHelpers.children(bar as! AXUIElement).filter { AXHelpers.bool($0, kAXSelectedAttribute) == true }
        }
        parents.append(appEl)
        var closed = 0
        for parent in parents {
            for menu in AXHelpers.children(parent) where AXHelpers.str(menu, kAXRoleAttribute) == "AXMenu" {
                if AXUIElementPerformAction(menu, kAXCancelAction as CFString) == .success { closed += 1 }
            }
        }
        return closed
    }

    /// Apps with menu owners recorded (a reset without an app closes their menus too).
    static func apps() -> [pid_t] { lock.withLock { Array(owners.keys) } }
}
