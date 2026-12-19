//! Op dispatch, mirroring native/Sources/OSDNative/Router.swift. Input ops are in router_input.rs.

use super::apps::{self, ResolvedApp};
use super::args::{int_of, str_of, Req};
use super::capture::{self, Captured, Gpu};
use super::ocr::Ocr;
use super::uia::{self, Uia};
use super::shared::{self, Frame, GATE};
use super::{display, focus, geom, quit, session};
use crate::error::{OpError, OpResult};
use serde_json::{json, Map, Value};
use std::time::Duration;
use windows::Win32::Foundation::HWND;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, ShowWindow, SC_RESTORE, SW_SHOWNOACTIVATE, WM_SYSCOMMAND};

pub struct Router {
    pub(super) uia: Option<Uia>,
    gpu: Option<Gpu>,
    ocr: Ocr,
}

fn ok(pairs: Value) -> OpResult {
    match pairs {
        Value::Object(m) => Ok(m),
        _ => Ok(Map::new()),
    }
}

impl Router {
    pub fn new() -> Router {
        Router { uia: Uia::new().map_err(|e| session::log(&format!("UIA: {e}"))).ok(), gpu: None, ocr: Ocr::new() }
    }

    pub fn handle(&mut self, req: &Req) -> OpResult {
        let op = str_of(req, "op").ok_or_else(|| OpError::InvalidArgs("missing op".into()))?;
        match op {
            "ping" | "health" => return self.health(),
            "reset" => return self.reset(req),
            _ => {}
        }
        if !session::interactive() {
            return Err(OpError::Permission("no-desktop".into()));
        }
        // Never launch the app for these two (no apps::resolve).
        match op {
            "pid" => return quit::pid(str_of(req, "app").unwrap_or("")),
            "quit" => {
                let raw = str_of(req, "app").unwrap_or("");
                let pid = apps::find_running(raw).ok().flatten().map(|a| a.pid);
                let out = quit::quit(raw, int_of(req, "timeout_ms").unwrap_or(5000))?;
                if out.get("state").and_then(Value::as_str) == Some("quit") {
                    if let Some(p) = pid {
                        shared::forget_frames(Some(p));
                    }
                }
                return Ok(out);
            }
            _ => {}
        }
        let mut app = apps::resolve(str_of(req, "app").unwrap_or(""))?;
        let mut out = match op {
            "ax" => {
                self.check_integrity(&app)?;
                let text = self.uia()?.dump(&app)?;
                ok(json!({ "text": text }))
            }
            "frame" => self.frame(&mut app, req),
            "hash" => {
                let cap = self.capture(&mut app)?;
                ok(json!({ "hash": cap.image.hash() }))
            }
            "window" => {
                let h = unminimize(&mut app)?;
                let r = geom::frame_rect(h);
                ok(json!({ "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top, "windowId": geom::hwnd_id(h) }))
            }
            "element" => self.element(&app, req),
            "click" | "drag" | "scroll" | "type" | "key" => {
                self.check_integrity(&app)?;
                self.input(op, &app, req)
            }
            _ => Err(OpError::InvalidArgs(format!("unknown op: {op}"))),
        }?;
        if app.focus_taken {
            out.insert("focusTaken".into(), Value::Bool(true));
        }
        Ok(out)
    }

    fn health(&self) -> OpResult {
        let own = session::own_integrity();
        ok(json!({
            "pid": std::process::id(),
            "platform": "win32",
            "interactive": session::interactive(),
            "session": session::session_id(),
            "integrity": session::integrity_name(own),
            "uia": self.uia.is_some(),
            "display": display::state(),
            "version": env!("CARGO_PKG_VERSION"),
            "concurrent": true,
        }))
    }

    /// End of a request: drops the window bindings of `app` only when it names one (requests on
    /// other apps may still run), else of every app. Never launches the app. Element indices stay
    /// valid until the next `ax` of that app; those of apps that quit go.
    fn reset(&mut self, req: &Req) -> OpResult {
        crate::input::reset();
        match str_of(req, "app").filter(|a| !a.is_empty()) {
            Some(a) => {
                if let Ok(Some(app)) = apps::find_running(a) {
                    shared::forget_frames(Some(app.pid));
                }
            }
            None => shared::forget_frames(None),
        }
        let alive: std::collections::HashSet<u32> = apps::processes().into_iter().map(|(p, _)| p).collect();
        Uia::prune(|pid| alive.contains(&pid));
        Ok(Map::new())
    }

    pub(super) fn uia(&mut self) -> Result<&mut Uia, OpError> {
        if self.uia.is_none() {
            self.uia = Some(Uia::new()?);
        }
        Ok(self.uia.as_mut().unwrap())
    }

    /// UIPI: a medium-integrity helper cannot drive an elevated window.
    fn check_integrity(&self, app: &ResolvedApp) -> Result<(), OpError> {
        match session::integrity_of(app.pid) {
            Some(r) if r <= session::own_integrity() => Ok(()),
            _ => Err(OpError::Permission(format!("elevated ({})", app.image))),
        }
    }

    fn capture(&mut self, app: &mut ResolvedApp) -> Result<Captured, OpError> {
        let h = unminimize(app)?;
        if self.gpu.is_none() {
            self.gpu = Gpu::new().map_err(|e| session::log(&format!("GPU: {e}"))).ok();
        }
        capture::capture(self.gpu.as_ref(), h)
    }

    fn frame(&mut self, app: &mut ResolvedApp, req: &Req) -> OpResult {
        if req.get("stream").and_then(Value::as_bool) == Some(true) {
            return self.stream_frame(app, req);
        }
        let h = main(app)?;
        let cap = self.capture(app)?;
        let (w, hgt) = (cap.image.width, cap.image.height);
        shared::lock(&shared::shared().frames).insert(h.0 as isize, Frame { pid: app.pid, size: (w as f64, hgt as f64) });
        let r = cap.frame;
        let mut out = ok(json!({
            "png": cap.image.png_base64()?,
            "width": w,
            "height": hgt,
            "scale": geom::dpi_scale(h),
            "capture": cap.method,
            "window": { "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top, "id": geom::hwnd_id(h) },
        }))?;
        if cap.blank {
            out.insert("blank".into(), Value::Bool(true));
        }
        if req.get("ocr").and_then(Value::as_bool) == Some(true) {
            out.insert("text".into(), Value::Array(self.ocr.recognize(&cap.image)?));
        }
        Ok(out)
    }

    /// Live video (`stream: true`): one capture, scaled to `max_width` (default 1024), answered with
    /// `{seq, data, mime, width, height, streaming: true}` when the picture changed and
    /// `{seq, unchanged: true}` when it is the frame of the last pull. Never changes the pixel space
    /// of coordinate input (only a plain `frame` records that).
    fn stream_frame(&mut self, app: &mut ResolvedApp, req: &Req) -> OpResult {
        let h = main(app)?;
        let max_width = int_of(req, "max_width").unwrap_or(1024).clamp(64, 4096) as u32;
        let cap = self.capture(app)?;
        let img = cap.image.scale_to_width(max_width);
        let hash = img.hash();
        let mut streams = shared::lock(&shared::shared().streams);
        let entry = streams.entry(h.0 as isize).or_insert_with(|| shared::StreamFrame {
            pid: app.pid, seq: 0, hash: String::new(), data: String::new(), width: 0, height: 0, mime: "image/png".into(),
        });
        if entry.seq > 0 && entry.hash == hash {
            return ok(json!({ "seq": entry.seq, "unchanged": true }));
        }
        let seq = entry.seq + 1;
        let data = img.png_base64()?;
        *entry = shared::StreamFrame { pid: app.pid, seq, hash, data: data.clone(), width: img.width, height: img.height, mime: "image/png".into() };
        ok(json!({ "seq": seq, "data": data, "mime": "image/png", "width": img.width, "height": img.height, "streaming": true }))
    }

    fn element(&mut self, app: &ResolvedApp, req: &Req) -> OpResult {
        let uia = self.uia()?;
        let el = if let Some(i) = int_of(req, "index") {
            uia.element(app.pid, i)?
        } else if let Some(w) = req.get("want").and_then(Value::as_object) {
            uia.find(app.pid, w.get("id").and_then(Value::as_str), w.get("text").and_then(Value::as_str))?
        } else {
            return Err(OpError::InvalidArgs("element requires index or want".into()));
        };
        let (x, y, label) = uia::centre(&el)?;
        ok(json!({ "x": x, "y": y, "label": label }))
    }
}

pub(super) fn main(app: &ResolvedApp) -> Result<HWND, OpError> {
    app.hwnd.ok_or_else(|| OpError::NotFound(format!("no window for {}", app.image)))
}

/// Apps that need a real restore (`SC_RESTORE`, which activates): Windows 11 Notepad started
/// minimized shows an empty editor after `SW_SHOWNOACTIVATE` until it is restored for real.
/// Founder decision: restore it for real, give the focus back and report `focusTaken`.
const RESTORE_FOR_REAL: &[&str] = &["notepad.exe"];

/// A minimized window has no frame on screen: restore it without activating it (contract,
/// "What app names") and give it a moment to lay out. Some apps (Notepad) take the foreground
/// on restore anyway: the previous foreground and focus are given back and the reply says
/// `focusTaken`.
fn unminimize(app: &mut ResolvedApp) -> Result<HWND, OpError> {
    let h = main(app)?;
    if !geom::minimized(h) {
        return Ok(h);
    }
    // A restore may take the foreground: no other request may record or restore focus meanwhile.
    let _alone = GATE.exclusive();
    if !geom::minimized(h) {
        return Ok(h);
    }
    let before = focus::snapshot();
    let real = RESTORE_FOR_REAL.contains(&app.image.as_str());
    unsafe {
        if real {
            let _ = PostMessageW(Some(h), WM_SYSCOMMAND, WPARAM(SC_RESTORE as usize), LPARAM(0));
        } else {
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
        }
    }
    std::thread::sleep(Duration::from_millis(if real { 800 } else { 250 }));
    // The app may take the foreground late, after its first restore was undone: try a few times.
    // An elevated previous foreground cannot be given back from normal integrity (measured).
    for _ in 0..4 {
        if focus::snapshot().foreground == before.foreground {
            return Ok(h);
        }
        app.focus_taken = true;
        focus::restore(&before);
        std::thread::sleep(Duration::from_millis(150));
    }
    if focus::snapshot().foreground != before.foreground {
        session::log(&format!("unminimize {}: foreground {} not given back", app.image, before.foreground));
    }
    Ok(h)
}
