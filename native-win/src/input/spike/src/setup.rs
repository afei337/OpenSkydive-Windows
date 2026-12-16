//! Launch the matrix apps without touching windows the spike did not open (HWND diff).

use std::collections::HashSet;
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::*;

pub fn top_windows() -> Vec<HWND> {
    unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> BOOL {
        let v = &mut *(l.0 as *mut Vec<HWND>);
        if IsWindowVisible(h).as_bool() {
            v.push(h);
        }
        true.into()
    }
    let mut v: Vec<HWND> = Vec::new();
    unsafe { let _ = EnumWindows(Some(cb), LPARAM(&mut v as *mut _ as isize)); }
    v
}

pub fn title(h: HWND) -> String {
    let mut b = [0u16; 256];
    let n = unsafe { GetWindowTextW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub fn image(h: HWND) -> String {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
        let mut b = [0u16; 512];
        let mut n = b.len() as u32;
        let ok = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(b.as_mut_ptr()), &mut n).is_ok();
        let _ = CloseHandle(p);
        if !ok {
            return String::new();
        }
        let full = String::from_utf16_lossy(&b[..n as usize]);
        full.rsplit('\\').next().unwrap_or("").to_ascii_lowercase()
    }
}

pub fn launch(file: &str, args: &str) {
    unsafe {
        let a = HSTRING::from(args);
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(file),
            if args.is_empty() { PCWSTR::null() } else { PCWSTR(a.as_ptr()) },
            PCWSTR::null(),
            SW_SHOWNOACTIVATE,
        );
    }
}

/// Wait for a new visible top-level window that `want` accepts.
pub fn wait_new(before: &HashSet<isize>, secs: u64, want: impl Fn(HWND) -> bool) -> Option<HWND> {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(secs) {
        for h in top_windows() {
            if !before.contains(&(h.0 as isize)) && want(h) {
                sleep(Duration::from_millis(1500));
                return Some(h);
            }
        }
        sleep(Duration::from_millis(200));
    }
    None
}

pub fn snapshot() -> HashSet<isize> {
    top_windows().into_iter().map(|h| h.0 as isize).collect()
}

pub fn place(h: HWND, x: i32, y: i32, w: i32, hgt: i32) {
    unsafe {
        if IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
        }
        let flags = SWP_NOACTIVATE | SWP_NOZORDER | if w == 0 { SWP_NOSIZE } else { SET_WINDOW_POS_FLAGS(0) };
        let _ = SetWindowPos(h, None, x, y, w, hgt, flags);
    }
}

pub fn close(h: HWND) {
    unsafe { let _ = PostMessageW(Some(h), WM_CLOSE, WPARAM(0), LPARAM(0)); }
}

pub struct Opened {
    pub name: &'static str,
    pub hwnd: HWND,
}

/// Open every surface; a surface that does not appear is reported and skipped.
pub fn open_all(dir: &str, cursor: &str, only: &Option<String>) -> Vec<Opened> {
    let mut out = Vec::new();
    let want = |n: &str| only.as_deref().map_or(true, |o| o.split(',').any(|x| x == n));
    let mut go = |name: &'static str, file: String, args: String, pred: &dyn Fn(HWND) -> bool, secs: u64| {
        if !want(name) {
            return;
        }
        let before = snapshot();
        launch(&file, &args);
        match wait_new(&before, secs, pred) {
            Some(h) => out.push(Opened { name, hwnd: h }),
            None => println!("{{\"setup\":\"{name}\",\"error\":\"no new window\"}}"),
        }
    };
    go("charmap", "charmap.exe".into(), String::new(), &|h| image(h) == "charmap.exe", 10);
    go("calc", "calc.exe".into(), String::new(), &|h| {
        let t = title(h);
        crate::mouse::class(h) == "ApplicationFrameWindow" && (t.contains("Calculator") || t.contains("计算器"))
    }, 15);
    let notes = format!("{dir}\\osd-spike-notes-{}.txt", std::process::id());
    let _ = std::fs::copy(format!("{dir}\\osd-spike-notes.txt"), &notes);
    go("notepad", "notepad.exe".into(), format!("\"{notes}\""), &|h| {
        image(h) == "notepad.exe" && title(h).contains("osd-spike")
    }, 15);
    go("explorer", "explorer.exe".into(), format!("\"{dir}\\files\""), &|h| {
        crate::mouse::class(h) == "CabinetWClass"
    }, 15);
    if !cursor.is_empty() {
        go("cursor", cursor.into(),
            format!("--force-renderer-accessibility --user-data-dir \"{dir}\\cursor-ud\" --new-window \"{dir}\\osd-spike.js\""),
            &|h| image(h) == "cursor.exe" && title(h).contains("osd-spike"), 45);
    }
    out
}
