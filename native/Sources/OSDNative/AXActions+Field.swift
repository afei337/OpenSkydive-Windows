import ApplicationServices
import Foundation
import OSDNativeSupport

// A click on a text field in a background app: AXPress is not a text field action and a posted
// pointer click does not move the app's keyboard focus, so the next `type` went to whatever field
// had focus before (a new Shortcuts editor's title got the text meant for its action search). The
// click therefore also makes the field the app's focused element, the AX equivalent of clicking
// into it; a click on a button inside a field (a search field's magnifier) focuses that field too.
extension AXActions {
    static func isField(_ el: AXUIElement) -> Bool {
        FieldRole.isField(role: AXHelpers.str(el, kAXRoleAttribute), subrole: AXHelpers.str(el, kAXSubroleAttribute))
    }

    /// Focuses `el` when it is a text field, else its parent when that is one. Returns which one was
    /// focused: `.selfField`, `.parentField`, or `.none`.
    enum FieldFocus { case selfField, parentField, none }

    static func focusField(_ el: AXUIElement) -> FieldFocus {
        if isField(el) {
            return AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success ? .selfField : .none
        }
        if let p = AXHelpers.attr(el, kAXParentAttribute), CFGetTypeID(p) == AXUIElementGetTypeID() {
            let parent = p as! AXUIElement
            if isField(parent), AXUIElementSetAttributeValue(parent, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success {
                return .parentField
            }
        }
        return .none
    }
}
