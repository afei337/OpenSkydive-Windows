import XCTest
@testable import OSDNativeSupport

final class WindowPickTests: XCTestCase {
    func testEmpty() {
        XCTAssertNil(WindowPick.main([], axMain: nil, screenWidths: [1470]))
        XCTAssertNil(WindowPick.captureFallback([]))
    }

    func testOffscreenPrefersLargestTitledEvenAtScreenWidth() {
        // Reproduces Safari with 15 off-screen windows: helper window (untitled, 759x281) listed first,
        // maximised page window (titled, 1470x869) matches the 1470 pt display width.
        let list = [
            WindowCandidate(id: 164333, width: 759, height: 281, title: "", onscreen: false),
            WindowCandidate(id: 149913, width: 1470, height: 869, title: "Example Page", onscreen: false),
            WindowCandidate(id: 150001, width: 900, height: 600, title: "Smaller Tab", onscreen: false),
        ]
        XCTAssertEqual(WindowPick.main(list, axMain: nil, screenWidths: [1470]), 1)
    }

    func testOffscreenPrefersAxMainWhenPresent() {
        let list = [
            WindowCandidate(id: 10, width: 1470, height: 900, title: "Bigger", onscreen: false),
            WindowCandidate(id: 20, width: 800, height: 600, title: "AX Main", onscreen: false),
        ]
        XCTAssertEqual(WindowPick.main(list, axMain: 20, screenWidths: [1470]), 1)
    }

    func testOffscreenUntitledSkipsScreenWidthOverlayWhenPossible() {
        let list = [
            WindowCandidate(id: 1, width: 1470, height: 900, title: "", onscreen: false),
            WindowCandidate(id: 2, width: 400, height: 300, title: "", onscreen: false),
            WindowCandidate(id: 3, width: 800, height: 600, title: "", onscreen: false),
        ]
        XCTAssertEqual(WindowPick.main(list, axMain: nil, screenWidths: [1470]), 2)
    }

    func testOnscreenBeatsOffscreenAndRespectsAxMain() {
        let list = [
            WindowCandidate(id: 1, width: 1200, height: 800, title: "Front", onscreen: true),
            WindowCandidate(id: 2, width: 800, height: 600, title: "AX Main", onscreen: true),
            WindowCandidate(id: 3, width: 1470, height: 900, title: "Offscreen", onscreen: false),
        ]
        XCTAssertEqual(WindowPick.main(list, axMain: 2, screenWidths: [1470]), 1)
        XCTAssertEqual(WindowPick.main(list, axMain: nil, screenWidths: [1470]), 0)
    }

    func testCaptureFallbackPrefersLargestTitledThenLargest() {
        let mixed = [
            WindowCandidate(id: 1, width: 759, height: 281, title: "", onscreen: false),
            WindowCandidate(id: 2, width: 1470, height: 869, title: "Safari", onscreen: false),
            WindowCandidate(id: 3, width: 500, height: 400, title: "Small", onscreen: false),
        ]
        XCTAssertEqual(WindowPick.captureFallback(mixed), 1)

        let untitled = [
            WindowCandidate(id: 1, width: 300, height: 200, title: "", onscreen: false),
            WindowCandidate(id: 2, width: 900, height: 700, title: "", onscreen: false),
        ]
        XCTAssertEqual(WindowPick.captureFallback(untitled), 1)
    }
}
