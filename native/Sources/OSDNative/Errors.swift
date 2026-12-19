import Foundation

/// Structured error codes returned over the JSON-line socket.
public enum NativeError: Error, LocalizedError {
    case permission(String)      // "accessibility" or "screen-recording"
    case needsFocus(String)
    case notFound(String)
    case invalidArgs(String)
    case unimplemented(String)
    case screenLocked(String)    // locked screen, or this session is not on the console
    case failed(String)

    public var errorDescription: String? {
        switch self {
        case .permission(let kind): return "permission: \(kind)"
        case .needsFocus(let why): return "needs-focus: \(why)"
        case .notFound(let msg): return "not-found: \(msg)"
        case .invalidArgs(let msg): return "invalid-args: \(msg)"
        case .unimplemented(let msg): return "unimplemented: \(msg)"
        case .screenLocked(let why): return "screen-locked: \(why)"
        case .failed(let msg): return msg
        }
    }

    /// Machine-readable code sent beside `error` (the text keeps its prefix for older clients).
    public var code: String? {
        switch self {
        case .permission: return "permission"
        case .needsFocus: return "needs_focus"
        case .notFound: return "not_found"
        case .invalidArgs: return "invalid_args"
        case .unimplemented: return "unimplemented"
        case .screenLocked: return "screen_locked"
        case .failed: return nil
        }
    }
}
