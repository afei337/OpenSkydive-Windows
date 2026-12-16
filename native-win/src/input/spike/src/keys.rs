//! Text and key methods under test.

use crate::mouse::{child_at, class};
use crate::probe::{clip_set, gui, thread_of};
use crate::uia::{self, Uia};
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Accessibility::{UIA_DocumentControlTypeId, UIA_EditControlTypeId};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

pub const TEXT_METHODS: &[&str] = &["msaa-value", "wm-char-rwh", "uia-value", "wm-char", "wm-ime-char", "paste"];
pub const KEY_METHODS: &[&str] = &["post", "keystate", "keystate-rwh", "char"];

/// The window that holds keyboard focus inside the target's own thread(s), even in background.
pub fn focus_of(top: HWND) -> HWND {
    let f = gui(thread_of(top)).hwndFocus;
    if !f.0.is_null() && f != top {
        return f;
    }
    let mut r = RECT::default();
    unsafe { let _ = GetWindowRect(top, &mut r); }
    let c = child_at(top, (r.left + r.right) / 2, (r.top + r.bottom) / 2);
    let f2 = gui(thread_of(c)).hwndFocus;
    if !f2.0.is_null() { f2 } else if !f.0.is_null() { f } else { c }
}

fn post(h: HWND, m: u32, w: usize, l: isize) {
    unsafe { let _ = PostMessageW(Some(h), m, WPARAM(w), LPARAM(l)); }
}

pub fn type_text(m: &str, u: &Uia, top: HWND, text: &str) -> Result<String, String> {
    let f = focus_of(top);
    let note = format!("focus {:x} {}", f.0 as usize, class(f));
    match m {
        "msaa-value" => crate::msaa::append_value(f, text),
        "wm-char-rwh" => {
            let r = crate::mouse::rwh(top).ok_or("no Chrome_RenderWidgetHostHWND")?;
            for c in text.encode_utf16() {
                post(r, WM_CHAR, c as usize, 1);
            }
            Ok(format!("rwh {:x}", r.0 as usize))
        }
        "wm-char" | "wm-ime-char" => {
            let msg = if m == "wm-char" { WM_CHAR } else { WM_IME_CHAR };
            for c in text.encode_utf16() {
                post(f, msg, c as usize, 1);
            }
            Ok(note)
        }
        "paste" => {
            if !clip_set(text) {
                return Err("clipboard busy".into());
            }
            let mut res = 0usize;
            let r = unsafe { SendMessageTimeoutW(f, WM_PASTE, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 2000, Some(&mut res)) };
            if r.0 == 0 { Err(format!("timeout; {note}")) } else { Ok(note) }
        }
        "uia-value" => {
            let e = u
                .root(f)
                .filter(|e| uia::value(e).is_some())
                .or_else(|| u.first_of_type(top, UIA_EditControlTypeId))
                .or_else(|| u.first_of_type(top, UIA_DocumentControlTypeId))
                .ok_or("no element with ValuePattern")?;
            let old = uia::value(&e).ok_or_else(|| format!("no ValuePattern on {}", uia::describe(&e)))?;
            if uia::set_value(&e, &(old + text)) {
                Ok(format!("{} (replace-all)", uia::describe(&e)))
            } else {
                Err(format!("SetValue failed on {}", uia::describe(&e)))
            }
        }
        _ => Err(format!("unknown method {m}")),
    }
}

/// Minimal parser for the spike's keys; the real one lives in the input module.
fn vk(name: &str) -> Option<(u16, bool)> {
    let n = name.to_ascii_lowercase();
    Some(match n.as_str() {
        "return" | "enter" => (VK_RETURN.0, false),
        "escape" => (VK_ESCAPE.0, false),
        "tab" => (VK_TAB.0, false),
        "ctrl" | "super" | "cmd" => (VK_CONTROL.0, false),
        "shift" => (VK_SHIFT.0, false),
        "alt" => (VK_MENU.0, false),
        "delete" => (VK_DELETE.0, true),
        "end" => (VK_END.0, true),
        s if s.len() == 1 && s.as_bytes()[0].is_ascii_alphanumeric() => (s.to_ascii_uppercase().as_bytes()[0] as u16, false),
        _ => return None,
    })
}

fn key_lparam(code: u16, ext: bool, up: bool) -> isize {
    let scan = unsafe { MapVirtualKeyW(code as u32, MAPVK_VK_TO_VSC) } as isize;
    let mut l = 1 | (scan << 16) | if ext { 1 << 24 } else { 0 };
    if up {
        l |= (1 << 30) | (1 << 31);
    }
    l
}

pub fn key(m: &str, top: HWND, spec: &str) -> Result<String, String> {
    let f = if m == "keystate-rwh" { crate::mouse::rwh(top).ok_or("no Chrome_RenderWidgetHostHWND")? } else { focus_of(top) };
    let m = if m == "keystate-rwh" { "keystate" } else { m };
    if m == "char" {
        let c = match spec { "Escape" => 0x1B, "Return" => 0x0D, "Tab" => 0x09, "BackSpace" => 0x08, _ => return Err("no char for key".into()) };
        post(f, WM_CHAR, c, 1);
        return Ok(format!("char {c:#x} to {:x} {}", f.0 as usize, class(f)));
    }
    let parts: Vec<(u16, bool)> = spec.split('+').map(|p| vk(p).ok_or(format!("unknown key {p}"))).collect::<Result<_, _>>()?;
    let (mods, last) = parts.split_at(parts.len() - 1);
    let tid = thread_of(f);
    let me = unsafe { GetCurrentThreadId() };
    let mut saved = [0u8; 256];
    let attach = m == "keystate" && !mods.is_empty();
    if attach {
        unsafe {
            AttachThreadInput(me, tid, true).ok().map_err(|_| "attach failed".to_string())?;
            let _ = GetKeyboardState(&mut saved);
            let mut st = saved;
            for (c, _) in mods {
                st[*c as usize] |= 0x80;
                if *c == VK_CONTROL.0 { st[VK_LCONTROL.0 as usize] |= 0x80; }
            }
            let _ = SetKeyboardState(&st);
        }
    }
    for (c, e) in mods { post(f, WM_KEYDOWN, *c as usize, key_lparam(*c, *e, false)); }
    let (c, e) = last[0];
    post(f, WM_KEYDOWN, c as usize, key_lparam(c, e, false));
    post(f, WM_KEYUP, c as usize, key_lparam(c, e, true));
    for (c, e) in mods.iter().rev() { post(f, WM_KEYUP, *c as usize, key_lparam(*c, *e, true)); }
    if attach {
        sleep(Duration::from_millis(150));
        unsafe {
            let _ = SetKeyboardState(&saved);
            let _ = AttachThreadInput(me, tid, false);
        }
    }
    Ok(format!("focus {:x} {}", f.0 as usize, class(f)))
}
