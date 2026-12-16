//! Per-surface targets, independent readback and reset (all through UIA, never the method's result).

use crate::uia::{self, El, Uia};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Accessibility::*;

pub const TEXT: &str = "Hi 你好 🙂👍🏽👨‍👩‍👧❤️";

fn edit(u: &Uia, h: HWND) -> Option<El> {
    let all = u.all_of_type(h, UIA_EditControlTypeId);
    all.iter().find(|e| uia::name(e).to_lowercase().contains("copy") || uia::name(e).contains("复制")).cloned().or_else(|| all.into_iter().next())
}

fn doc(u: &Uia, h: HWND) -> Option<El> {
    u.first_of_type(h, UIA_DocumentControlTypeId).or_else(|| u.first_of_type(h, UIA_EditControlTypeId))
}

fn list(u: &Uia, h: HWND) -> Option<El> {
    u.first_of_type(h, UIA_ListControlTypeId)
}

fn items(u: &Uia, h: HWND) -> Vec<El> {
    u.all_of_type(h, UIA_ListItemControlTypeId)
}

fn selected_names(u: &Uia, h: HWND) -> String {
    items(u, h).iter().filter(|e| uia::selected(e)).map(uia::name).collect::<Vec<_>>().join("|")
}

/// Click target: a screen point and the label the readback should then show.
pub fn click_target(s: &str, u: &Uia, h: HWND) -> Option<((i32, i32), String)> {
    match s {
        "charmap" => {
            let b = u.all_of_type(h, UIA_ButtonControlTypeId).into_iter()
                .find(|e| { let n = uia::name(e); n.contains("Select") || n.contains("选择") })?;
            Some((uia::centre(&b), String::new()))
        }
        "calc" => Some((uia::centre(&u.by_id(h, "num5Button")?), String::new())),
        "notepad" => Some((uia::centre(&u.by_id(h, "AddButton")?), String::new())),
        "explorer" => {
            let sel = selected_names(u, h);
            let it = items(u, h).into_iter().take(3).find(|e| !sel.contains(&uia::name(e)))?;
            Some((uia::centre(&it), uia::name(&it)))
        }
        "cursor" => {
            let b = u.all_of_type(h, UIA_CheckBoxControlTypeId).into_iter()
                .find(|e| uia::name(e).starts_with("Toggle Primary Side Bar"))?;
            Some((uia::centre(&b), String::new()))
        }
        _ => None,
    }
}

pub fn read(s: &str, u: &Uia, h: HWND) -> String {
    let r = match s {
        "charmap" => edit(u, h).and_then(|e| uia::value(&e)),
        "calc" => u.by_id(h, "CalculatorResults").map(|e| uia::name(&e)),
        "notepad" => {
            let tabs = u.all_of_type(h, UIA_TabItemControlTypeId).len();
            let d = doc(u, h);
            let t = d.as_ref().and_then(uia::text).unwrap_or_default();
            let sel = d.as_ref().and_then(uia::selection_text).unwrap_or_default();
            Some(format!("tabs={tabs} len={} sel={} cr={} text~{}", t.chars().count(), sel.chars().count(),
                t.matches('\r').count(), occurrences(&t)))
        }
        "explorer" => Some(format!("sel={}", selected_names(u, h))),
        "cursor" => {
            let side = u.by_id(h, "workbench.parts.sidebar").map(|e| uia::rect(&e).right > uia::rect(&e).left).unwrap_or(false);
            let t = u.first_of_type(h, UIA_EditControlTypeId).and_then(|e| uia::value(&e)).unwrap_or_default();
            Some(format!("sidebar={side} len={} cr={} text~{}", t.chars().count(), t.matches('\n').count(), occurrences(&t)))
        }
        _ => None,
    };
    r.unwrap_or_else(|| "<unreadable>".into())
}

fn occurrences(t: &str) -> usize {
    t.matches(TEXT).count() + t.matches("OSDMARK").count()
}

