//! Real-mouse drawing for the Windows `draw` step.
//!
//! Unlike the background input ops, drawing deliberately takes the foreground and moves the
//! real pointer. The caller snapshots and restores both. Coordinates here are virtual-screen
//! physical pixels.

use std::mem::size_of;
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::Foundation::GetLastError;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_MOVE, MOUSEEVENTF_VIRTUALDESK, MOUSEINPUT, MOUSE_EVENT_FLAGS,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, SetCursorPos, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
    SM_YVIRTUALSCREEN,
};

const STEP_PX: f64 = 3.0;
const EVENT_MS: u64 = 4;

pub fn set_cursor((x, y): (i32, i32)) -> bool {
    unsafe { SetCursorPos(x, y) }.is_ok()
}

fn normalized((x, y): (i32, i32)) -> (i32, i32) {
    let (vx, vy, vw, vh) = unsafe {
        (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        )
    };
    let span_x = (vw.max(2) - 1) as i64;
    let span_y = (vh.max(2) - 1) as i64;
    let nx = ((x - vx) as i64 * 65535 / span_x).clamp(0, 65535) as i32;
    let ny = ((y - vy) as i64 * 65535 / span_y).clamp(0, 65535) as i32;
    (nx, ny)
}

fn mouse_input(dx: i32, dy: i32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT { dx, dy, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 },
        },
    }
}

fn send_one(input: INPUT) -> Result<(), String> {
    let sent = unsafe { SendInput(&[input], size_of::<INPUT>() as i32) };
    if sent == 1 {
        Ok(())
    } else {
        let code = unsafe { GetLastError().0 };
        Err(format!("SendInput failed (Windows error {code}); input may be blocked by UIPI or security software"))
    }
}

fn move_to((x, y): (i32, i32)) -> Result<(), String> {
    let (dx, dy) = normalized((x, y));
    send_one(mouse_input(dx, dy, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK))
}

fn left(flag: MOUSE_EVENT_FLAGS) -> Result<(), String> {
    send_one(mouse_input(0, 0, flag))
}

/// Draw screen-pixel polylines with the real left mouse button. Returns the number of adjacent
/// point segments attempted, matching the macOS helper's count.
pub fn draw_lines(lines: &[Vec<(i32, i32)>]) -> Result<usize, String> {
    let mut segments = 0usize;
    for line in lines {
        if line.len() < 2 {
            continue;
        }
        move_to(line[0])?;
        sleep(Duration::from_millis(50));
        left(MOUSEEVENTF_LEFTDOWN)?;
        sleep(Duration::from_millis(50));
        for pair in line.windows(2) {
            let (ax, ay) = pair[0];
            let (bx, by) = pair[1];
            let dx = (bx - ax) as f64;
            let dy = (by - ay) as f64;
            let steps = ((dx * dx + dy * dy).sqrt() / STEP_PX).ceil().max(1.0) as usize;
            for j in 1..=steps {
                let t = j as f64 / steps as f64;
                let x = (ax as f64 + dx * t).round() as i32;
                let y = (ay as f64 + dy * t).round() as i32;
                move_to((x, y))?;
                sleep(Duration::from_millis(EVENT_MS));
            }
            segments += 1;
        }
        left(MOUSEEVENTF_LEFTUP)?;
        sleep(Duration::from_millis(150));
    }
    Ok(segments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interpolation_stays_on_segment() {
        let a = (10.0, 20.0);
        let b = (16.0, 28.0);
        let steps = 4.0;
        let points: Vec<(i32, i32)> = (1..=4)
            .map(|j| {
                let t = j as f64 / steps;
                ((a.0 + (b.0 - a.0) * t).round() as i32, (a.1 + (b.1 - a.1) * t).round() as i32)
            })
            .collect();
        assert_eq!(points, vec![(12, 22), (13, 24), (15, 26), (16, 28)]);
    }

    #[test]
    fn zero_length_segment_still_clicks_once() {
        let dx = 0.0f64;
        let dy = 0.0f64;
        let steps = ((dx * dx + dy * dy).sqrt() / STEP_PX).ceil().max(1.0) as usize;
        assert_eq!(steps, 1);
    }
}
