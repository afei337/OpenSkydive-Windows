//! Invariant snapshots (foreground, focus, cursor) and run header facts.

use std::ffi::c_void;
use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND, POINT};
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel,
    TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::CF_UNICODETEXT;
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::Threading::{GetCurrentProcess, GetCurrentProcessId, OpenProcessToken};
use windows::Win32::UI::HiDpi::{
    AreDpiAwarenessContextsEqual, GetThreadDpiAwarenessContext,
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorInfo, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId,
    CURSORINFO, CURSOR_SHOWING, GUITHREADINFO,
};

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Snap {
    pub fg: isize,
    pub focus: isize,
    pub cursor: (i32, i32),
    pub cursor_shown: bool,
    /// The target thread's own focus and active window (per-thread state, even in background).
    pub target_focus: isize,
    pub target_active: isize,
}

pub fn gui(tid: u32) -> GUITHREADINFO {
    let mut g = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    unsafe { let _ = GetGUIThreadInfo(tid, &mut g); }
    g
}

pub fn thread_of(hwnd: HWND) -> u32 {
    unsafe { GetWindowThreadProcessId(hwnd, None) }
}

pub fn snap(target: HWND) -> Snap {
    unsafe {
        let fg = GetForegroundWindow();
        let fg_info = gui(thread_of(fg));
        let t = gui(thread_of(target));
        let mut p = POINT::default();
        let _ = GetCursorPos(&mut p);
        let mut ci = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
        let _ = GetCursorInfo(&mut ci);
        Snap {
            fg: fg.0 as isize,
            focus: fg_info.hwndFocus.0 as isize,
            cursor: (p.x, p.y),
            cursor_shown: ci.flags.0 & CURSOR_SHOWING.0 != 0,
            target_focus: t.hwndFocus.0 as isize,
            target_active: t.hwndActive.0 as isize,
        }
    }
}

pub fn header() -> String {
    unsafe {
        let mut session = 0u32;
        let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut session);
        let pmv2 = AreDpiAwarenessContextsEqual(
            GetThreadDpiAwarenessContext(),
            DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        )
        .as_bool();
        format!(
            "{{\"header\":true,\"session\":{},\"integrity\":\"{}\",\"pmv2\":{}}}",
            session,
            integrity(),
            pmv2
        )
    }
}

fn integrity() -> String {
    unsafe {
        let mut tok = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut tok).is_err() {
            return "unknown".into();
        }
        let mut buf = vec![0u8; 256];
        let mut len = 0u32;
        if GetTokenInformation(tok, TokenIntegrityLevel, Some(buf.as_mut_ptr() as *mut c_void), 256, &mut len)
            .is_err()
        {
            return "unknown".into();
        }
        let label = &*(buf.as_ptr() as *const TOKEN_MANDATORY_LABEL);
        let n = *GetSidSubAuthorityCount(label.Label.Sid);
        let rid = *GetSidSubAuthority(label.Label.Sid, (n - 1) as u32);
        match rid {
            0x2000 => "medium".into(),
            0x3000 => "high".into(),
            0x1000 => "low".into(),
            0x4000 => "system".into(),
            r => format!("0x{r:x}"),
        }
    }
}

pub fn clip_get() -> Option<String> {
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32).is_err() {
            return None;
        }
        OpenClipboard(None).ok()?;
        let out = GetClipboardData(CF_UNICODETEXT.0 as u32).ok().and_then(|h| {
            let p = GlobalLock(HGLOBAL(h.0)) as *const u16;
            if p.is_null() {
                return None;
            }
            let mut n = 0;
            while *p.add(n) != 0 {
                n += 1;
            }
            let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
            let _ = GlobalUnlock(HGLOBAL(h.0));
            Some(s)
        });
        let _ = CloseClipboard();
        out
    }
}

pub fn clip_set(text: &str) -> bool {
    unsafe {
        let w: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        for _ in 0..20 {
            if OpenClipboard(None).is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let _ = EmptyClipboard();
        let Ok(h) = GlobalAlloc(GMEM_MOVEABLE, w.len() * 2) else { let _ = CloseClipboard(); return false };
        let p = GlobalLock(h) as *mut u16;
        std::ptr::copy_nonoverlapping(w.as_ptr(), p, w.len());
        let _ = GlobalUnlock(h);
        let ok = SetClipboardData(CF_UNICODETEXT.0 as u32, Some(HANDLE(h.0))).is_ok();
        let _ = CloseClipboard();
        ok
    }
}
