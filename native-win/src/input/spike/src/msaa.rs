//! MSAA (IAccessible) actions, bypassing the UIA client: does the foreground still move?

use windows::core::{Interface, BSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Variant::{VARIANT, VT_DISPATCH, VT_I4};
use windows::Win32::UI::Accessibility::{AccessibleObjectFromWindow, IAccessible};
use windows::Win32::UI::WindowsAndMessaging::OBJID_CLIENT;

const SELFLAG_TAKESELECTION: i32 = 2;
const STATE_SELECTABLE: i32 = 0x0020_0000;
const STATE_FOCUSED: i32 = 0x4;

pub fn from_window(hwnd: HWND) -> Result<IAccessible, String> {
    unsafe {
        let mut p: *mut core::ffi::c_void = std::ptr::null_mut();
        AccessibleObjectFromWindow(hwnd, OBJID_CLIENT.0 as u32, &IAccessible::IID, &mut p)
            .map_err(|e| format!("AccessibleObjectFromWindow: {e}"))?;
        Ok(IAccessible::from_raw(p))
    }
}

/// Deepest accessible under the screen point inside `hwnd` (z-order of other windows ignored).
fn hit(hwnd: HWND, x: i32, y: i32) -> Result<(IAccessible, VARIANT), String> {
    unsafe {
        let mut acc = from_window(hwnd)?;
        for _ in 0..30 {
            let v = acc.accHitTest(x, y).map_err(|e| format!("accHitTest: {e}"))?;
            let vt = v.Anonymous.Anonymous.vt;
            if vt == VT_DISPATCH {
                let Some(disp) = (*v.Anonymous.Anonymous.Anonymous.pdispVal).clone() else { break };
                acc = disp.cast::<IAccessible>().map_err(|e| format!("cast: {e}"))?;
                continue;
            }
            return Ok((acc, if vt == VT_I4 { v } else { VARIANT::from(0i32) }));
        }
        Ok((acc, VARIANT::from(0i32)))
    }
}

fn is_self(v: &VARIANT) -> bool {
    unsafe { v.Anonymous.Anonymous.vt != VT_I4 || v.Anonymous.Anonymous.Anonymous.lVal == 0 }
}

/// Climb from the hit to the first object `want` accepts (at most 12 levels).
fn climb(
    hwnd: HWND, x: i32, y: i32, want: &dyn Fn(&IAccessible, &VARIANT) -> bool,
) -> Result<(IAccessible, VARIANT, String), String> {
    let (mut acc, mut child) = hit(hwnd, x, y)?;
    unsafe {
        for _ in 0..12 {
            if want(&acc, &child) {
                let name = acc.get_accName(&child).map(|b| b.to_string()).unwrap_or_default();
                return Ok((acc, child, name));
            }
            if !is_self(&child) {
                child = VARIANT::from(0i32);
                continue;
            }
            let Ok(p) = acc.accParent() else { break };
            acc = p.cast::<IAccessible>().map_err(|e| format!("cast parent: {e}"))?;
        }
    }
    Err("no matching ancestor".into())
}

pub fn default_action(hwnd: HWND, x: i32, y: i32) -> Result<String, String> {
    let has = |a: &IAccessible, c: &VARIANT| unsafe { a.get_accDefaultAction(c).map(|b| !b.is_empty()).unwrap_or(false) };
    let (acc, child, name) = climb(hwnd, x, y, &has)?;
    let what = unsafe { acc.get_accDefaultAction(&child) }.map(|b| b.to_string()).unwrap_or_default();
    unsafe { acc.accDoDefaultAction(&child) }.map_err(|e| format!("accDoDefaultAction on {name}: {e}"))?;
    Ok(format!("{what} on {name}"))
}

fn state(a: &IAccessible, c: &VARIANT) -> i32 {
    unsafe { a.get_accState(c).ok().map(|v| v.Anonymous.Anonymous.Anonymous.lVal).unwrap_or(0) }
}

pub fn select(hwnd: HWND, x: i32, y: i32) -> Result<String, String> {
    let sel = |a: &IAccessible, c: &VARIANT| state(a, c) & STATE_SELECTABLE != 0;
    let (acc, child, name) = climb(hwnd, x, y, &sel)?;
    unsafe { acc.accSelect(SELFLAG_TAKESELECTION, &child) }.map_err(|e| format!("accSelect on {name}: {e}"))?;
    Ok(format!("select on {name}"))
}

/// put_accValue on the focused accessible of `hwnd` (replace-all semantics), old value + text.
pub fn append_value(hwnd: HWND, text: &str) -> Result<String, String> {
    unsafe {
        let mut acc = from_window(hwnd)?;
        let mut child = VARIANT::from(0i32);
        for _ in 0..20 {
            let f = acc.accFocus().map_err(|e| format!("accFocus: {e}"))?;
            let vt = f.Anonymous.Anonymous.vt;
            if vt == VT_DISPATCH {
                let Some(d) = (*f.Anonymous.Anonymous.Anonymous.pdispVal).clone() else { break };
                acc = d.cast::<IAccessible>().map_err(|e| format!("cast: {e}"))?;
                continue;
            }
            if vt == VT_I4 {
                child = f;
            }
            break;
        }
        let focused = state(&acc, &child) & STATE_FOCUSED != 0;
        let old = acc.get_accValue(&child).map(|b| b.to_string()).unwrap_or_default();
        let name = acc.get_accName(&child).map(|b| b.to_string()).unwrap_or_default();
        acc.put_accValue(&child, &BSTR::from(old + text)).map_err(|e| format!("put_accValue on {name}: {e}"))?;
        Ok(format!("put_accValue on {name} (focused={focused}, replace-all)"))
    }
}
