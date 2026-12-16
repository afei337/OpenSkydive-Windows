//! What an `app` argument names, in the contract's order: an absolute `.exe` path, an
//! AppUserModelID, an image name, or the FileDescription / main window title of a running process.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AppQuery {
    /// Absolute path to an executable, as given.
    ExePath(String),
    /// AppUserModelID such as `Microsoft.WindowsCalculator_8wekyb3d8bbwe!App`.
    Aumid(String),
    /// Lower-case image name with `.exe` (`notepad` becomes `notepad.exe`). `name` keeps the
    /// original text, which may also be a description or a title (`Calculator`).
    Image { image: String, name: String },
}

pub fn parse(raw: &str) -> Option<AppQuery> {
    let q = raw.trim().trim_matches('"').trim();
    if q.is_empty() {
        return None;
    }
    if is_absolute_path(q) {
        return Some(AppQuery::ExePath(q.to_string()));
    }
    if q.contains('!') && !q.contains(char::is_whitespace) {
        return Some(AppQuery::Aumid(q.to_string()));
    }
    if let Some(alias) = known_alias(q) {
        return Some(alias);
    }
    Some(AppQuery::Image { image: image_name(q), name: q.to_string() })
}

fn known_alias(q: &str) -> Option<AppQuery> {
    let lower = q.to_lowercase();
    match lower.as_str() {
        "calculator" | "calc" | "计算器" => Some(AppQuery::Aumid(
            "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".to_string(),
        )),
        "notepad" | "记事本" => Some(AppQuery::Image {
            image: "notepad.exe".to_string(),
            name: "notepad".to_string(),
        }),
        "explorer" | "file explorer" | "文件资源管理器" => Some(AppQuery::Image {
            image: "explorer.exe".to_string(),
            name: "explorer".to_string(),
        }),
        "paint" | "mspaint" | "画图" => Some(AppQuery::Image {
            image: "mspaint.exe".to_string(),
            name: "mspaint".to_string(),
        }),
        _ => None,
    }
}

fn is_absolute_path(q: &str) -> bool {
    let b = q.as_bytes();
    let drive = b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    drive || q.starts_with("\\\\")
}

/// `Notepad` → `notepad.exe`, `CalculatorApp.exe` → `calculatorapp.exe`. Text with spaces
/// still gets a candidate image name; it simply matches no process.
pub fn image_name(q: &str) -> String {
    let lower = q.to_lowercase();
    if lower.ends_with(".exe") {
        lower
    } else {
        format!("{lower}.exe")
    }
}

/// Lower-case file name of a path (`C:\Windows\notepad.exe` → `notepad.exe`).
pub fn image_of_path(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase()
}

/// Case-insensitive match of a running process against the plain-text form of a query:
/// its FileDescription or its main window title, whole text.
pub fn text_matches(query: &str, candidate: &str) -> bool {
    let c = candidate.trim();
    !c.is_empty() && c.to_lowercase() == query.trim().to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exe_paths() {
        assert_eq!(parse("C:\\Windows\\notepad.exe"), Some(AppQuery::ExePath("C:\\Windows\\notepad.exe".into())));
        assert_eq!(parse("\"D:/Apps/x.exe\""), Some(AppQuery::ExePath("D:/Apps/x.exe".into())));
        assert_eq!(parse("\\\\server\\share\\a.exe"), Some(AppQuery::ExePath("\\\\server\\share\\a.exe".into())));
    }

    #[test]
    fn aumids() {
        let a = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
        assert_eq!(parse(a), Some(AppQuery::Aumid(a.into())));
        // An exclamation mark inside a sentence is a title, not an AUMID.
        assert!(matches!(parse("Hello there!"), Some(AppQuery::Image { .. })));
    }

    #[test]
    fn image_names() {
        assert_eq!(parse("notepad"), Some(AppQuery::Image { image: "notepad.exe".into(), name: "notepad".into() }));
        assert_eq!(
            parse("CalculatorApp.exe"),
            Some(AppQuery::Image { image: "calculatorapp.exe".into(), name: "CalculatorApp.exe".into() })
        );
        assert_eq!(parse("  "), None);
        assert_eq!(image_of_path("C:\\Windows\\System32\\CharMap.EXE"), "charmap.exe");
    }

    #[test]
    fn friendly_windows_aliases() {
        assert_eq!(
            parse("Calculator"),
            Some(AppQuery::Aumid("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into()))
        );
        assert_eq!(
            parse("计算器"),
            Some(AppQuery::Aumid("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into()))
        );
        assert_eq!(
            parse("Notepad"),
            Some(AppQuery::Image { image: "notepad.exe".into(), name: "notepad".into() })
        );
        assert_eq!(
            parse("画图"),
            Some(AppQuery::Image { image: "mspaint.exe".into(), name: "mspaint".into() })
        );
    }

    #[test]
    fn descriptions_and_titles() {
        assert!(text_matches("calculator", "Calculator"));
        assert!(text_matches("计算器", " 计算器 "));
        assert!(!text_matches("Calc", "Calculator"));
        assert!(!text_matches("x", ""));
    }
}
