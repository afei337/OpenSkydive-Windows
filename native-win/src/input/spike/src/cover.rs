//! The spike's own topmost window: holds the foreground so every target is in the background,
//! and moves over the target point for the "covered" rows.

use std::sync::mpsc;
use std::thread::sleep;
use std::time::Duration;
use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{GetStockObject, HBRUSH, GRAY_BRUSH};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT,
};
use windows::Win32::UI::WindowsAndMessaging::*;

unsafe extern "system" fn proc_(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    DefWindowProcW(h, m, w, l)
}

pub struct Cover {
    pub hwnd: HWND,
    pub home: (i32, i32, i32, i32),
}

unsafe impl Send for Cover {}

pub fn start(home: (i32, i32, i32, i32)) -> Cover {
    let (tx, rx) = mpsc::channel::<isize>();
    std::thread::spawn(move || unsafe {
        let inst = GetModuleHandleW(None).unwrap();
        let wc = WNDCLASSW {
            lpfnWndProc: Some(proc_),
            hInstance: inst.into(),
            lpszClassName: w!("OSDInputSpikeCover"),
            hbrBackground: HBRUSH(GetStockObject(GRAY_BRUSH).0),
            ..Default::default()
        };
        RegisterClassW(&wc);
        let h = CreateWindowExW(
            WS_EX_TOPMOST,
            w!("OSDInputSpikeCover"),
            w!("OpenSkydive input spike"),
            WS_POPUP | WS_VISIBLE | WS_BORDER,
            home.0, home.1, home.2, home.3,
            None, None, Some(inst.into()), None,
        )
        .unwrap();
        tx.send(h.0 as isize).unwrap();
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
    let h = HWND(rx.recv().unwrap() as *mut _);
    Cover { hwnd: h, home }
}

impl Cover {
    pub fn place(&self, x: i32, y: i32, w: i32, hgt: i32) {
        unsafe {
            let _ = SetWindowPos(self.hwnd, Some(HWND_TOPMOST), x, y, w, hgt, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        sleep(Duration::from_millis(120));
    }

    pub fn go_home(&self) {
        let (x, y, w, h) = self.home;
        self.place(x, y, w, h);
    }

    pub fn over(&self, x: i32, y: i32) {
        self.place(x - 120, y - 120, 240, 240);
    }

    /// Harness only: make the cover the foreground window. Uses one real click on the cover
    /// when the foreground lock refuses SetForegroundWindow, then puts the cursor back.
    pub fn take_foreground(&self) -> &'static str {
        unsafe {
            if GetForegroundWindow() == self.hwnd {
                return "already";
            }
            let _ = SetForegroundWindow(self.hwnd);
            sleep(Duration::from_millis(150));
            if GetForegroundWindow() == self.hwnd {
                return "set";
            }
            let mut old = POINT::default();
            let _ = GetCursorPos(&mut old);
            let mut r = RECT::default();
            let _ = GetWindowRect(self.hwnd, &mut r);
            let _ = SetCursorPos((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            let mk = |f| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dwFlags: f, ..Default::default() } } };
            SendInput(&[mk(MOUSEEVENTF_LEFTDOWN), mk(MOUSEEVENTF_LEFTUP)], std::mem::size_of::<INPUT>() as i32);
            sleep(Duration::from_millis(200));
            let _ = SetCursorPos(old.x, old.y);
            if GetForegroundWindow() == self.hwnd { "input" } else { "failed" }
        }
    }
}