pub fn click_ok(s: &str, before: &str, after: &str, label: &str) -> bool {
    match s {
        "explorer" => after.contains(label) && !label.is_empty(),
        "calc" => after.contains('5') && !before.contains('5'),
        _ => before != after && after != "<unreadable>",
    }
}

/// Bring the surface to a known state with UIA only (harness, not measured).
pub fn reset(s: &str, u: &Uia, h: HWND) {
    match s {
        "charmap" => { if let Some(e) = edit(u, h) { uia::set_value(&e, ""); } }
        "calc" => { if let Some(e) = u.by_id(h, "clearButton").or_else(|| u.by_id(h, "clearEntryButton")) { uia::act(&e); } }
        "notepad" => {
            // close every tab after the first one
            let tabs = u.all_of_type(h, UIA_TabItemControlTypeId);
            for t in tabs.iter().skip(1) {
                if let Some(c) = find_in(u, t, "CloseButton") { uia::act(&c); }
            }
        }
        _ => {}
    }
}

fn find_in(u: &Uia, e: &El, id: &str) -> Option<El> {
    unsafe {
        let c = u.a.CreatePropertyCondition(UIA_AutomationIdPropertyId,
            &windows::Win32::System::Variant::VARIANT::from(windows::core::BSTR::from(id))).ok()?;
        e.FindFirst(TreeScope_Descendants, &c).ok()
    }
}

/// Text each surface gets for `type`, and how to check it landed.
pub fn type_text(s: &str) -> &'static str {
    match s {
        "calc" => "12",
        "explorer" => "0-g",
        _ => TEXT,
    }
}

pub fn type_ok(s: &str, before: &str, after: &str) -> bool {
    match s {
        "calc" => after.contains("12"),
        "explorer" => after.contains("gamma"),
        "charmap" => after.contains(TEXT) && !before.contains(TEXT),
        _ => count_of(after, "text~") > count_of(before, "text~"),
    }
}

pub fn count_of(s: &str, key: &str) -> i64 {
    s.split_whitespace().find_map(|w| w.strip_prefix(key)).and_then(|v| v.parse().ok()).unwrap_or(-1)
}

/// Point inside the scrollable content and its scroll position.
pub fn scroll_point(s: &str, u: &Uia, h: HWND) -> Option<(i32, i32)> {
    match s {
        "notepad" => doc(u, h).map(|d| uia::centre(&d)),
        "cursor" => u.by_id(h, "workbench.parts.editor").map(|d| uia::centre(&d)),
        "explorer" => list(u, h).map(|l| uia::centre(&l)),
        _ => None,
    }
}

pub fn scroll_pos(s: &str, u: &Uia, h: HWND) -> String {
    if s == "cursor" {
        return crate::pixel::hash(h);
    }
    let e = match s {
        "explorer" => list(u, h),
        _ => doc(u, h),
    };
    e.and_then(|e| uia::scroller(u, &e)).and_then(|e| uia::vscroll(&e)).map(|v| format!("{v:.2}")).unwrap_or("<none>".into())
}

pub fn drag_points(s: &str, u: &Uia, h: HWND) -> Option<((i32, i32), (i32, i32))> {
    match s {
        "notepad" => {
            let r = uia::rect(&doc(u, h)?);
            Some(((r.left + 20, r.top + 15), (r.left + 300, r.top + 80)))
        }
        _ => None,
    }
}

/// Harness: give the surface's text field thread focus (a posted click on its own HWND, the
/// same way a `click` would before a `type`). Returns what was done.
pub fn prepare_type(s: &str, u: &Uia, h: HWND) -> String {
    if s != "charmap" {
        return "none".into();
    }
    let Some(e) = edit(u, h) else { return "no edit".into() };
    let raw = unsafe { e.CurrentNativeWindowHandle() }.unwrap_or_default();
    if raw.0.is_null() {
        return "edit has no hwnd".into();
    }
    let (x, y) = uia::centre(&e);
    crate::mouse::post_click(raw, x, y, 1);
    std::thread::sleep(std::time::Duration::from_millis(300));
    format!("posted click to {:x}", raw.0 as usize)
}
