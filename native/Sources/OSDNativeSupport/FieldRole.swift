import Foundation

/// Roles that take typed text: a click on one of these (or on a button inside one) gives it focus.
public enum FieldRole {
    static let roles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]

    public static func isField(role: String, subrole: String) -> Bool {
        roles.contains(role) || subrole == "AXSearchField"
    }
}
