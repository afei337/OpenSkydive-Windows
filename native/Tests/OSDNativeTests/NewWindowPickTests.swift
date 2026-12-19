import XCTest
@testable import OSDNativeSupport

final class NewWindowPickTests: XCTestCase {
    private func w(_ id: UInt32, _ on: Bool = true, _ width: Double = 1200, _ height: Double = 750) -> WindowCandidate {
        WindowCandidate(id: id, width: width, height: height, title: "", onscreen: on)
    }

    func testNoNewWindow() {
        XCTAssertNil(NewWindowPick.opened(before: [1, 2], after: [w(1), w(2)]))
    }

    func testFrontmostNewWindowWins() {
        // Front-to-back order: the editor a click just opened is in front of the library window.
        XCTAssertEqual(NewWindowPick.opened(before: [1], after: [w(7), w(5), w(1)]), 7)
    }

    func testOffScreenAndTinyWindowsAreIgnored() {
        XCTAssertNil(NewWindowPick.opened(before: [1], after: [w(3, false), w(4, true, 66, 20), w(1)]))
    }
}
