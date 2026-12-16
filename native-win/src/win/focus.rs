//! The focus invariant: foreground window, keyboard focus and cursor position before and after
//! an op, and a best-effort restore of the foreground when something took it.

use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_MENU,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, IsIconic,
    SetForegroundWindow, ShowWindow, GUITHREADINFO, SW_RESTORE,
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

pub fn foreground() -> isize {
    unsafe { GetForegroundWindow().0 as isize }
}

fn key_input(vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 },
        },
    }
}

/// Brings `hwnd` to the foreground for the explicit `draw` exception. Background ops never call
/// this. Returns whether the window actually became the foreground window.
pub fn activate(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        if GetForegroundWindow() == hwnd {
            return true;
        }
        let me = GetCurrentThreadId();
        let mut attached = Vec::new();
        for t in [GetWindowThreadProcessId(GetForegroundWindow(), None), GetWindowThreadProcessId(hwnd, None)] {
            if t != 0 && t != me && !attached.contains(&t) && AttachThreadInput(me, t, true).as_bool() {
                attached.push(t);
            }
        }
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if GetForegroundWindow() != hwnd {
            // Windows may reject SetForegroundWindow from a non-foreground process. A synthetic
            // Alt tap clears that foreground lock; release it immediately in all cases.
            let down = key_input(VK_MENU, KEYBD_EVENT_FLAGS(0));
            let up = key_input(VK_MENU, KEYEVENTF_KEYUP);
            let _ = SendInput(&[down], std::mem::size_of::<INPUT>() as i32);
            let _ = SetForegroundWindow(hwnd);
            let _ = SendInput(&[up], std::mem::size_of::<INPUT>() as i32);
        }
        for t in attached {
            let _ = AttachThreadInput(me, t, false);
        }
    }
    for _ in 0..30 {
        if foreground() == hwnd.0 as isize {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    false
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
