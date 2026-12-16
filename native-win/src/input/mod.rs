//! Background input: click, drag, scroll, type, key (docs/windows-executor.md, "Operations").
//! The method order per surface comes from the input spike (docs/windows-input-spike.md):
//! posted messages for classic Win32 and DirectUI windows, MSAA for XAML clicks, WM_CHAR for
//! text. Never SendInput, SetCursorPos, SetForegroundWindow, UIA SetFocus or UIA pattern calls
//! (the latter bring the target to the front); what cannot be done in the background answers
//! `needs-focus: <why>`.

pub(crate) mod coords;
pub(crate) mod draw;
mod keyname;
mod msaa;
mod post;
mod surface;

use keyname::{Key, Mod};
use serde_json::{Map, Value};
use surface::{child_at, focus_of, hwnd, kind, Kind};
use windows::Win32::UI::Accessibility::IUIAutomationElement;

/// The target window: HWND, owner pid and its DWM extended frame bounds (x, y, w, h) in
/// physical pixels, the same rect `window` reports and frames cover.
pub struct Win {
    pub hwnd: isize,
    #[allow(dead_code)]
    pub pid: u32,
    pub rect: (i32, i32, i32, i32),
}

pub type Reply = Result<Map<String, Value>, String>;

fn done(via: &str, note: String) -> Reply {
    let mut m = Map::new();
    m.insert("via".into(), Value::String(via.into()));
    if !note.is_empty() {
        m.insert("note".into(), Value::String(note));
    }
    Ok(m)
}

fn chromium(what: &str) -> String {
    format!("needs-focus: Chromium and Electron windows ignore background {what} (spike: no posted message or MSAA action lands)")
}

fn mods_of(names: &[String]) -> Result<Vec<Mod>, String> {
    names.iter().map(|n| keyname::modifier(n).ok_or_else(|| format!("invalid-args: unknown modifier: {n}"))).collect()
}

fn element_centre(el: &IUIAutomationElement) -> Result<(i32, i32), String> {
    let r = unsafe { el.CurrentBoundingRectangle() }.map_err(|e| format!("not-found: element is gone ({e})"))?;
    if r.right <= r.left || r.bottom <= r.top {
        return Err("not-found: element has no area on screen".into());
    }
    Ok(((r.left + r.right) / 2, (r.top + r.bottom) / 2))
}

pub fn click_element(el: &IUIAutomationElement, win: &Win, button: &str, count: u32) -> Reply {
    let p = element_centre(el)?;
    click_screen(win, p, button, count, 22, &[])
}

pub fn click_point(
    win: &Win, size: Option<(f64, f64)>, pt: (f64, f64), button: &str, count: u32, hold_ms: u32, mods: &[String],
) -> Reply {
    let p = coords::to_screen(win.rect, size, pt)?;
    click_screen(win, p, button, count, hold_ms, &mods_of(mods)?)
}

fn click_screen(win: &Win, (x, y): (i32, i32), button: &str, count: u32, hold: u32, mods: &[Mod]) -> Reply {
    let top = hwnd(win.hwnd);
    let target = child_at(top, x, y);
    match kind(target) {
        Kind::Message => {
            post::click(target, x, y, button, count, hold, mods)?;
            done("message", surface::class(target))
        }
        Kind::Xaml => {
            if button != "left" || count != 1 || !mods.is_empty() || hold > 1000 {
                return Err("needs-focus: XAML windows take only a plain left click in the background (through MSAA)".into());
            }
            let r = msaa::click(target, x, y).or_else(|e| if target != top { msaa::click(top, x, y) } else { Err(e) });
            match r {
                Ok(what) => done("msaa", what),
                Err(e) => Err(format!("needs-focus: XAML ignores background mouse messages and MSAA found no action ({e})")),
            }
        }
        Kind::Chromium => Err(chromium("clicks")),
    }
}

pub fn drag(win: &Win, size: Option<(f64, f64)>, from: (f64, f64), to: (f64, f64), mods: &[String]) -> Reply {
    let a = coords::to_screen(win.rect, size, from)?;
    let b = coords::to_screen(win.rect, size, to)?;
    let target = child_at(hwnd(win.hwnd), a.0, a.1);
    match kind(target) {
        Kind::Message => {
            post::drag(target, a, b, &mods_of(mods)?)?;
            done("message", surface::class(target))
        }
        Kind::Xaml => Err("needs-focus: XAML windows ignore background drags".into()),
        Kind::Chromium => Err(chromium("drags")),
    }
}

pub fn scroll_element(el: &IUIAutomationElement, win: &Win, direction: &str, pages: f64) -> Reply {
    let p = element_centre(el)?;
    scroll_screen(hwnd(win.hwnd), p, direction, pages)
}

pub fn scroll_point(win: &Win, size: Option<(f64, f64)>, pt: (f64, f64), direction: &str, pages: f64) -> Reply {
    let p = coords::to_screen(win.rect, size, pt)?;
    scroll_screen(hwnd(win.hwnd), p, direction, pages)
}

fn scroll_screen(top: windows::Win32::Foundation::HWND, (x, y): (i32, i32), direction: &str, pages: f64) -> Reply {
    let target = child_at(top, x, y);
    match kind(target) {
        Kind::Message => {
            let notches = (pages.abs() * 5.0).round().clamp(1.0, 100.0) as u32;
            post::wheel(target, x, y, direction, notches)?;
            done("message", format!("{notches} wheel notches to {}", surface::class(target)))
        }
        Kind::Xaml => Err("needs-focus: XAML windows ignore background wheel messages".into()),
        Kind::Chromium => Err(chromium("scrolling")),
    }
}

pub fn type_text(win: &Win, text: &str) -> Reply {
    let f = focus_of(hwnd(win.hwnd));
    match kind(f) {
        Kind::Chromium => Err(chromium("keys")),
        k => {
            if k == Kind::Xaml && text.contains(['\n', '\t']) {
                return Err("needs-focus: XAML windows ignore background Return and Tab keys".into());
            }
            post::text(f, text)?;
            done("message", surface::class(f))
        }
    }
}

pub fn key(win: &Win, spec: &str) -> Reply {
    let s = keyname::parse(spec)?;
    if s.mods.contains(&Mod::Win) || s.key == Key::Vk(0x5B, true) {
        return Err("needs-focus: the Windows key acts only through real input".into());
    }
    let f = focus_of(hwnd(win.hwnd));
    match kind(f) {
        Kind::Chromium => Err(chromium("keys")),
        Kind::Xaml => {
            // XAML reads characters from WM_CHAR but ignores posted key-down messages
            let c = match (s.mods.is_empty(), s.key) {
                (true, Key::Char(c)) => Some(c),
                (true, Key::Vk(v, false)) if (0x30..=0x39).contains(&v) || (0x41..=0x5A).contains(&v) => {
                    Some((v as u8 as char).to_ascii_lowercase())
                }
                _ => None,
            };
            let c = c.ok_or_else(|| format!("needs-focus: XAML windows ignore background key presses ({spec})"))?;
            post::text(f, &c.to_string())?;
            done("message", format!("WM_CHAR to {}", surface::class(f)))
        }
        Kind::Message => {
            post::key(f, &s)?;
            done("message", surface::class(f))
        }
    }
}

/// Every op releases what it pressed before it returns, so nothing is held here.
pub fn reset() {}
