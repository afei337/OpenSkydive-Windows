import XCTest
@testable import OSDNativeSupport

final class ScrollPickTests: XCTestCase {
    let viewport = ScrollRect(minX: 0, minY: 100, maxX: 1000, maxY: 700)

    func testDownPicksNearestStrictlyBelowAndSkipsFullPageWrapper() {
        let candidates = [
            ScrollRect(minX: 0, minY: 0, maxX: 1000, maxY: 4000),     // giant wrapper spanning viewport
            ScrollRect(minX: 20, minY: 200, maxX: 980, maxY: 400),    // already visible
            ScrollRect(minX: 20, minY: 1200, maxX: 980, maxY: 1300),  // farther below
            ScrollRect(minX: 20, minY: 720, maxX: 980, maxY: 820),    // nearest below
        ]
        XCTAssertEqual(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .down), 3)
    }

    func testDownFallsBackToPartiallyClippedElement() {
        let candidates = [
            ScrollRect(minX: 0, minY: 0, maxX: 1000, maxY: 2000),     // giant wrapper
            ScrollRect(minX: 20, minY: 620, maxX: 980, maxY: 780),    // partially below bottom edge
        ]
        XCTAssertEqual(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .down), 1)
    }

    func testUpPicksNearestAbove() {
        let candidates = [
            ScrollRect(minX: 20, minY: -300, maxX: 980, maxY: -200),  // farther above
            ScrollRect(minX: 20, minY: 10, maxX: 980, maxY: 80),      // nearest above
            ScrollRect(minX: 20, minY: 200, maxX: 980, maxY: 400),    // visible
        ]
        XCTAssertEqual(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .up), 1)
    }

    func testLeftAndRight() {
        let candidates = [
            ScrollRect(minX: -200, minY: 200, maxX: -20, maxY: 300),  // left
            ScrollRect(minX: 1050, minY: 200, maxX: 1200, maxY: 300), // right
        ]
        XCTAssertEqual(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .left), 0)
        XCTAssertEqual(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .right), 1)
    }

    func testReturnsNilWhenAllVisible() {
        let candidates = [
            ScrollRect(minX: 20, minY: 120, maxX: 980, maxY: 300),
            ScrollRect(minX: 20, minY: 320, maxX: 980, maxY: 680),
        ]
        XCTAssertNil(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .down))
        XCTAssertNil(ScrollPick.nextOffscreen(viewport: viewport, candidates: candidates, direction: .up))
    }
}
