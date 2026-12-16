//! Clicks through MSAA (IAccessible), called straight on the target's window. Unlike UI
//! Automation pattern calls, which bring the target app to the foreground, these leave the
//! foreground, focus and cursor alone (docs/windows-input-spike.md).

use windows::core::Interface;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Variant::{VARIANT, VT_DISPATCH, VT_I4};
use windows::Win32::UI::Accessibility::{AccessibleObjectFromWindow, IAccessible};
use windows::Win32::UI::WindowsAndMessaging::OBJID_CLIENT;

const SELFLAG_TAKESELECTION: i32 = 2;
const STATE_SELECTABLE: i32 = 0x0020_0000;
const STATE_UNAVAILABLE: i32 = 0x1;
// list item, outline (tree) item, row, page tab: selecting them is the click; their default
// action is often "double click" (Explorer opens the file)
const SELECT_ROLES: &[i32] = &[0x22, 0x24, 0x1C, 0x25];

fn from_window(hwnd: HWND) -> Result<IAccessible, String> {
    unsafe {
        let mut p: *mut core::ffi::c_void = std::ptr::null_mut();
        AccessibleObjectFromWindow(hwnd, OBJID_CLIENT.0 as u32, &IAccessible::IID, &mut p)
            .map_err(|e| format!("no accessible object: {e}"))?;
        Ok(IAccessible::from_raw(p))
    }
}

fn int(v: &VARIANT) -> Option<i32> {
    unsafe { (v.Anonymous.Anonymous.vt == VT_I4).then(|| v.Anonymous.Anonymous.Anonymous.lVal) }
}

/// Deepest accessible object under the screen point, by hit testing inside `hwnd` only.
fn hit(hwnd: HWND, x: i32, y: i32) -> Result<(IAccessible, VARIANT), String> {
    let mut acc = from_window(hwnd)?;
    for _ in 0..40 {
        let v = unsafe { acc.accHitTest(x, y) }.map_err(|e| format!("hit test: {e}"))?;
        if unsafe { v.Anonymous.Anonymous.vt } == VT_DISPATCH {
            let Some(d) = (unsafe { (*v.Anonymous.Anonymous.Anonymous.pdispVal).clone() }) else { break };
            let next = d.cast::<IAccessible>().map_err(|e| format!("hit test: {e}"))?;
            if next.as_raw() == acc.as_raw() {
                break;
            }
            acc = next;
            continue;
        }
        return Ok((acc, if int(&v).is_some() { v } else { VARIANT::from(0i32) }));
    }
    Ok((acc, VARIANT::from(0i32)))
}

fn role(a: &IAccessible, c: &VARIANT) -> i32 {
    unsafe { a.get_accRole(c).ok().and_then(|v| int(&v)).unwrap_or(0) }
}

fn state(a: &IAccessible, c: &VARIANT) -> i32 {
    unsafe { a.get_accState(c).ok().and_then(|v| int(&v)).unwrap_or(0) }
}

fn action(a: &IAccessible, c: &VARIANT) -> String {
    unsafe { a.get_accDefaultAction(c).map(|b| b.to_string()).unwrap_or_default() }
}

fn name(a: &IAccessible, c: &VARIANT) -> String {
    unsafe { a.get_accName(c).map(|b| b.to_string()).unwrap_or_default() }
}

/// Click the object under the point: select it when it is a selectable item, else run the
/// default action of it or its nearest ancestor that has one. Returns what was done.
pub fn click(hwnd: HWND, x: i32, y: i32) -> Result<String, String> {
    let (mut acc, mut child) = hit(hwnd, x, y)?;
    for _ in 0..12 {
        let st = state(&acc, &child);
        if st & STATE_UNAVAILABLE != 0 {
            return Err(format!("\"{}\" is disabled", name(&acc, &child)));
        }
        if st & STATE_SELECTABLE != 0 && SELECT_ROLES.contains(&role(&acc, &child)) {
            unsafe { acc.accSelect(SELFLAG_TAKESELECTION, &child) }.map_err(|e| format!("select: {e}"))?;
            return Ok(format!("selected \"{}\"", name(&acc, &child)));
        }
        let what = action(&acc, &child);
        if !what.is_empty() {
            unsafe { acc.accDoDefaultAction(&child) }.map_err(|e| format!("default action: {e}"))?;
            return Ok(format!("{what} \"{}\"", name(&acc, &child)));
        }
        if int(&child).is_some_and(|i| i != 0) {
            child = VARIANT::from(0i32);
            continue;
        }
        let Ok(p) = (unsafe { acc.accParent() }) else { break };
        let Ok(p) = p.cast::<IAccessible>() else { break };
        acc = p;
    }
    Err("nothing clickable at that point".into())
}
