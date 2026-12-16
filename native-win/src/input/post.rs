//! Posted window messages: the background input path for classic Win32 and DirectUI windows,
//! and for text (WM_CHAR) into XAML. Nothing here moves the cursor or the foreground.

use super::coords::pack;
use super::keyname::{Key, Mod, Spec};
use super::surface::client;
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyboardState, MapVirtualKeyW, SetKeyboardState, VkKeyScanW, MAPVK_VK_TO_VSC,
};
use windows::Win32::UI::WindowsAndMessaging::*;

const MK_LBUTTON: usize = 0x01;
const MK_RBUTTON: usize = 0x02;
const MK_SHIFT: usize = 0x04;
const MK_CONTROL: usize = 0x08;
const MK_MBUTTON: usize = 0x10;

fn post(h: HWND, m: u32, w: usize, l: isize) -> Result<(), String> {
    unsafe { PostMessageW(Some(h), m, WPARAM(w), LPARAM(l)) }.map_err(|e| format!("PostMessage: {e}"))
}

/// Held modifiers for the duration of `f`: the target thread's key state says they are down
/// (posted messages alone never change GetKeyState), restored afterwards.
pub fn with_mods<T>(target: HWND, mods: &[Mod], f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if mods.is_empty() {
        return f();
    }
    unsafe {
        let me = GetCurrentThreadId();
        let tid = GetWindowThreadProcessId(target, None);
        AttachThreadInput(me, tid, true).ok().map_err(|_| "needs-focus: cannot share the target's key state".to_string())?;
        let mut saved = [0u8; 256];
        let _ = GetKeyboardState(&mut saved);
        let mut st = saved;
        for m in mods {
            st[m.vk() as usize] |= 0x80;
            let side = match m { Mod::Ctrl => 0xA2, Mod::Shift => 0xA0, Mod::Alt => 0xA4, Mod::Win => 0x5B };
            st[side] |= 0x80;
        }
        let _ = SetKeyboardState(&st);
        let r = f();
        // the target reads the state when it processes the posted messages, not when we post them
        sleep(Duration::from_millis(120));
        let _ = SetKeyboardState(&saved);
        let _ = AttachThreadInput(me, tid, false);
        r
    }
}

fn mk_mods(mods: &[Mod]) -> usize {
    mods.iter().map(|m| match m { Mod::Ctrl => MK_CONTROL, Mod::Shift => MK_SHIFT, _ => 0 }).sum()
}

pub fn click(h: HWND, x: i32, y: i32, button: &str, count: u32, hold_ms: u32, mods: &[Mod]) -> Result<(), String> {
    let (down, up, dbl, mk) = match button {
        "left" => (WM_LBUTTONDOWN, WM_LBUTTONUP, WM_LBUTTONDBLCLK, MK_LBUTTON),
        "right" => (WM_RBUTTONDOWN, WM_RBUTTONUP, WM_RBUTTONDBLCLK, MK_RBUTTON),
        "middle" => (WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MBUTTONDBLCLK, MK_MBUTTON),
        b => return Err(format!("invalid-args: unknown button: {b}")),
    };
    let (cx, cy) = client(h, x, y);
    let l = pack(cx, cy);
    let m = mk_mods(mods);
    with_mods(h, mods, || {
        post(h, WM_MOUSEMOVE, m, l)?;
        for i in 0..count.max(1) {
            post(h, if i == 1 { dbl } else { down }, mk | m, l)?;
            if hold_ms > 0 && i == 0 {
                sleep(Duration::from_millis(hold_ms as u64));
            }
            post(h, up, m, l)?;
        }
        Ok(())
    })
}

pub fn drag(h: HWND, from: (i32, i32), to: (i32, i32), mods: &[Mod]) -> Result<(), String> {
    let (fx, fy) = client(h, from.0, from.1);
    let (tx, ty) = client(h, to.0, to.1);
    let m = mk_mods(mods);
    with_mods(h, mods, || {
        post(h, WM_MOUSEMOVE, m, pack(fx, fy))?;
        post(h, WM_LBUTTONDOWN, MK_LBUTTON | m, pack(fx, fy))?;
        for s in 1..=12 {
            sleep(Duration::from_millis(12));
            post(h, WM_MOUSEMOVE, MK_LBUTTON | m, pack(fx + (tx - fx) * s / 12, fy + (ty - fy) * s / 12))?;
        }
        post(h, WM_LBUTTONUP, m, pack(tx, ty))
    })
}

