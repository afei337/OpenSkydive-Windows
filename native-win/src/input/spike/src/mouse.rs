//! Pointer methods under test. Every point is in screen physical pixels.

use crate::uia::{self, Uia};
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::Controls::{
    CreateSyntheticPointerDevice, DestroySyntheticPointerDevice, POINTER_FEEDBACK_NONE,
    POINTER_TYPE_INFO, POINTER_TYPE_INFO_0,
};
use windows::Win32::UI::Input::Pointer::{
    InjectSyntheticPointerInput, POINTER_FLAG_DOWN, POINTER_FLAG_INCONTACT, POINTER_FLAG_INRANGE,
    POINTER_FLAG_UP, POINTER_TOUCH_INFO,
};
use windows::Win32::UI::WindowsAndMessaging::*;

const MK_LBUTTON: usize = 0x0001;

pub const CLICK_METHODS: &[&str] = &["uia-noop", "msaa-action", "msaa-top", "msaa-select", "send-child", "post-rwh", "post-child", "post-top", "uia-point", "uia-walk", "touch", "pointer-msg"];

fn lp(x: i32, y: i32) -> LPARAM {
    LPARAM(((y as u16 as isize) << 16) | (x as u16 as isize))
}

/// Deepest child of `top` under the screen point, ignoring windows of other apps above it.
pub fn child_at(top: HWND, x: i32, y: i32) -> HWND {
    unsafe {
        let mut cur = top;
        for _ in 0..32 {
            let mut p = POINT { x, y };
            let _ = ScreenToClient(cur, &mut p);
            let c = ChildWindowFromPointEx(cur, p, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
            if c.0.is_null() || c == cur {
                break;
            }
            cur = c;
        }
        cur
    }
}

pub fn client(h: HWND, x: i32, y: i32) -> (i32, i32) {
    let mut p = POINT { x, y };
    unsafe { let _ = ScreenToClient(h, &mut p); }
    (p.x, p.y)
}

fn post(h: HWND, m: u32, w: usize, l: LPARAM) {
    unsafe { let _ = PostMessageW(Some(h), m, WPARAM(w), l); }
}

pub fn post_click(h: HWND, x: i32, y: i32, count: u32) {
    let (cx, cy) = client(h, x, y);
    post(h, WM_MOUSEMOVE, 0, lp(cx, cy));
    for i in 0..count {
        let down = if i == 0 { WM_LBUTTONDOWN } else { WM_LBUTTONDBLCLK };
        post(h, down, MK_LBUTTON, lp(cx, cy));
        post(h, WM_LBUTTONUP, 0, lp(cx, cy));
    }
}

pub fn post_drag(h: HWND, from: (i32, i32), to: (i32, i32)) {
    let (fx, fy) = client(h, from.0, from.1);
    let (tx, ty) = client(h, to.0, to.1);
    post(h, WM_MOUSEMOVE, 0, lp(fx, fy));
    post(h, WM_LBUTTONDOWN, MK_LBUTTON, lp(fx, fy));
    for s in 1..=8 {
        let x = fx + (tx - fx) * s / 8;
        let y = fy + (ty - fy) * s / 8;
        sleep(Duration::from_millis(15));
        post(h, WM_MOUSEMOVE, MK_LBUTTON, lp(x, y));
    }
    post(h, WM_LBUTTONUP, 0, lp(tx, ty));
}

/// WM_MOUSEWHEEL carries screen coordinates.
pub fn post_wheel(h: HWND, x: i32, y: i32, notches: i32) {
    let delta = (-notches * WHEEL_DELTA as i32) as i16 as u16 as usize;
    for _ in 0..1 {
        post(h, WM_MOUSEWHEEL, delta << 16, lp(x, y));
    }
}

fn pointer_msg(h: HWND, x: i32, y: i32) {
    // pointer id 1, flags in the high word: NEW|INRANGE|INCONTACT|FIRSTBUTTON|PRIMARY
    let down_flags = 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x2000;
    post(h, WM_POINTERDOWN, (down_flags << 16) | 1, lp(x, y));
    post(h, WM_POINTERUP, (0x0002 << 16) | 1, lp(x, y));
}

fn touch(x: i32, y: i32) -> Result<(), String> {
    unsafe {
        let dev = CreateSyntheticPointerDevice(windows::Win32::UI::WindowsAndMessaging::PT_TOUCH, 1, POINTER_FEEDBACK_NONE)
            .map_err(|e| format!("device: {e}"))?;
        let mut info = POINTER_TOUCH_INFO::default();
        info.pointerInfo.pointerType = PT_TOUCH;
        info.pointerInfo.pointerId = 0;
        info.pointerInfo.ptPixelLocation = POINT { x, y };
        info.pointerInfo.pointerFlags = POINTER_FLAG_DOWN | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT;
        let mut ti = POINTER_TYPE_INFO { r#type: PT_TOUCH, Anonymous: POINTER_TYPE_INFO_0 { touchInfo: info } };
        let r1 = InjectSyntheticPointerInput(dev, &[ti]);
        sleep(Duration::from_millis(30));
        info.pointerInfo.pointerFlags = POINTER_FLAG_UP;
        ti.Anonymous.touchInfo = info;
        let r2 = InjectSyntheticPointerInput(dev, &[ti]);
        sleep(Duration::from_millis(50));
        DestroySyntheticPointerDevice(dev);
        r1.and(r2).map_err(|e| format!("inject: {e}"))
    }
}

/// Run one click method; returns a note (what was hit or used) or an error.
pub fn click(m: &str, u: &Uia, top: HWND, x: i32, y: i32) -> Result<String, String> {
    match m {
        "post-child" => {
            let c = child_at(top, x, y);
            post_click(c, x, y, 1);
            Ok(format!("hwnd {:x} {}", c.0 as usize, class(c)))
        }
        "post-top" => {
            post_click(top, x, y, 1);
            Ok(format!("hwnd {:x} {}", top.0 as usize, class(top)))
        }
        "uia-point" => {
            let e = u.at_point(x, y).ok_or("no element")?;
            let how = uia::act(&e).ok_or_else(|| format!("no pattern on {}", uia::describe(&e)))?;
            Ok(format!("{how} {}", uia::describe(&e)))
        }
        "uia-walk" => {
            let e = u.at_point_in(top, x, y).ok_or("no element")?;
            let how = uia::act(&e).ok_or_else(|| format!("no pattern on {}", uia::describe(&e)))?;
            Ok(format!("{how} {}", uia::describe(&e)))
        }
        "msaa-action" => crate::msaa::default_action(child_at(top, x, y), x, y),
        "msaa-top" => crate::msaa::default_action(top, x, y),
        "msaa-select" => crate::msaa::select(child_at(top, x, y), x, y),
        "send-child" => {
            let c = child_at(top, x, y);
            send_click(c, x, y);
            Ok(format!("hwnd {:x} {}", c.0 as usize, class(c)))
        }
        "post-rwh" => {
            let c = rwh(top).ok_or("no Chrome_RenderWidgetHostHWND")?;
            post_click(c, x, y, 1);
            Ok(format!("hwnd {:x} {}", c.0 as usize, class(c)))
        }
        "uia-noop" => u.at_point_in(top, x, y).map(|e| uia::describe(&e)).ok_or("no element".into()),
        "touch" => touch(x, y).map(|_| "injected".into()),
        "pointer-msg" => {
            let c = child_at(top, x, y);
            pointer_msg(c, x, y);
            Ok(format!("hwnd {:x} {}", c.0 as usize, class(c)))
        }
        _ => Err(format!("unknown method {m}")),
    }
}

pub fn class(h: HWND) -> String {
    let mut b = [0u16; 128];
    let n = unsafe { GetClassNameW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

/// Same messages as `post_click`, sent synchronously.
pub fn send_click(h: HWND, x: i32, y: i32) {
    let (cx, cy) = client(h, x, y);
    for (m, w) in [(WM_MOUSEMOVE, 0), (WM_LBUTTONDOWN, MK_LBUTTON), (WM_LBUTTONUP, 0)] {
        let mut r = 0usize;
        unsafe { let _ = SendMessageTimeoutW(h, m, WPARAM(w), lp(cx, cy), SMTO_ABORTIFHUNG, 1000, Some(&mut r)); }
    }
}

/// Chromium's legacy render-widget child window, when it exists.
pub fn rwh(top: HWND) -> Option<HWND> {
    unsafe {
        let mut found = None;
        let _ = EnumChildWindows(Some(top), Some(cb), LPARAM(&mut found as *mut Option<HWND> as isize));
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> windows::core::BOOL {
            if class(h) == "Chrome_RenderWidgetHostHWND" {
                *(l.0 as *mut Option<HWND>) = Some(h);
                return false.into();
            }
            true.into()
        }
        found
    }
}
