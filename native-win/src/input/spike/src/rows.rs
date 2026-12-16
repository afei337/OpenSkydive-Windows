//! One measured row: invariants before/after (sampled 300 ms later), readback, latency, JSONL.

use crate::cover::Cover;
use crate::probe::{clip_get, clip_set, snap};
use std::io::Write;
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

pub struct Out {
    pub f: std::fs::File,
}

impl Out {
    pub fn line(&mut self, s: &str) {
        let _ = writeln!(self.f, "{s}");
        let _ = self.f.flush();
        println!("{s}");
    }
}

pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

pub struct Row<'a> {
    pub op: &'a str,
    pub surface: &'a str,
    pub method: &'a str,
    pub covered: bool,
    pub detail: &'a str,
}

/// Run `act`, then wait up to 1.2 s for `ok(before, after)` on fresh readbacks.
pub fn measure(
    out: &mut Out,
    cover: &Cover,
    h: HWND,
    row: Row,
    act: &mut dyn FnMut() -> Result<String, String>,
    read: &dyn Fn() -> String,
    ok: &dyn Fn(&str, &str) -> bool,
) -> bool {
    if let Ok(f) = std::env::var("OSD_METHODS") {
        if !f.split(',').any(|m| m == row.method) {
            return false;
        }
    }
    let fg_how = cover.take_foreground();
    let valid = unsafe { GetForegroundWindow() } != h;
    let before = read();
    let clip0 = clip_get();
    let s0 = snap(h);
    let t = Instant::now();
    let r = act();
    let ms = t.elapsed().as_millis();
    sleep(Duration::from_millis(300));
    let s1 = snap(h);
    let mut after = read();
    let mut landed = r.is_ok() && ok(&before, &after);
    let mut waited = 300;
    while !landed && r.is_ok() && waited < 1500 {
        sleep(Duration::from_millis(300));
        waited += 300;
        after = read();
        landed = ok(&before, &after);
    }
    let clip_restored = match &clip0 {
        Some(c) => {
            if clip_get().as_deref() != Some(c.as_str()) {
                clip_set(c);
            }
            clip_get().as_deref() == Some(c.as_str())
        }
        None => true,
    };
    let note = match &r { Ok(n) => n.clone(), Err(e) => format!("error: {e}") };
    out.line(&format!(
        "{{\"op\":{},\"surface\":{},\"method\":{},\"covered\":{},\"detail\":{},\"valid\":{},\"fg_take\":{},\
\"landed\":{},\"ms\":{},\"fg_changed\":{},\"focus_changed\":{},\"cursor_moved\":{},\"cursor_hidden\":{},\
\"target_focus_changed\":{},\"target_active_changed\":{},\"clip_ok\":{},\"before\":{},\"after\":{},\"note\":{},\"fg0\":{},\"fg1\":{}}}",
        esc(row.op), esc(row.surface), esc(row.method), row.covered, esc(row.detail), valid, esc(fg_how),
        landed, ms, s0.fg != s1.fg, s0.focus != s1.focus, s0.cursor != s1.cursor,
        s0.cursor_shown && !s1.cursor_shown, s0.target_focus != s1.target_focus,
        s0.target_active != s1.target_active, clip_restored, esc(&before), esc(&after), esc(&note), esc(&wdesc(s0.fg)), esc(&wdesc(s1.fg))
    ));
    landed
}

fn wdesc(h: isize) -> String {
    let w = HWND(h as *mut _);
    format!("{:x} {} {} {}", h, crate::mouse::class(w), crate::setup::image(w), crate::setup::title(w))
}