/// Wheel messages carry screen coordinates. One message per notch.
pub fn wheel(h: HWND, x: i32, y: i32, direction: &str, notches: u32) -> Result<(), String> {
    let (msg, sign) = match direction {
        "down" => (WM_MOUSEWHEEL, -1),
        "up" => (WM_MOUSEWHEEL, 1),
        "right" => (WM_MOUSEHWHEEL, 1),
        "left" => (WM_MOUSEHWHEEL, -1),
        d => return Err(format!("invalid-args: unknown direction: {d}")),
    };
    let delta = (sign * WHEEL_DELTA as i32) as i16 as u16 as usize;
    for _ in 0..notches.max(1) {
        post(h, msg, delta << 16, pack(x, y))?;
        sleep(Duration::from_millis(8));
    }
    Ok(())
}

/// Text as WM_CHAR, one per UTF-16 unit (surrogate pairs in order), `\n` and `\t` as keys.
pub fn text(h: HWND, s: &str) -> Result<(), String> {
    let mut n = 0;
    for c in s.chars() {
        match c {
            '\n' => key(h, &Spec { mods: vec![], key: Key::Vk(0x0D, false) })?,
            '\r' => {}
            '\t' => key(h, &Spec { mods: vec![], key: Key::Vk(0x09, false) })?,
            c => {
                let mut b = [0u16; 2];
                for u in c.encode_utf16(&mut b) {
                    post(h, WM_CHAR, *u as usize, 1)?;
                }
            }
        }
        n += 1;
        if n % 64 == 0 {
            sleep(Duration::from_millis(4));
        }
    }
    Ok(())
}

fn key_lparam(vk: u16, ext: bool, up: bool, alt: bool) -> isize {
    let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as isize;
    let mut l = 1 | (scan << 16) | if ext { 1 << 24 } else { 0 } | if alt { 1 << 29 } else { 0 };
    if up {
        l |= (1 << 30) | (1 << 31);
    }
    l
}

/// The virtual key and extra Shift a character needs on the current keyboard layout.
pub fn char_key(c: char) -> Option<(u16, bool)> {
    let mut b = [0u16; 2];
    if c.encode_utf16(&mut b).len() != 1 {
        return None;
    }
    let r = unsafe { VkKeyScanW(b[0]) };
    if r == -1 {
        return None;
    }
    Some(((r & 0xFF) as u16, r & 0x100 != 0))
}

pub fn key(h: HWND, spec: &Spec) -> Result<(), String> {
    let mut mods = spec.mods.clone();
    let (vk, ext) = match spec.key {
        Key::Vk(v, e) => (v, e),
        Key::Char(c) if mods.is_empty() => return post(h, WM_CHAR, c as usize, 1),
        Key::Char(c) => {
            let (v, shift) = char_key(c).ok_or_else(|| format!("invalid-args: no key types {c:?} on this keyboard layout"))?;
            if shift && !mods.contains(&Mod::Shift) {
                mods.push(Mod::Shift);
            }
            (v, false)
        }
    };
    let alt = mods.contains(&Mod::Alt) && !mods.contains(&Mod::Ctrl);
    let (kd, ku) = if alt { (WM_SYSKEYDOWN, WM_SYSKEYUP) } else { (WM_KEYDOWN, WM_KEYUP) };
    with_mods(h, &mods, || {
        for m in &mods {
            post(h, kd, m.vk() as usize, key_lparam(m.vk(), false, false, alt))?;
        }
        post(h, kd, vk as usize, key_lparam(vk, ext, false, alt))?;
        post(h, ku, vk as usize, key_lparam(vk, ext, true, alt))?;
        for m in mods.iter().rev() {
            post(h, ku, m.vk() as usize, key_lparam(m.vk(), false, true, alt))?;
        }
        Ok(())
    })
}
