import XCTest
@testable import OSDNativeSupport

final class PartialLandingTests: XCTestCase {
    func testCompleteExactMatch() {
        let wanted = "OSD bench 中文 🚀 line one\nline two ✅"
        XCTAssertEqual(PartialLanding.evaluate(before: "", after: wanted, wanted: wanted), .complete)
    }

    func testUnchanged() {
        let wanted = "OSD bench 中文 🚀"
        XCTAssertEqual(PartialLanding.evaluate(before: "abc", after: "abc", wanted: wanted), .unchanged)
    }

    func testStrictPrefixReturnsMissingSuffixOnly() {
        let wanted = "OSD bench 中文 🚀 line one\nline two ✅"
        let partial = "OSD bench 中文 🚀"
        XCTAssertEqual(
            PartialLanding.evaluate(before: "", after: partial, wanted: wanted),
            .sendSuffix(" line one\nline two ✅")
        )
    }

    func testCorruptedMiddleDropNeverResends() {
        // Reproduces NAT·对照 rep2 failure: dropped emoji and extra leading char.
        let wanted = "OSD bench 中文 🚀 line one\nline two ✅"
        let corrupted = "fOSD bench 中文  line one\nline two ✅"
        XCTAssertEqual(
            PartialLanding.evaluate(before: "", after: corrupted, wanted: wanted),
            .corrupted(inserted: corrupted)
        )
    }

    func testAppendToExistingBuffer() {
        let wanted = "你好\n世界"
        XCTAssertEqual(
            PartialLanding.evaluate(before: "prev ", after: "prev 你好", wanted: wanted),
            .sendSuffix("\n世界")
        )
    }
}
