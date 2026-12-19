import XCTest
@testable import OSDNativeSupport

final class SessionGateTests: XCTestCase {
    private let uid: UInt32 = 501
    // The dictionary CGSessionCopyCurrentDictionary returns on macOS 27 while unlocked: no lock key.
    private let active: [String: Any] = ["kCGSSessionOnConsoleKey": NSNumber(value: 1), "kCGSSessionUserIDKey": NSNumber(value: 501)]

    func testActiveSessionIsNotBlocked() {
        let users: [[String: Any]] = [["kCGSSessionUserIDKey": 501, "kCGSSessionOnConsoleKey": true]]
        XCTAssertNil(SessionGate.block(session: active, consoleLocked: false, consoleUsers: users, uid: uid))
        XCTAssertNil(SessionGate.block(session: active, consoleLocked: nil, consoleUsers: nil, uid: uid))
    }

    func testNoSessionDictionary() {
        XCTAssertEqual(SessionGate.block(session: nil, consoleLocked: false, consoleUsers: nil, uid: uid), .noSession)
    }

    func testSessionDictionaryLockKey() {
        var s = active
        s["CGSSessionScreenIsLocked"] = NSNumber(value: true)
        XCTAssertEqual(SessionGate.block(session: s, consoleLocked: nil, consoleUsers: nil, uid: uid), .locked)
    }

    func testIOConsoleLockedAloneMeansLocked() {
        // Seen on this Mac: the session dictionary lacks the lock key, IOKit's root says locked.
        XCTAssertEqual(SessionGate.block(session: active, consoleLocked: true, consoleUsers: nil, uid: uid), .locked)
    }

    func testOwnConsoleUserEntryLocked() {
        let users: [[String: Any]] = [
            ["kCGSSessionUserIDKey": NSNumber(value: 502), "kCGSSessionOnConsoleKey": NSNumber(value: false)],
            ["kCGSSessionUserIDKey": NSNumber(value: 501), "kCGSSessionOnConsoleKey": NSNumber(value: true), "CGSSessionScreenIsLocked": NSNumber(value: true)],
        ]
        XCTAssertEqual(SessionGate.block(session: active, consoleLocked: false, consoleUsers: users, uid: uid), .locked)
    }

    func testAnotherUsersEntryDoesNotCount() {
        let users: [[String: Any]] = [["kCGSSessionUserIDKey": 502, "CGSSessionScreenIsLocked": true, "kCGSSessionOnConsoleKey": false]]
        XCTAssertNil(SessionGate.block(session: active, consoleLocked: false, consoleUsers: users, uid: uid))
    }

    func testSwitchedOutSession() {
        let s: [String: Any] = ["kCGSSessionOnConsoleKey": false, "kCGSSessionUserIDKey": 501]
        XCTAssertEqual(SessionGate.block(session: s, consoleLocked: false, consoleUsers: nil, uid: uid), .notOnConsole)
        let users: [[String: Any]] = [["kCGSSessionUserIDKey": 501, "kCGSSessionOnConsoleKey": NSNumber(value: 0)]]
        XCTAssertEqual(SessionGate.block(session: active, consoleLocked: false, consoleUsers: users, uid: uid), .notOnConsole)
    }

    func testMessagesAndReasons() {
        XCTAssertEqual(SessionBlock.locked.reason, "locked")
        XCTAssertEqual(SessionBlock.notOnConsole.reason, "not-on-console")
        XCTAssertEqual(SessionBlock.noSession.reason, "no-session")
        XCTAssertTrue(SessionBlock.locked.message.contains("locked"))
    }
}
