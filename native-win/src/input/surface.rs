//! Which background input a window accepts, from its class (docs/windows-input-spike.md), and
//! which window under a point or with keyboard focus is the one to send to.

use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::WindowsAndMessaging::{
    ChildWindowFromPointEx, GetClassNameW, GetGUIThreadInfo, GetWindowRect, GetWindowThreadProcessId,
    CWP_SKIPDISABLED, CWP_SKIPINVISIBLE, CWP_SKIPTRANSPARENT, GUITHREADINFO,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Classic Win32 and DirectUI (Explorer) windows: posted mouse, wheel, char and key messages land.
    Message,
    /// XAML (UWP CoreWindow, WinUI 3 content bridges): posted mouse and key-down messages are
    /// ignored; WM_CHAR lands; clicks go through MSAA.
    Xaml,
    /// Chromium and Electron: no posted message or MSAA action lands in the background.
    Chromium,
}

pub fn kind_of_class(class: &str) -> Kind {
    const XAML: &[&str] = &[
        "Windows.UI.Core.CoreWindow",
        "ApplicationFrameWindow",
        "ApplicationFrameInputSinkWindow",
        "Windows.UI.Input.InputSite.WindowClass",
        "Windows.UI.Composition.DesktopWindowContentBridge",
    ];
    if class.starts_with("Chrome_") || class == "Intermediate D3D Window" || class.starts_with("CefBrowserWindow") {
        Kind::Chromium
    } else if XAML.contains(&class) || class.starts_with("Microsoft.UI.Content.") || class.starts_with("Microsoft.UI.Input.") {
        Kind::Xaml
    } else {
        Kind::Message
    }
}

pub fn kind(h: HWND) -> Kind {
    kind_of_class(&class(h))
}

pub fn class(h: HWND) -> String {
    let mut b = [0u16; 128];
    let n = unsafe { GetClassNameW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut core::ffi::c_void)
}

/// Deepest child of `top` under the screen point. Other apps' windows on top are ignored, so a
/// covered window still gets its own control.
pub fn child_at(top: HWND, x: i32, y: i32) -> HWND {
    let mut cur = top;
    for _ in 0..32 {
        let mut p = POINT { x, y };
        unsafe {
            let _ = ScreenToClient(cur, &mut p);
            let c = ChildWindowFromPointEx(cur, p, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
            if c.0.is_null() || c == cur {
                break;
            }
            cur = c;
        }
    }
    cur
}

pub fn client(h: HWND, x: i32, y: i32) -> (i32, i32) {
    let mut p = POINT { x, y };
    unsafe {
        let _ = ScreenToClient(h, &mut p);
    }
    (p.x, p.y)
}

fn thread_focus(h: HWND) -> HWND {
    unsafe {
        let tid = GetWindowThreadProcessId(h, None);
        let mut g = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        if GetGUIThreadInfo(tid, &mut g).is_ok() {
            g.hwndFocus
        } else {
            HWND::default()
        }
    }
}

/// The window holding keyboard focus inside the target's own GUI thread, which every thread keeps
/// even in the background. A UWP frame's focus lives in its CoreWindow's thread (another process).
pub fn focus_of(top: HWND) -> HWND {
    let f = thread_focus(top);
    if !f.0.is_null() && f != top {
        return f;
    }
    let mut r = RECT::default();
    unsafe {
        let _ = GetWindowRect(top, &mut r);
    }
    let c = child_at(top, (r.left + r.right) / 2, (r.top + r.bottom) / 2);
    let f2 = thread_focus(c);
    if !f2.0.is_null() {
        f2
    } else if !f.0.is_null() {
        f
    } else {
        c
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classes() {
        assert_eq!(kind_of_class("Button"), Kind::Message);
        assert_eq!(kind_of_class("DirectUIHWND"), Kind::Message);
        assert_eq!(kind_of_class("RichEditD2DPT"), Kind::Message);
        assert_eq!(kind_of_class("Windows.UI.Core.CoreWindow"), Kind::Xaml);
        assert_eq!(kind_of_class("Microsoft.UI.Content.DesktopChildSiteBridge"), Kind::Xaml);
        assert_eq!(kind_of_class("Chrome_WidgetWin_1"), Kind::Chromium);
        assert_eq!(kind_of_class("Chrome_RenderWidgetHostHWND"), Kind::Chromium);
    }
}
