import Foundation

/// Maps X11/xdotool keysym names for printable symbols (`asterisk`, `parenleft`, `numbersign`...)
/// to the character they type, so `{key: "asterisk"}` works like `{key: "*"}`.
/// Models write these names because the `key` step takes xdotool syntax.
public enum KeysymAlias {
    private static let table: [String: Character] = [
        "asterisk": "*", "exclam": "!", "at": "@", "numbersign": "#", "dollar": "$",
        "percent": "%", "asciicircum": "^", "ampersand": "&", "parenleft": "(", "parenright": ")",
        "underscore": "_", "colon": ":", "semicolon": ";", "question": "?", "backslash": "\\",
        "bracketleft": "[", "bracketright": "]", "braceleft": "{", "braceright": "}",
        "apostrophe": "'", "quotedbl": "\"", "grave": "`", "asciitilde": "~", "less": "<",
        "greater": ">", "bar": "|",
    ]

    /// The character a keysym name types, or nil when the name is not a symbol alias.
    /// Matching ignores case, as the named-key lookup does.
    public static func character(for keysym: String) -> Character? {
        table[keysym.lowercased()]
    }
}
