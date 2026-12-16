//! Foreground drawing session: validate the target window, activate it, verify the canvas, draw
//! real-mouse polylines in chunks, and restore the previous pointer, foreground and keyboard focus.

use super::apps::ResolvedApp;
use super::focus;
use super::geom;
use super::uia::Uia;
use crate::error::OpError;
use crate::input;
use serde_json::{json, Value};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT, GA_ROOTOWNER};

const MAX_REGAINS: u32 = 3;
const SETTLE_MS: u64 = 3500;
const READ_GAP_MS: u64 = 120;

pub struct DrawSession {
    label: String,
    pid: u32,
    hwnd: isize,
    rect: (i32, i32, i32, i32),
    size: (f64, f64),
    saved: focus::Snapshot,
    regains: u32,
    ended: bool,
}

fn hwnd_of(id: isize) -> HWND {
    HWND(id as *mut core::ffi::c_void)
}

fn rect_of(h: HWND) -> (i32, i32, i32, i32) {
    let r = geom::frame_rect(h);
    (r.left, r.top, r.right - r.left, r.bottom - r.top)
}

fn same_frame(a: (i32, i32, i32, i32), b: (i32, i32, i32, i32)) -> bool {
    (a.0 - b.0).abs() < 1 && (a.1 - b.1).abs() < 1 && (a.2 - b.2).abs() < 1 && (a.3 - b.3).abs() < 1
}

fn settle(hwnd: HWND, expected: Option<(i32, i32, i32, i32)>) -> Result<(i32, i32, i32, i32), OpError> {
    let end = Instant::now() + Duration::from_millis(SETTLE_MS);
    let mut last: Option<(i32, i32, i32, i32)> = None;
    let mut runs = 0u32;
    while Instant::now() < end {
        let here = focus::foreground() == hwnd.0 as isize;
        let r = rect_of(hwnd);
        let fit = expected.is_none_or(|e| same_frame(e, r));
        if here && fit && r.2 > 0 && r.3 > 0 && last.is_some_and(|l| same_frame(l, r)) {
            runs += 1;
            if runs >= 2 {
                sleep(Duration::from_millis(100));
                return Ok(r);
            }
        } else {
            runs = 0;
        }
        last = Some(r);
        sleep(Duration::from_millis(READ_GAP_MS));
    }
    Err(OpError::Failed(format!(
        "window {} did not settle at the front; nothing was drawn",
        geom::title(hwnd)
    )))
}

fn bring_up(hwnd: HWND, expected: Option<(i32, i32, i32, i32)>) -> Result<(i32, i32, i32, i32), OpError> {
    if !focus::activate(hwnd) {
        return Err(OpError::Failed(format!(
            "{} did not come to the front; nothing was drawn",
            geom::title(hwnd)
        )));
    }
    settle(hwnd, expected)
}

fn frame_point(rect: (i32, i32, i32, i32), size: (f64, f64), p: (f64, f64)) -> Result<(i32, i32), OpError> {
    input::coords::to_screen(rect, Some(size), p).map_err(OpError::InvalidArgs)
}

impl DrawSession {
    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn window_id(&self) -> i64 {
        geom::hwnd_id(hwnd_of(self.hwnd))
    }

    pub fn regains(&self) -> u32 {
        self.regains
    }

    pub fn begin(app: &ResolvedApp, hwnd: HWND, size: (f64, f64)) -> Result<(DrawSession, Value), OpError> {
        if !size.0.is_finite() || !size.1.is_finite() || size.0 <= 0.0 || size.1 <= 0.0 {
            return Err(OpError::InvalidArgs("draw requires the last frame's size".into()));
        }
        let saved = focus::snapshot();
        match bring_up(hwnd, None) {
            Ok(rect) => {
                let s = DrawSession {
                    label: app.image.clone(),
                    pid: app.pid,
                    hwnd: hwnd.0 as isize,
                    rect,
                    size,
                    saved,
                    regains: 0,
                    ended: false,
                };
                let out = json!({
                    "window": { "x": rect.0, "y": rect.1, "width": rect.2, "height": rect.3, "id": geom::hwnd_id(hwnd) },
                    "pid": app.pid,
                });
                Ok((s, out))
            }
            Err(e) => {
                focus::restore(&saved);
                input::draw::set_cursor(saved.cursor);
                Err(e)
            }
        }
    }

    pub fn check(&self, uia: Option<&Uia>, points: &[(f64, f64)]) -> Result<usize, OpError> {
        let target = hwnd_of(self.hwnd);
        for &p in points {
            let (x, y) = frame_point(self.rect, self.size, p)?;
            let child = unsafe { WindowFromPoint(POINT { x, y }) };
            if child.0.is_null() {
                return Err(OpError::Failed(format!("point [{x}, {y}] is not on the app's window")));
            }
            let root = unsafe { GetAncestor(child, GA_ROOT) };
            let owner = unsafe { GetAncestor(child, GA_ROOTOWNER) };
            if root != target && owner != target {
                return Err(OpError::Failed(format!(
                    "point [{x}, {y}] is not on the app's window (target {}, child {}, root {}, root pid {}, owner {})",
                    self.hwnd,
                    child.0 as isize,
                    root.0 as isize,
                    geom::raw_pid(root),
                    owner.0 as isize
                )));
            }
            if let Some(u) = uia {
                u.check_draw_point(x, y)?;
            }
        }
        Ok(points.len())
    }

    pub fn chunk(&mut self, lines: &[Vec<(f64, f64)>]) -> Result<usize, OpError> {
        let target = hwnd_of(self.hwnd);
        let mut current = rect_of(target);
        if focus::foreground() != self.hwnd || !same_frame(current, self.rect) {
            if self.regains >= MAX_REGAINS {
                return Err(OpError::Failed(format!("{} kept losing the front; stopped", self.label)));
            }
            current = bring_up(target, Some(self.rect)).map_err(|_| {
                OpError::Failed(format!("{}'s window moved or was covered; stopped", self.label))
            })?;
            self.rect = current;
            self.regains += 1;
        }
        let mut screen_lines: Vec<Vec<(i32, i32)>> = Vec::with_capacity(lines.len());
        for line in lines {
            let mut out = Vec::with_capacity(line.len());
            for &p in line {
                out.push(frame_point(self.rect, self.size, p)?);
            }
            screen_lines.push(out);
        }
        if focus::foreground() != self.hwnd {
            return Err(OpError::Failed(format!("{} lost the front before drawing; stopped", self.label)));
        }
        input::draw::draw_lines(&screen_lines).map_err(OpError::Failed)
    }

    pub fn end(&mut self) -> bool {
        if self.ended {
            return true;
        }
        self.ended = true;
        let moved = input::draw::set_cursor(self.saved.cursor);
        let restored = focus::restore(&self.saved);
        moved && restored
    }
}

impl Drop for DrawSession {
    fn drop(&mut self) {
        self.end();
    }
}
