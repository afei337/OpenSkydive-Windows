import XCTest
@testable import OSDNativeSupport

final class FieldRoleTests: XCTestCase {
    func testTextInputsAreFields() {
        XCTAssertTrue(FieldRole.isField(role: "AXTextField", subrole: ""))
        XCTAssertTrue(FieldRole.isField(role: "AXTextArea", subrole: ""))
        XCTAssertTrue(FieldRole.isField(role: "AXTextField", subrole: "AXSearchField"))
        XCTAssertTrue(FieldRole.isField(role: "AXUnknown", subrole: "AXSearchField"))
    }

    func testButtonsAndCellsAreNot() {
        XCTAssertFalse(FieldRole.isField(role: "AXButton", subrole: ""))
        XCTAssertFalse(FieldRole.isField(role: "AXCell", subrole: ""))
        XCTAssertFalse(FieldRole.isField(role: "AXStaticText", subrole: ""))
    }
}
