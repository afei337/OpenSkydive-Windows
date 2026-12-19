import CoreGraphics
import Foundation
import IOKit
import OSDNativeSupport

/// Reads this process's login session state (SessionGate decides). Cheap enough for every request:
/// one CoreGraphics dictionary and two IOKit registry properties of the root entry.
enum SessionProbe {
    static func current() -> SessionBlock? {
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        let root = IORegistryGetRootEntry(kIOMainPortDefault)
        let locked = rootProperty(root, "IOConsoleLocked").flatMap { ($0 as? NSNumber)?.boolValue }
        let users = rootProperty(root, "IOConsoleUsers") as? [[String: Any]]
        return SessionGate.block(session: session, consoleLocked: locked, consoleUsers: users, uid: getuid())
    }

    /// Throws `screen-locked: <why>` when the session cannot be read or driven.
    static func check() throws {
        if let block = current() { throw NativeError.screenLocked(block.message) }
    }

    private static func rootProperty(_ root: io_registry_entry_t, _ key: String) -> Any? {
        guard root != 0 else { return nil }
        return IORegistryEntryCreateCFProperty(root, key as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue()
    }
}
