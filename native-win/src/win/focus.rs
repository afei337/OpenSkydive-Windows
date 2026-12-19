//! The focus invariant: foreground window, keyboard focus and cursor position before and after
//! an op, and a best-effort restore of the foreground when something took it.

use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, SetForegroundWindow, SwitchToThisWindow, GUITHREADINFO,
};
use windows::Win32::System::Threading::AttachThreadInput;
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Snapshot {
    pub foreground: isize,
    pub focus: isize,
    pub cursor: (i32, i32),
}

pub fn snapshot() -> Snapshot {
    unsafe {
        let fg = GetForegroundWindow();
        let tid = GetWindowThreadProcessId(fg, None);
        let mut gti = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        let focus = if GetGUIThreadInfo(tid, &mut gti).is_ok() { gti.hwndFocus.0 as isize } else { 0 };
        let mut p = POINT::default();
        let _ = GetCursorPos(&mut p);
        Snapshot { foreground: fg.0 as isize, focus, cursor: (p.x, p.y) }
    }
}

impl Snapshot {
    /// What changed between `self` (before) and `after`, as short words.
    pub fn diff(&self, after: &Snapshot) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.foreground != after.foreground {
            out.push("foreground");
        }
        if self.focus != after.focus {
            out.push("focus");
        }
        if self.cursor != after.cursor {
            out.push("cursor");
        }
        out
    }
}

/// Gives the foreground and the keyboard focus back to what `prev` recorded. A background
/// process may not set the foreground on its own, so it borrows the input queues of the
/// window that now holds the foreground and of the window it restores.
pub fn restore(prev: &Snapshot) -> bool {
    if prev.foreground == 0 {
        return false;
    }
    let fg = HWND(prev.foreground as *mut core::ffi::c_void);
    unsafe {
        let me = GetCurrentThreadId();
        let mut attached = Vec::new();
        for t in [GetWindowThreadProcessId(GetForegroundWindow(), None), GetWindowThreadProcessId(fg, None)] {
            if t != 0 && t != me && !attached.contains(&t) && AttachThreadInput(me, t, true).as_bool() {
                attached.push(t);
            }
        }
        if GetForegroundWindow() != fg {
            let _ = SetForegroundWindow(fg);
        }
        // SetForegroundWindow has no effect on a window of a higher integrity level (an elevated
        // app): the shell's own switch still works there.
        if GetForegroundWindow() != fg {
            SwitchToThisWindow(fg, true);
        }
        if prev.focus != 0 {
            let _ = SetFocus(Some(HWND(prev.focus as *mut core::ffi::c_void)));
        }
        for t in attached {
            let _ = AttachThreadInput(me, t, false);
        }
    }
    let now = snapshot();
    now.foreground == prev.foreground && now.focus == prev.focus
}
