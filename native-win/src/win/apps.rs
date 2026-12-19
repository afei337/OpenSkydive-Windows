//! Resolves an `app` argument to a running process and its main window, launching the app in
//! the background when it is not running (docs/windows-executor.md, "What `app` names").

use super::shared::GATE;
use super::{focus, geom, launch, session};
use crate::appname::{self, AppQuery};
use crate::error::OpError;
use std::time::{Duration, Instant};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HWND};

use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

#[derive(Debug, Clone)]
pub struct ResolvedApp {
    pub pid: u32,
    /// Main top-level window (a UWP app's ApplicationFrameWindow), if it has one.
    pub hwnd: Option<HWND>,
    /// Lower-case image name, `calculatorapp.exe`.
    pub image: String,
    /// A launch took the foreground (and the helper tried to give it back).
    pub focus_taken: bool,
}

const LAUNCH_WAIT: Duration = Duration::from_secs(12);

pub fn processes() -> Vec<(u32, String)> {
    let mut out = Vec::new();
    let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else { return out };
    let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut ok = unsafe { Process32FirstW(snap, &mut e) }.is_ok();
    while ok {
        let n = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
        out.push((e.th32ProcessID, String::from_utf16_lossy(&e.szExeFile[..n]).to_lowercase()));
        ok = unsafe { Process32NextW(snap, &mut e) }.is_ok();
    }
    let _ = unsafe { CloseHandle(snap) };
    out
}

pub fn aumid_of(pid: u32) -> Option<String> {
    let p = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = vec![0u16; 512];
    let mut len = buf.len() as u32;
    let r = unsafe { GetApplicationUserModelId(p, &mut len, Some(PWSTR(buf.as_mut_ptr()))) };
    let _ = unsafe { CloseHandle(p) };
    (r.0 == 0 && len > 1).then(|| String::from_utf16_lossy(&buf[..len as usize - 1]))
}

fn make(pid: u32, image: String) -> ResolvedApp {
    ResolvedApp { pid, hwnd: geom::main_window(pid), image, focus_taken: false }
}

/// Among candidate pids: one with an app window beats one without, and one we can drive
/// (integrity not above ours) beats an elevated one; ties keep the first.
fn pick(cands: Vec<(u32, String)>) -> Option<ResolvedApp> {
    let own = session::own_integrity();
    let mut best: Option<(u8, ResolvedApp)> = None;
    for (pid, image) in cands {
        let app = make(pid, image);
        let drivable = session::integrity_of(pid).is_some_and(|r| r <= own);
        let rank = 2 * app.hwnd.is_some() as u8 + drivable as u8;
        if best.as_ref().is_none_or(|(r, _)| rank > *r) {
            best = Some((rank, app));
        }
        if rank == 3 {
            break;
        }
    }
    best.map(|(_, a)| a)
}

fn by_image(image: &str) -> Option<ResolvedApp> {
    pick(processes().into_iter().filter(|(_, i)| i == image).collect())
}

fn by_path(path: &str) -> Option<ResolvedApp> {
    let want = path.replace('/', "\\").to_lowercase();
    let image = appname::image_of_path(path);
    let cands = processes()
        .into_iter()
        .filter(|(pid, i)| *i == image && geom::image_path(*pid).is_some_and(|p| p.to_lowercase() == want))
        .collect();
    pick(cands)
}

/// Processes that own an app window are checked first: reading every process's AUMID is slow.
fn by_aumid(aumid: &str) -> Option<ResolvedApp> {
    let is = |pid: u32| aumid_of(pid).is_some_and(|a| a.eq_ignore_ascii_case(aumid));
    let all = processes();
    let owners: std::collections::HashSet<u32> =
        geom::top_windows().into_iter().filter(|&h| geom::is_app_window(h)).map(geom::owner_pid).collect();
    let with_window: Vec<_> = all.iter().filter(|(p, _)| owners.contains(p) && is(*p)).cloned().collect();
    if !with_window.is_empty() {
        return pick(with_window);
    }
    pick(all.into_iter().filter(|(p, _)| !owners.contains(p) && is(*p)).collect())
}

/// A running app with an app window whose title is the query text, else one whose process
/// FileDescription is the query. Every window of a process is checked by title: a shared helper
/// process (WeChatAppEx: the search window and a mini-program window) keeps several at once.
fn by_text(name: &str) -> Option<ResolvedApp> {
    let images: std::collections::HashMap<u32, String> = processes().into_iter().collect();
    let windows: Vec<_> = geom::top_windows().into_iter().filter(|&h| geom::is_app_window(h)).collect();
    for &h in &windows {
        if appname::text_matches(name, &geom::title(h)) {
            let pid = geom::owner_pid(h);
            // The matched window itself: a helper process can own several (WeChatAppEx: the search
            // window and a mini-program window); make(pid) would pick the frontmost one instead.
            return Some(ResolvedApp { pid, hwnd: Some(h), image: images.get(&pid).cloned().unwrap_or_default(), focus_taken: false });
        }
    }
    let mut seen = std::collections::HashSet::new();
    for &h in &windows {
        let pid = geom::owner_pid(h);
        if !seen.insert(pid) {
            continue;
        }
        let desc = geom::image_path(pid).and_then(|p| geom::file_description(&p)).unwrap_or_default();
        if appname::text_matches(name, &desc) {
            return Some(make(pid, images.get(&pid).cloned().unwrap_or_default()));
        }
    }
    None
}

