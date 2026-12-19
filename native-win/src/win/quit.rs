//! The `pid` and `quit` ops (contract: docs/native-executor.md). `quit` closes an app the way its
//! windows' close buttons do (WM_CLOSE to each of its app windows), in the background; it never
//! launches the app and never kills it. An app that asks first (unsaved changes) keeps running with
//! its dialog, and the answer says `running`.

use super::apps::{self, ResolvedApp};
use super::{geom, session};
use crate::error::{OpError, OpResult};
use serde_json::{json, Map, Value};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{CloseHandle, LPARAM, WAIT_OBJECT_0, WPARAM};
use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};

/// Processes the user's session needs, and OpenSkydive itself.
const REFUSED: &[&str] = &[
    "explorer.exe", "dwm.exe", "csrss.exe", "winlogon.exe", "sihost.exe", "applicationframehost.exe",
    "shellexperiencehost.exe", "startmenuexperiencehost.exe", "searchhost.exe", "textinputhost.exe",
    "openskydive.exe", "openskydive-native.exe",
];

fn obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `{pid}` of the running app, 0 when it is not running.
pub fn pid(raw: &str) -> OpResult {
    Ok(obj(json!({ "pid": apps::find_running(raw)?.map(|a| a.pid).unwrap_or(0) })))
}

fn exited(pid: u32) -> bool {
    let Ok(h) = (unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }) else { return true };
    let done = unsafe { WaitForSingleObject(h, 0) } == WAIT_OBJECT_0;
    let _ = unsafe { CloseHandle(h) };
    done
}

fn app_windows(pid: u32) -> Vec<windows::Win32::Foundation::HWND> {
    geom::top_windows().into_iter().filter(|&h| geom::is_app_window(h) && geom::owner_pid(h) == pid).collect()
}

fn name_of(app: &ResolvedApp) -> String {
    geom::image_path(app.pid).and_then(|p| geom::file_description(&p)).filter(|d| !d.is_empty()).unwrap_or_else(|| app.image.clone())
}

/// `state`: "quit" (its process exited or it has no app window left: a UWP app may linger
/// suspended), "not-running" or "running" (still up after `timeout_ms`, most likely asking first).
pub fn quit(raw: &str, timeout_ms: i64) -> OpResult {
    let Some(app) = apps::find_running(raw)? else { return Ok(obj(json!({ "state": "not-running" }))) };
    let name = name_of(&app);
    if REFUSED.contains(&app.image.as_str()) || app.pid == std::process::id() {
        return Err(OpError::InvalidArgs(format!("{name} is part of Windows or OpenSkydive and is not quit")));
    }
    if !session::integrity_of(app.pid).is_some_and(|r| r <= session::own_integrity()) {
        return Err(OpError::Permission(format!("elevated ({})", app.image)));
    }
    let wins = app_windows(app.pid);
    if wins.is_empty() {
        return Err(OpError::Failed(format!("{name} has no window to close")));
    }
    for h in &wins {
        let _ = unsafe { PostMessageW(Some(*h), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }
    let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(500, 15000) as u64);
    let gone = || exited(app.pid) || app_windows(app.pid).is_empty();
    while !gone() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
    }
    let state = if gone() { "quit" } else { "running" };
    Ok(obj(json!({ "state": state, "name": name, "pid": app.pid })))
}
