//! Top-level windows: enumeration, owner process (UWP frames included), title, frame bounds.

use windows::core::{BOOL, HSTRING, PCWSTR};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GetClassNameW, GetClientRect, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, GWL_EXSTYLE, GW_ENABLEDPOPUP, GW_OWNER,
    WS_EX_TOOLWINDOW,
};

pub fn hwnd_from(id: i64) -> HWND {
    HWND(id as isize as *mut core::ffi::c_void)
}

pub fn hwnd_id(h: HWND) -> i64 {
    h.0 as isize as i64
}

pub fn is_window(h: HWND) -> bool {
    unsafe { IsWindow(Some(h)) }.as_bool()
}

unsafe extern "system" fn collect(h: HWND, lp: LPARAM) -> BOOL {
    let v = &mut *(lp.0 as *mut Vec<HWND>);
    v.push(h);
    true.into()
}

/// All top-level windows, front to back.
pub fn top_windows() -> Vec<HWND> {
    let mut v: Vec<HWND> = Vec::new();
    let _ = unsafe { EnumWindows(Some(collect), LPARAM(&mut v as *mut _ as isize)) };
    v
}

fn children(h: HWND) -> Vec<HWND> {
    let mut v: Vec<HWND> = Vec::new();
    let _ = unsafe { EnumChildWindows(Some(h), Some(collect), LPARAM(&mut v as *mut _ as isize)) };
    v
}

pub fn class_name(h: HWND) -> String {
    let mut b = [0u16; 256];
    let n = unsafe { GetClassNameW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub fn title(h: HWND) -> String {
    let mut b = vec![0u16; 1024];
    let n = unsafe { GetWindowTextW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub fn raw_pid(h: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    pid
}

/// Owner process of a top-level window. A UWP frame (`ApplicationFrameWindow`, owned by
/// ApplicationFrameHost.exe) belongs to the process of its `Windows.UI.Core.CoreWindow` child.
pub fn owner_pid(h: HWND) -> u32 {
    let pid = raw_pid(h);
    if class_name(h) == "ApplicationFrameWindow" {
        for c in children(h) {
            let cp = raw_pid(c);
            if cp != pid && class_name(c) == "Windows.UI.Core.CoreWindow" {
                return cp;
            }
        }
        if let Some(cp) = detached_core(h) {
            return cp;
        }
    }
    pid
}

/// A UWP app's CoreWindow is not always a child of its frame: Calculator's can be a cloaked
/// top-level window of its own. Match it by title, then by the client size closest to the frame's.
fn detached_core(frame: HWND) -> Option<u32> {
    let t = title(frame);
    if t.is_empty() {
        return None;
    }
    let size = |h: HWND| {
        let mut r = RECT::default();
        let _ = unsafe { GetClientRect(h, &mut r) };
        (r.right - r.left, r.bottom - r.top)
    };
    let (fw, fh) = size(frame);
    top_windows()
        .into_iter()
        .filter(|&c| class_name(c) == "Windows.UI.Core.CoreWindow" && title(c) == t)
        .min_by_key(|&c| {
            let (w, h) = size(c);
            (w - fw).abs() + (h - fh).abs()
        })
        .map(raw_pid)
}

pub fn cloaked(h: HWND) -> bool {
    let mut v = 0u32;
    unsafe { DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut v as *mut _ as *mut _, 4) }.is_ok() && v != 0
}

pub fn minimized(h: HWND) -> bool {
    unsafe { IsIconic(h) }.as_bool()
}

/// A window a person would call the app's window: visible, not cloaked, unowned, not a tool window.
pub fn is_app_window(h: HWND) -> bool {
    unsafe {
        if !IsWindowVisible(h).as_bool() || GetWindow(h, GW_OWNER).is_ok_and(|o| !o.is_invalid()) {
            return false;
        }
        if (GetWindowLongW(h, GWL_EXSTYLE) as u32) & WS_EX_TOOLWINDOW.0 != 0 {
            return false;
        }
    }
    !cloaked(h)
}

/// Frame in virtual-screen physical pixels without the invisible resize border.
pub fn frame_rect(h: HWND) -> RECT {
    let mut r = RECT::default();
    let ok = unsafe {
        DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32)
    };
    if ok.is_err() || r.right <= r.left {
        let _ = unsafe { GetWindowRect(h, &mut r) };
    }
    r
}

pub fn window_rect(h: HWND) -> RECT {
    let mut r = RECT::default();
    let _ = unsafe { GetWindowRect(h, &mut r) };
    r
}

pub fn dpi_scale(h: HWND) -> f64 {
    let dpi = unsafe { GetDpiForWindow(h) };
    if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 }
}

/// The app's main window: the frontmost app window of the process with a real size, else
/// its frontmost app window (possibly minimized). A window disabled by a modal dialog it owns (an
/// update prompt, a confirmation) gives that dialog instead: input to the disabled window does
/// nothing, and a frame of it shows a dimmed window without the dialog the user sees.
pub fn main_window(pid: u32) -> Option<HWND> {
    let wins: Vec<HWND> = top_windows().into_iter().filter(|&h| is_app_window(h) && owner_pid(h) == pid).collect();
    wins.iter()
        .copied()
        .find(|&h| {
            let r = frame_rect(h);
            !minimized(h) && r.right - r.left > 1 && r.bottom - r.top > 1
        })
        .or_else(|| wins.first().copied())
        .map(|h| modal_dialog(h, pid).unwrap_or(h))
}

/// A hidden top-level window that would be the app's window if shown (the same rules as
/// `is_app_window`, minus visibility): e.g. WeChat 4.x after its window was closed to the tray.
/// Used to show a running app again instead of launching its exe a second time.
pub fn hidden_app_window(pid: u32) -> Option<HWND> {
    top_windows().into_iter().find(|&h| {
        let cls = class_name(h).to_lowercase();
        raw_pid(h) == pid
            && !unsafe { IsWindowVisible(h).as_bool() }
            && !unsafe { GetWindow(h, GW_OWNER) }.is_ok_and(|o| !o.is_invalid())
            && ((unsafe { GetWindowLongW(h, GWL_EXSTYLE) } as u32) & WS_EX_TOOLWINDOW.0) == 0
            && !cloaked(h)
            && !title(h).trim().is_empty()
            && !cls.contains("messagewindow")
            && !cls.contains("trayicon")
    })
}

/// The enabled popup a disabled window owns (its modal dialog), when it is visible and the app's own.
fn modal_dialog(h: HWND, pid: u32) -> Option<HWND> {
    if unsafe { IsWindowEnabled(h) }.as_bool() {
        return None;
    }
    let p = unsafe { GetWindow(h, GW_ENABLEDPOPUP) }.ok()?;
    let r = frame_rect(p);
    let real = !p.is_invalid() && p != h && unsafe { IsWindowVisible(p) }.as_bool() && !cloaked(p) && owner_pid(p) == pid;
    (real && r.right - r.left > 1 && r.bottom - r.top > 1).then_some(p)
}

/// Full path of a process image, if it can be queried at our integrity.
pub fn image_path(pid: u32) -> Option<String> {
    let p = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = vec![0u16; 1024];
    let mut len = buf.len() as u32;
    let r = unsafe { QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len) };
    let _ = unsafe { CloseHandle(p) };
    r.ok().map(|_| String::from_utf16_lossy(&buf[..len as usize]))
}

