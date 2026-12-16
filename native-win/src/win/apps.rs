//! Resolves an `app` argument to a running process and its main window, launching the app in
//! the background when it is not running (docs/windows-executor.md, "What `app` names").

use super::{focus, geom, launch, session};
use crate::appname::{self, AppQuery};
use crate::error::OpError;
use std::time::{Duration, Instant};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HWND};

use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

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

/// A running app whose main window title or FileDescription is the query text.
fn by_text(name: &str) -> Option<ResolvedApp> {
    let images: std::collections::HashMap<u32, String> = processes().into_iter().collect();
    let mut seen = std::collections::HashSet::new();
    for h in geom::top_windows() {
        if !geom::is_app_window(h) {
            continue;
        }
        let pid = geom::owner_pid(h);
        if !seen.insert(pid) {
            continue;
        }
        let desc = geom::image_path(pid).and_then(|p| geom::file_description(&p)).unwrap_or_default();
        if appname::text_matches(name, &geom::title(h)) || appname::text_matches(name, &desc) {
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

pub fn resolve(raw: &str) -> Result<ResolvedApp, OpError> {
    let q = appname::parse(raw).ok_or_else(|| OpError::InvalidArgs("missing app".into()))?;
    let running = match &q {
        AppQuery::ExePath(p) => by_path(p),
        AppQuery::Aumid(a) => by_aumid(a),
        AppQuery::Image { image, name } => {
            let img = by_image(image);
            if img.as_ref().is_some_and(|a| a.hwnd.is_some()) { img } else { by_text(name).or(img) }
        }
    };
    // A running app without a window (File Explorer's shell process, a tray app) is started
    // again, which opens its window.
    let windowless = match running {
        Some(a) if a.hwnd.is_some() => return Ok(a),
        // The shell with no folder window open: its taskbar is the window (doctor's probe).
        Some(mut a) if a.image == "explorer.exe" => {
            a.hwnd = geom::taskbar().filter(|&h| geom::raw_pid(h) == a.pid);
            if a.hwnd.is_some() {
                return Ok(a);
            }
            Some(a)
        }
        other => other,
    };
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

fn launch_and_wait(q: &AppQuery) -> Result<Option<ResolvedApp>, OpError> {
    Ok(match q {
        AppQuery::ExePath(p) => {
            let pid = launch::shell_execute(p)?;
            let image = appname::image_of_path(p);
            wait_for(|| pid.and_then(|pid| geom::main_window(pid).map(|_| make(pid, image.clone()))).or_else(|| by_path(p)))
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