fn wait_for(find: impl Fn() -> Option<ResolvedApp>) -> Option<ResolvedApp> {
    let start = Instant::now();
    let mut last = None;
    while start.elapsed() < LAUNCH_WAIT {
        if let Some(a) = find() {
            if a.hwnd.is_some() {
                return Some(a);
            }
            last = Some(a);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    last
}

fn running(q: &AppQuery) -> Option<ResolvedApp> {
    match q {
        AppQuery::ExePath(p) => by_path(p),
        AppQuery::Aumid(a) => by_aumid(a),
        AppQuery::Image { image, name } => {
            let img = by_image(image);
            if img.as_ref().is_some_and(|a| a.hwnd.is_some()) { img } else { by_text(name).or(img) }
        }
    }
}

/// The running app `raw` names, never launching it (the `pid` and `quit` ops).
pub fn find_running(raw: &str) -> Result<Option<ResolvedApp>, OpError> {
    let q = appname::parse(raw).ok_or_else(|| OpError::InvalidArgs("missing app".into()))?;
    Ok(running(&q))
}

/// The running app `q` names when it has a window to act on (Ok), else the windowless process
/// that is running, if any (Err).
fn ready(q: &AppQuery) -> Result<ResolvedApp, Option<ResolvedApp>> {
    match running(q) {
        Some(a) if a.hwnd.is_some() => Ok(a),
        // The shell with no folder window open: its taskbar is the window (doctor's probe).
        Some(mut a) if a.image == "explorer.exe" => {
            a.hwnd = geom::taskbar().filter(|&h| geom::raw_pid(h) == a.pid);
            if a.hwnd.is_some() { Ok(a) } else { Err(Some(a)) }
        }
        other => Err(other),
    }
}

pub fn resolve(raw: &str) -> Result<ResolvedApp, OpError> {
    let q = appname::parse(raw).ok_or_else(|| OpError::InvalidArgs("missing app".into()))?;
    if let Ok(a) = ready(&q) {
        return Ok(a);
    }
    // A launch may take the foreground: it runs alone, and once alone the app is looked for again,
    // since another request may have started it meanwhile (two cursors never start it twice).
    let _alone = GATE.exclusive();
    // A running app without a window (File Explorer's shell process, a tray app) is started
    // again, which opens its window.
    let windowless = match ready(&q) {
        Ok(a) => return Ok(a),
        Err(w) => w,
    };
    // WeChat keeps a logged-in session in the tray; starting weixin.exe again while it runs makes
    // it show the QR login screen and log the account out (observed 2026-12-18 on Weixin 4.2).
    // Show its hidden window instead of launching a second process.
    if let Some(a) = windowless.as_ref() {
        if REVEAL_WINDOW.contains(&a.image.as_str()) {
            if let Some(revealed) = reveal_hidden(a) {
                return Ok(revealed);
            }
            return Err(OpError::NotFound(format!("{} is running with its window hidden in the tray; open its window once, then retry", a.image)));
        }
    }
    let before = focus::snapshot();
    let launched = launch_and_wait(&q);
    let mut app = match (launched, windowless) {
        (Ok(Some(a)), _) => a,
        (_, Some(a)) => a,
        (Ok(None), None) => return Err(OpError::NotFound(format!("{raw} started but showed no window"))),
        (Err(e), None) => return Err(e),
    };
    if focus::snapshot().foreground != before.foreground {
        focus::restore(&before);
        app.focus_taken = true;
    }
    Ok(app)
}

/// Apps that must never be started again while a process has only a hidden window.
const REVEAL_WINDOW: &[&str] = &["weixin.exe", "wechat.exe"];

/// Show the hidden main window of a running tray app, returning it once it is visible.
fn reveal_hidden(app: &ResolvedApp) -> Option<ResolvedApp> {
    let pids: Vec<u32> = processes().into_iter().filter(|(_, i)| *i == app.image).map(|(p, _)| p).collect();
    for pid in pids {
        let Some(h) = geom::hidden_app_window(pid) else { continue };
        let _ = unsafe { ShowWindow(h, SW_SHOWNOACTIVATE) };
        for _ in 0..30 {
            if geom::is_app_window(h) {
                let mut out = app.clone();
                out.pid = pid;
                out.hwnd = Some(h);
                return Some(out);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    None
}

fn launch_and_wait(q: &AppQuery) -> Result<Option<ResolvedApp>, OpError> {
    Ok(match q {
        AppQuery::ExePath(p) => {
            let pid = launch::shell_execute(p)?;
            let image = appname::image_of_path(p);
            // A launcher (剪映's Apps\\JianyingPro.exe) starts the real app from another folder and
            // exits: a windowed process with the same image name is that app.
            wait_for(|| {
                pid.and_then(|pid| geom::main_window(pid).map(|_| make(pid, image.clone())))
                    .or_else(|| by_path(p))
                    .or_else(|| by_image(&image).filter(|a| a.hwnd.is_some()))
            })
        }
        AppQuery::Aumid(a) => {
            let pid = launch::activate_aumid(a)?;
            wait_for(|| by_aumid(a).or_else(|| geom::main_window(pid).map(|_| make(pid, String::new()))))
        }
        AppQuery::Image { image, name } => {
            launch::shell_execute(name).map_err(|_| OpError::NotFound(format!("no running app or program named {name}")))?;
            wait_for(|| by_image(image).filter(|a| a.hwnd.is_some()).or_else(|| by_text(name)))
        }
    })
}