/// FileDescription from the image's version resource.
pub fn file_description(path: &str) -> Option<String> {
    let wpath = HSTRING::from(path);
    unsafe {
        let size = GetFileVersionInfoSizeW(PCWSTR(wpath.as_ptr()), None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(PCWSTR(wpath.as_ptr()), None, size, data.as_mut_ptr().cast()).ok()?;
        let mut p: *mut core::ffi::c_void = std::ptr::null_mut();
        let mut n = 0u32;
        let tr = HSTRING::from("\\VarFileInfo\\Translation");
        let (lang, cp) = if VerQueryValueW(data.as_ptr().cast(), PCWSTR(tr.as_ptr()), &mut p, &mut n).as_bool() && n >= 4 {
            let w = p as *const u16;
            (*w, *w.add(1))
        } else {
            (0x0409, 0x04B0)
        };
        let key = HSTRING::from(format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\FileDescription"));
        if !VerQueryValueW(data.as_ptr().cast(), PCWSTR(key.as_ptr()), &mut p, &mut n).as_bool() || n == 0 {
            return None;
        }
        let s = std::slice::from_raw_parts(p as *const u16, n as usize);
        Some(String::from_utf16_lossy(s).trim_end_matches('\0').to_string())
    }
}

/// The primary taskbar (`Shell_TrayWnd`), if the shell runs.
pub fn taskbar() -> Option<HWND> {
    let cls = HSTRING::from("Shell_TrayWnd");
    unsafe { windows::Win32::UI::WindowsAndMessaging::FindWindowW(PCWSTR(cls.as_ptr()), PCWSTR::null()) }.ok().filter(|h| !h.is_invalid())
}
