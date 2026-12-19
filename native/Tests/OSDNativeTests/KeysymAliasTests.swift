import XCTest
@testable import OSDNativeSupport

final class KeysymAliasTests: XCTestCase {
    func testAsteriskMapsToStar() {
        // A model sent {key: "asterisk"} to Calculator and the helper refused it (Cindy run, 2026-12-16).
        XCTAssertEqual(KeysymAlias.character(for: "asterisk"), "*")
        XCTAssertEqual(KeysymAlias.character(for: "Asterisk"), "*")
    }

    func testCommonSymbolNames() {
        XCTAssertEqual(KeysymAlias.character(for: "parenleft"), "(")
        XCTAssertEqual(KeysymAlias.character(for: "parenright"), ")")
        XCTAssertEqual(KeysymAlias.character(for: "numbersign"), "#")
        XCTAssertEqual(KeysymAlias.character(for: "quotedbl"), "\"")
        XCTAssertEqual(KeysymAlias.character(for: "backslash"), "\\")
    }

    func testNonAliasesReturnNil() {
        // Named keys and single characters are resolved elsewhere; letters must not become symbols.
        XCTAssertNil(KeysymAlias.character(for: "Return"))
        XCTAssertNil(KeysymAlias.character(for: "a"))
        XCTAssertNil(KeysymAlias.character(for: "*"))
        XCTAssertNil(KeysymAlias.character(for: ""))
    }
}
