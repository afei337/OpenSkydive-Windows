import AppKit
import XCTest
@testable import OSDNativeSupport

final class ScopedClipboardTests: XCTestCase {
    private func makeIsolatedPasteboard() -> NSPasteboard {
        NSPasteboard(name: .init("fun.brezza.openskydive.test.\(UUID().uuidString)"))
    }

    func testMarksTransientAndRestoresUnchangedClipboard() {
        let pb = makeIsolatedPasteboard()
        defer { pb.releaseGlobally() }

        pb.clearContents()
        pb.setString("original clipboard", forType: .string)

        var sawText: String?
        var sawTypes: Set<NSPasteboard.PasteboardType> = []
        ScopedClipboard.withTemporaryText("temp 🚀", on: pb) {
            sawText = pb.string(forType: .string)
            sawTypes = Set(pb.pasteboardItems?.first?.types ?? [])
        }

        XCTAssertEqual(sawText, "temp 🚀")
        XCTAssertTrue(sawTypes.contains(.string))
        XCTAssertTrue(sawTypes.contains(ScopedClipboard.transientType))
        XCTAssertTrue(sawTypes.contains(ScopedClipboard.concealedType))
        XCTAssertEqual(pb.string(forType: .string), "original clipboard")
    }

    func testLeavesUserClipboardAloneWhenChangeCountAdvances() {
        let pb = makeIsolatedPasteboard()
        defer { pb.releaseGlobally() }

        pb.clearContents()
        pb.setString("before", forType: .string)

        ScopedClipboard.withTemporaryText("temp", on: pb) {
            // Simulate the user copying something else while the temporary paste is active.
            pb.clearContents()
            pb.setString("user copied this", forType: .string)
        }

        XCTAssertEqual(pb.string(forType: .string), "user copied this")
    }
}
