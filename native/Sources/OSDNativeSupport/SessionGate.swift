import Foundation

/// Why the helper's login session cannot be read or driven right now. While the Mac is locked (or
/// another user's session is on screen through fast user switching) the accessibility API still
/// answers, but with a meaningless tree: every app reads as a recursive "application X" with no
/// windows, and window capture shows nothing. The helper refuses instead of returning that.
public enum SessionBlock: Equatable {
    /// No window server session at all (started from SSH or a daemon).
    case noSession
    /// The session exists but is not the one on the console (another user is switched in).
    case notOnConsole
    /// The session is on the console and its screen is locked (lock screen or screen saver).
    case locked

    public var reason: String {
        switch self {
        case .noSession: return "no-session"
        case .notOnConsole: return "not-on-console"
        case .locked: return "locked"
        }
    }

    /// The error text after the `screen-locked:` prefix.
    public var message: String {
        switch self {
        case .noSession:
            return "no login session on screen (the helper runs outside the signed-in desktop); start it from the desktop"
        case .notOnConsole:
            return "this user's session is not on screen (another user is switched in); switch back, then try again"
        case .locked:
            return "the Mac's screen is locked; unlock it, then try again"
        }
    }
}

/// Decides SessionBlock from the raw sources, so the logic is testable without a window server.
/// - session: CGSessionCopyCurrentDictionary() of this process, nil when it has none.
/// - consoleLocked: the IOKit root property IOConsoleLocked, nil when absent.
/// - consoleUsers: the IOKit root property IOConsoleUsers (one dictionary per console session).
/// - uid: this process's user id, to find its own entry in consoleUsers.
/// On recent macOS the session dictionary no longer carries CGSSessionScreenIsLocked, so the IOKit
/// properties are the reliable lock signal; any source saying "locked" wins.
public enum SessionGate {
    public static let lockedKey = "CGSSessionScreenIsLocked"
    public static let onConsoleKey = "kCGSSessionOnConsoleKey"
    public static let userIDKey = "kCGSSessionUserIDKey"

    public static func block(session: [String: Any]?, consoleLocked: Bool?, consoleUsers: [[String: Any]]?, uid: UInt32) -> SessionBlock? {
        guard let session else { return .noSession }
        if let on = flag(session[onConsoleKey]), !on { return .notOnConsole }
        if flag(session[lockedKey]) == true { return .locked }
        if let mine = consoleUsers?.first(where: { number(of: $0[userIDKey]) == Int(uid) }) {
            if let on = flag(mine[onConsoleKey]), !on { return .notOnConsole }
            if flag(mine[lockedKey]) == true { return .locked }
        }
        if consoleLocked == true { return .locked }
        return nil
    }

    static func flag(_ v: Any?) -> Bool? {
        if let b = v as? Bool { return b }
        if let n = v as? NSNumber { return n.boolValue }
        return nil
    }

    static func number(of v: Any?) -> Int? {
        if let i = v as? Int { return i }
        if let n = v as? NSNumber { return n.intValue }
        return nil
    }
}
