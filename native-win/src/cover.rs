//! Whether a window lies over the point a background click aims at (platform-neutral part; the
//! Windows probe is input/cover.rs). Posted mouse messages reach the target's own control even
//! when it is covered, but some controls check the window under the mouse before they act: a
//! WinForms button raises Click only when WindowFromPoint at the mouse-up point is itself. So a
//! covered click can arrive and still do nothing.

/// What the user's mouse would hit at the point, compared with the target app's window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Cover {
    /// The target app's own window (or nothing that takes the mouse) is there.
    Clear,
    /// One of OpenSkydive's own windows (the command bar's result card, its badge): it gives way
    /// by itself, so the click waits for it.
    Own(String),
    /// Another app's window: the click is sent, and the reply says what covered it.
    Other(String),
}

/// Image file name of OpenSkydive's own app, whose windows the helper waits for.
const OWN_IMAGE: &str = "openskydive.exe";

pub fn is_own_image(path: &str) -> bool {
    let name = path.rsplit(['\\', '/']).next().unwrap_or(path);
    name.eq_ignore_ascii_case(OWN_IMAGE)
}

/// The verdict for a point: `under` is the top-level window the mouse would hit there (0 for
/// none), with its process id, image path and title; `target` and `target_pid` are the app's.
pub fn judge(target: isize, target_pid: u32, under: isize, under_pid: u32, image: &str, title: &str) -> Cover {
    if under == 0 || under == target || under_pid == target_pid {
        return Cover::Clear;
    }
    let name = image.rsplit(['\\', '/']).next().unwrap_or(image);
    let what = if title.is_empty() { name.to_string() } else { format!("{name} \"{title}\"") };
    if is_own_image(image) {
        Cover::Own(what)
    } else {
        Cover::Other(what)
    }
}

/// The reply note for a click that went out under another app's window.
pub fn other_note(what: &str) -> String {
    format!("the point is under {what}; a control that checks the window under the mouse may ignore this click")
}

/// The error for a click still under OpenSkydive's own window after waiting for it to move.
pub fn own_error(what: &str, waited_ms: u64) -> String {
    format!(
        "covered: OpenSkydive's own window {what} still lies over this point after {waited_ms} ms, so the click was not sent; dismiss that card or click again"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_image_by_file_name_in_any_folder() {
        assert!(is_own_image(r"C:\Users\a\AppData\Local\Programs\OpenSkydive\OpenSkydive.exe"));
        assert!(is_own_image(r"E:\build\app-win\build\openskydive.EXE"));
        assert!(!is_own_image(r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal\WindowsTerminal.exe"));
        assert!(!is_own_image(r"C:\x\openskydive-native.exe"), "the helper itself shows no window");
    }

    #[test]
    fn the_target_or_its_process_is_clear() {
        assert_eq!(judge(10, 7, 0, 0, "", ""), Cover::Clear);
        assert_eq!(judge(10, 7, 10, 7, "board1.exe", "Board 1"), Cover::Clear);
        assert_eq!(judge(10, 7, 11, 7, "board1.exe", "Open file"), Cover::Clear, "the app's own dialog or popup");
    }

    #[test]
    fn our_card_waits_and_others_are_noted() {
        assert_eq!(
            judge(10, 7, 20, 9, r"C:\P\OpenSkydive\OpenSkydive.exe", "OpenSkydive Output"),
            Cover::Own("OpenSkydive.exe \"OpenSkydive Output\"".into())
        );
        assert_eq!(judge(10, 7, 30, 8, r"C:\W\WindowsTerminal.exe", ""), Cover::Other("WindowsTerminal.exe".into()));
        assert!(other_note("WindowsTerminal.exe").contains("may ignore this click"));
        assert!(own_error("OpenSkydive.exe \"OpenSkydive Output\"", 800).starts_with("covered: "));
    }
}
