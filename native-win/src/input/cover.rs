//! The window the mouse would hit at a click's screen point (cover.rs has the verdicts). Layered
//! click-through windows, such as the agent cursors, are skipped by WindowFromPoint itself.

use super::Win;
use crate::cover::{self, Cover};
use crate::win::geom;
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::POINT;
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};

/// How long a click waits for one of OpenSkydive's own windows to move aside: the app moves its
/// result card off a point when the step event for it arrives, a few milliseconds before this.
const OWN_WAIT: Duration = Duration::from_millis(800);

fn probe(win: &Win, x: i32, y: i32) -> Cover {
    let under = unsafe { WindowFromPoint(POINT { x, y }) };
    if under.0.is_null() {
        return Cover::Clear;
    }
    let root = unsafe { GetAncestor(under, GA_ROOT) };
    let root = if root.0.is_null() { under } else { root };
    let pid = geom::owner_pid(root);
    let image = geom::image_path(pid).unwrap_or_default();
    cover::judge(win.hwnd, win.pid, root.0 as isize, pid, &image, &geom::title(root))
}

/// Ok(None) when the point is clear, waiting up to OWN_WAIT for OpenSkydive's own window to give
/// way; Ok(Some(note)) when another app's window covers it (the click still goes out); Err when
/// our own window still covers it, so the click is not sent and does not pass for done.
pub fn check(win: &Win, x: i32, y: i32) -> Result<Option<String>, String> {
    let t0 = Instant::now();
    loop {
        match probe(win, x, y) {
            Cover::Clear => return Ok(None),
            Cover::Other(what) => return Ok(Some(cover::other_note(&what))),
            Cover::Own(what) if t0.elapsed() >= OWN_WAIT => {
                return Err(cover::own_error(&what, t0.elapsed().as_millis() as u64));
            }
            Cover::Own(_) => sleep(Duration::from_millis(25)),
        }
    }
}
