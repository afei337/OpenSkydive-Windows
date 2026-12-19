//! State every worker thread shares: the element indices of each app's last `ax`, the pixel size
//! of each window's last frame, the input gate and the per-process gesture locks. Worker threads
//! are all in the process's MTA, so a UIA element read on one may be used on another.

use crate::lanes::{Gate, KeyLocks};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, OnceLock};
use windows::Win32::UI::Accessibility::IUIAutomationElement;

/// A UIA element held across MTA threads (UIA client objects are free-threaded).
#[derive(Clone)]
pub struct Elem(pub IUIAutomationElement);
unsafe impl Send for Elem {}
unsafe impl Sync for Elem {}

/// Pixel size of a window's last frame and the process that owns it.
#[derive(Clone, Copy)]
pub struct Frame {
    pub pid: u32,
    pub size: (f64, f64),
}

/// The newest frame of a window's live-video stream (`frame` with `stream: true`): the seq and
/// pixel hash let an unchanged window answer `unchanged` without encoding the PNG again, and the
/// encoded frame is kept for the client's `after` bookkeeping.
#[derive(Clone)]
pub struct StreamFrame {
    pub pid: u32,
    pub seq: u64,
    pub hash: String,
    pub data: String,
    pub width: u32,
    pub height: u32,
    pub mime: String,
}

pub struct Shared {
    /// Element index -> element, per pid, from the last `ax` of that app.
    pub store: Mutex<HashMap<u32, Vec<Elem>>>,
    /// HWND -> last frame of that window, for input in frame pixels.
    pub frames: Mutex<HashMap<isize, Frame>>,
    /// HWND -> newest live-video stream frame (frame with stream: true).
    pub streams: Mutex<HashMap<isize, StreamFrame>>,
    pub gestures: KeyLocks<u32>,
}

/// Background input holds it shared; brief focus, a launch and a restore that may activate hold it alone.
pub static GATE: Gate = Gate::new();

pub fn shared() -> &'static Shared {
    static S: OnceLock<Shared> = OnceLock::new();
    S.get_or_init(|| Shared { store: Mutex::new(HashMap::new()), frames: Mutex::new(HashMap::new()), streams: Mutex::new(HashMap::new()), gestures: KeyLocks::new() })
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Drops the frames of one process (its request ended or it quit), or of every process.
pub fn forget_frames(pid: Option<u32>) {
    let mut f = lock(&shared().frames);
    match pid {
        Some(p) => f.retain(|_, v| v.pid != p),
        None => f.clear(),
    }
}
