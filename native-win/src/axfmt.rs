//! AX text format shared with the macOS helper (`docs/windows-executor.md`, "AX text format").
//! Role nouns come from a fixed English table keyed by UIA control type id, never from
//! `LocalizedControlType`, which follows the display language.

/// Depth and element caps from the contract.
pub const MAX_DEPTH: usize = 40;
pub const MAX_ELEMENTS: usize = 4000;

/// English role noun of a UIA control type id (`UIA_ButtonControlTypeId` = 50000 ...).
pub fn role_noun(control_type: i32) -> &'static str {
    const NOUNS: [&str; 41] = [
        "button", "calendar", "check box", "combo box", "edit", "hyperlink", "image", "list item", "list",
        "menu", "menu bar", "menu item", "progress bar", "radio button", "scroll bar", "slider", "spinner",
        "status bar", "tab", "tab item", "text", "tool bar", "tool tip", "tree", "tree item", "custom",
        "group", "thumb", "data grid", "data item", "document", "split button", "window", "pane", "header",
        "header item", "table", "title bar", "separator", "semantic zoom", "app bar",
    ];
    usize::try_from(control_type - 50000).ok().and_then(|i| NOUNS.get(i)).copied().unwrap_or("element")
}

/// One element as the tree walker read it (cached UIA properties).
#[derive(Debug, Default, Clone)]
pub struct AxNode {
    pub control_type: i32,
    pub name: String,
    /// FullDescription, else HelpText.
    pub description: String,
    pub automation_id: String,
    /// ValuePattern value, else RangeValue as a number, else Toggle state.
    pub value: Option<String>,
    /// Supported action patterns, in the contract's names (`Invoke`, `Toggle`, ...).
    pub actions: Vec<&'static str>,
}

/// Collapses line breaks and tabs, which would break the one-element-per-line format.
pub fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\r' | '\n' | '\t' => out.push(' '),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.trim().to_string()
}

/// `\t\t17 button Five, ID: num5Button, Secondary Actions: Invoke`
pub fn format_line(depth: usize, index: usize, n: &AxNode) -> String {
    let mut parts: Vec<String> = Vec::new();
    let name = clean(&n.name);
    if !name.is_empty() {
        parts.push(name);
    }
    let desc = clean(&n.description);
    if !desc.is_empty() {
        parts.push(format!("Description: {desc}"));
    }
    let id = clean(&n.automation_id);
    if !id.is_empty() {
        parts.push(format!("ID: {id}"));
    }
    if let Some(v) = n.value.as_deref().map(clean).filter(|v| !v.is_empty()) {
        parts.push(format!("Value: {v}"));
    }
    if !n.actions.is_empty() {
        parts.push(format!("Secondary Actions: {}", n.actions.join(", ")));
    }
    let mut line = "\t".repeat(depth.min(MAX_DEPTH));
    line.push_str(&format!("{index} {}", role_noun(n.control_type)));
    if !parts.is_empty() {
        line.push(' ');
        line.push_str(&parts.join(", "));
    }
    line
}

/// `Window: "Calculator", App: CalculatorApp.exe.`
pub fn header(title: &str, image: &str) -> String {
    format!("Window: \"{}\", App: {}.", clean(title), image)
}

/// Tail line when the element cap cut the tree.
pub fn cut_note(cut: usize) -> String {
    format!("({cut} more elements not listed: element limit {MAX_ELEMENTS})")
}

/// Toggle state names for the `Value` attribute.
pub fn toggle_state(state: i32) -> &'static str {
    match state {
        0 => "off",
        1 => "on",
        _ => "mixed",
    }
}

/// RangeValue as a short number (`3`, not `3.0`; `0.5` stays).
pub fn number(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(ct: i32, name: &str) -> AxNode {
        AxNode { control_type: ct, name: name.into(), ..Default::default() }
    }

    #[test]
    fn role_table_is_fixed_english() {
        assert_eq!(role_noun(50000), "button");
        assert_eq!(role_noun(50004), "edit");
        assert_eq!(role_noun(50007), "list item");
        assert_eq!(role_noun(50010), "menu bar");
        assert_eq!(role_noun(50019), "tab item");
        assert_eq!(role_noun(50032), "window");
        assert_eq!(role_noun(50040), "app bar");
        assert_eq!(role_noun(49999), "element");
        assert_eq!(role_noun(50041), "element");
    }

    #[test]
    fn lines_match_the_contract_example() {
        let mut b = node(50000, "Five");
        b.automation_id = "num5Button".into();
        b.actions = vec!["Invoke"];
        assert_eq!(format_line(2, 17, &b), "\t\t17 button Five, ID: num5Button, Secondary Actions: Invoke");
        let mut t = node(50020, "");
        t.description = "Display is 0".into();
        t.automation_id = "CalculatorResults".into();
        assert_eq!(format_line(2, 7, &t), "\t\t7 text Description: Display is 0, ID: CalculatorResults");
        assert_eq!(format_line(0, 34, &node(50010, "")), "34 menu bar");
        assert_eq!(header("Calculator", "calculatorapp.exe"), "Window: \"Calculator\", App: calculatorapp.exe.");
    }

    #[test]
    fn values_and_cleaning() {
        let mut e = node(50004, "Text\r\nEditor");
        e.value = Some("你好\tworld 👋".into());
        e.actions = vec!["Scroll", "Expand"];
        assert_eq!(format_line(0, 3, &e), "3 edit Text  Editor, Value: 你好 world 👋, Secondary Actions: Scroll, Expand");
        assert_eq!(number(3.0), "3");
        assert_eq!(number(0.5), "0.5");
        assert_eq!(toggle_state(1), "on");
        assert_eq!(format_line(99, 0, &node(50026, "")).matches('\t').count(), MAX_DEPTH);
    }
}
