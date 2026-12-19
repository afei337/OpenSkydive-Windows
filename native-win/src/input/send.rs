//! Real-input builders using Win32 `SendInput` for the brief-focus Electron/Chromium path.
//! Only called from `brief_focus.rs` while the target window holds the foreground.

use super::keyname::{Key, Mod, Spec};
use super::post::char_key;
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_ABSOLUTE,
    MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN,
    MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEINPUT, MOUSE_EVENT_FLAGS, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    WHEEL_DELTA,
};

fn emit(inputs: &[INPUT]) -> Result<(), String> {
    if inputs.is_empty() {
        return Ok(());
    }
    let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent == 0 {
        return Err("SendInput was blocked (target may be elevated)".into());
    }
    Ok(())
}

/// Normalize a virtual-screen pixel coordinate to 0..=65535 for `MOUSEEVENTF_ABSOLUTE | VIRTUALDESK`.
pub fn abs_coord(v: i32, origin: i32, span: i32) -> i32 {
    if span <= 1 {
        return 0;
    }
    (((v - origin) as f64) * 65535.0 / ((span - 1) as f64)).round().clamp(0.0, 65535.0) as i32
}

fn mouse_at(x: i32, y: i32, flags: MOUSE_EVENT_FLAGS, data: i32) -> INPUT {
    let (vx, vy, vw, vh) = unsafe {
        (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        )
    };
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: abs_coord(x, vx, vw),
                dy: abs_coord(y, vy, vh),
                mouseData: data as u32,
                dwFlags: flags | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | MOUSEEVENTF_MOVE,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

pub fn zero_move() {
    let i = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dwFlags: MOUSEEVENTF_MOVE, ..Default::default() } },
    };
    let _ = emit(&[i]);
}

fn vk_input(vk: u16, ext: bool, up: bool) -> INPUT {
    let mut flags = KEYBD_EVENT_FLAGS(0);
    if ext {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    }
}

fn unicode_pair(unit: u16) -> [INPUT; 2] {
    let down = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0), wScan: unit, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 },
        },
    };
    let up = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(0),
                wScan: unit,
                dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    [down, up]
}

fn with_mods<F: FnOnce() -> Result<(), String>>(mods: &[Mod], f: F) -> Result<(), String> {
    let downs: Vec<INPUT> = mods.iter().map(|m| vk_input(m.vk(), *m == Mod::Win, false)).collect();
    if !downs.is_empty() {
        emit(&downs)?;
    }
    let res = f();
    let ups: Vec<INPUT> = mods.iter().rev().map(|m| vk_input(m.vk(), *m == Mod::Win, true)).collect();
    if !ups.is_empty() {
        let _ = emit(&ups);
    }
    res
}

pub fn click(x: i32, y: i32, button: &str, count: u32, hold_ms: u32, mods: &[Mod]) -> Result<(), String> {
    let (down, up) = match button {
        "left" => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        b => return Err(format!("invalid-args: unknown button: {b}")),
    };
    with_mods(mods, || {
        emit(&[mouse_at(x, y, MOUSE_EVENT_FLAGS(0), 0)])?;
        for i in 0..count.max(1) {
            emit(&[mouse_at(x, y, down, 0)])?;
            if hold_ms > 0 && i == 0 {
                sleep(Duration::from_millis(hold_ms.min(500) as u64));
            }
            emit(&[mouse_at(x, y, up, 0)])?;
        }
        Ok(())
    })
}

pub fn drag(from: (i32, i32), to: (i32, i32), mods: &[Mod]) -> Result<(), String> {
    with_mods(mods, || {
        emit(&[mouse_at(from.0, from.1, MOUSE_EVENT_FLAGS(0), 0)])?;
        emit(&[mouse_at(from.0, from.1, MOUSEEVENTF_LEFTDOWN, 0)])?;
        for s in 1..=10 {
            sleep(Duration::from_millis(8));
            let x = from.0 + (to.0 - from.0) * s / 10;
            let y = from.1 + (to.1 - from.1) * s / 10;
            emit(&[mouse_at(x, y, MOUSE_EVENT_FLAGS(0), 0)])?;
        }
        emit(&[mouse_at(to.0, to.1, MOUSEEVENTF_LEFTUP, 0)])
    })
}

pub fn scroll(x: i32, y: i32, direction: &str, notches: u32) -> Result<(), String> {
    let (flag, sign) = match direction {
        "down" => (MOUSEEVENTF_WHEEL, -1),
        "up" => (MOUSEEVENTF_WHEEL, 1),
        "right" => (MOUSEEVENTF_HWHEEL, 1),
        "left" => (MOUSEEVENTF_HWHEEL, -1),
        d => return Err(format!("invalid-args: unknown direction: {d}")),
    };
    let delta = sign * (WHEEL_DELTA as i32);
    emit(&[mouse_at(x, y, MOUSE_EVENT_FLAGS(0), 0)])?;
    for _ in 0..notches.max(1) {
        emit(&[mouse_at(x, y, flag, delta)])?;
        sleep(Duration::from_millis(6));
    }
    Ok(())
}

/// Build `SendInput` events for Unicode text (UTF-16 units, `\n` -> Return, `\t` -> Tab).
pub fn text_events(s: &str) -> Vec<INPUT> {
    let mut out = Vec::with_capacity(s.len() * 2);
    for c in s.chars() {
        match c {
            '\n' => {
                out.push(vk_input(0x0D, false, false));
                out.push(vk_input(0x0D, false, true));
            }
            '\r' => {}
            '\t' => {
                out.push(vk_input(0x09, false, false));
                out.push(vk_input(0x09, false, true));
            }
            c => {
                let mut buf = [0u16; 2];
                for u in c.encode_utf16(&mut buf) {
                    out.extend_from_slice(&unicode_pair(*u));
                }
            }
        }
    }
    out
}

pub fn text(s: &str) -> Result<(), String> {
    let events = text_events(s);
    for chunk in events.chunks(64) {
        emit(chunk)?;
        if events.len() > 64 {
            sleep(Duration::from_millis(4));
        }
    }
    Ok(())
}

pub fn key(spec: &Spec) -> Result<(), String> {
    let mut mods = spec.mods.clone();
    let (vk, ext) = match spec.key {
        Key::Vk(v, e) => (v, e),
        Key::Char(c) if mods.is_empty() => {
            let mut buf = [0u16; 2];
            for u in c.encode_utf16(&mut buf) {
                emit(&unicode_pair(*u))?;
            }
            return Ok(());
        }
        Key::Char(c) => {
            let (v, shift) = char_key(c).ok_or_else(|| format!("invalid-args: no key types {c:?} on this keyboard layout"))?;
            if shift && !mods.contains(&Mod::Shift) {
                mods.push(Mod::Shift);
            }
            (v, false)
        }
    };
    with_mods(&mods, || emit(&[vk_input(vk, ext, false), vk_input(vk, ext, true)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn virtual_screen_coords() {
        assert_eq!(abs_coord(0, 0, 2560), 0);
        assert_eq!(abs_coord(2559, 0, 2560), 65535);
        assert_eq!(abs_coord(-1920, -1920, 4480), 0);
        assert_eq!(abs_coord(0, -1920, 4480), 28093);
    }

    #[test]
    fn unicode_text_includes_surrogates_and_newlines() {
        // 'A' (1 unit) + '好' (1 unit) + '🙂' (2 UTF-16 surrogate units) + '\n' (1 vk) = 5 pairs = 10 inputs
        let evs = text_events("A好🙂\n");
        assert_eq!(evs.len(), 10);
    }
}
