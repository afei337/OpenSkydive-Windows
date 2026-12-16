//! Op dispatch, mirroring native/Sources/OSDNative/Router.swift. Input ops are in router_input.rs.

use super::apps::{self, ResolvedApp};
use super::args::{int_of, lines_of, points_of, str_of, Req};
use super::capture::{self, Captured, Gpu};
use super::draw::DrawSession;
use super::ocr::Ocr;
use super::uia::{self, Uia};
use super::{geom, session};
use crate::error::{OpError, OpResult};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::time::Duration;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

pub struct Router {
    pub(super) uia: Option<Uia>,
    gpu: Option<Gpu>,
    ocr: Ocr,
    draw_session: Option<DrawSession>,
    /// Pixel size of the last frame per window, for input in frame pixels.
    pub(super) frames: HashMap<isize, (f64, f64)>,
}

fn ok(pairs: Value) -> OpResult {
    match pairs {
        Value::Object(m) => Ok(m),
        _ => Ok(Map::new()),
    }
}

impl Router {
    pub fn new() -> Router {
        Router {
            uia: Uia::new().map_err(|e| session::log(&format!("UIA: {e}"))).ok(),
            gpu: None,
            ocr: Ocr::new(),
            draw_session: None,
            frames: HashMap::new(),
        }
    }

    pub fn handle(&mut self, req: &Req) -> OpResult {
        let op = str_of(req, "op").ok_or_else(|| OpError::InvalidArgs("missing op".into()))?;
        match op {
            "ping" | "health" => return self.health(),
            "reset" => return self.reset(),
            "draw_end" => return self.end_draw(),
            _ => {}
        }
        if !session::interactive() {
            return Err(OpError::Permission("no-desktop".into()));
        }
        let app = apps::resolve(str_of(req, "app").unwrap_or(""))?;
        let mut out = match op {
            "ax" => {
                self.check_integrity(&app)?;
                let text = self.uia()?.dump(&app)?;
                ok(json!({ "text": text }))
            }
            "frame" => self.frame(&app, req),
            "hash" => {
                let cap = self.capture(&app)?;
                ok(json!({ "hash": cap.image.hash() }))
            }
            "window" => {
                let h = unminimize(main(&app)?);
                let r = geom::frame_rect(h);
                ok(json!({ "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top, "windowId": geom::hwnd_id(h) }))
            }
            "element" => self.element(&app, req),
            "click" | "drag" | "scroll" | "type" | "key" => {
                self.check_integrity(&app)?;
                self.input(op, &app, req)
            }
            "draw_begin" => {
                self.check_integrity(&app)?;
                self.begin_draw(&app, req)
            }
            "draw_check" => {
                self.check_integrity(&app)?;
                self.check_draw(&app, req)
            }
            "draw_chunk" => {
                self.check_integrity(&app)?;
                self.chunk_draw(&app, req)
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
            "version": env!("CARGO_PKG_VERSION"),
        }))
    }

    fn reset(&mut self) -> OpResult {
        let _ = self.end_draw();
        crate::input::reset();
        self.frames.clear();
        let alive: std::collections::HashSet<u32> = apps::processes().into_iter().map(|(p, _)| p).collect();
        if let Some(u) = self.uia.as_mut() {
            u.prune(|pid| alive.contains(&pid));
        }
        Ok(Map::new())
    }

    fn end_draw(&mut self) -> OpResult {
        let restored = self.draw_session.take().map(|mut s| s.end()).unwrap_or(true);
        ok(json!({ "restored": restored }))
    }

    fn begin_draw(&mut self, app: &ResolvedApp, req: &Req) -> OpResult {
        let _ = self.end_draw();
        let (win, size) = self.target(app, req)?;
        let size = size.ok_or_else(|| OpError::InvalidArgs("draw requires the last frame's size".into()))?;
        let h = HWND(win.hwnd as *mut core::ffi::c_void);
        let (session, out) = DrawSession::begin(app, h, size)?;
        self.draw_session = Some(session);
        ok(out)
    }

    fn match_draw_session(&self, app: &ResolvedApp, req: &Req) -> Result<&DrawSession, OpError> {
        let session = self.draw_session.as_ref().ok_or_else(|| OpError::Failed("no active draw session; nothing was drawn".into()))?;
        if let Some(id) = int_of(req, "window") {
            if id != session.window_id() {
                return Err(OpError::Failed("nothing drawn: the draw session's window changed; take a new screenshot".into()));
            }
        } else if app.pid != session.pid() && app.hwnd.map(|h| geom::hwnd_id(h)) != Some(session.window_id()) {
            return Err(OpError::InvalidArgs("draw session belongs to another app".into()));
        }
        Ok(session)
    }

    fn check_draw(&mut self, app: &ResolvedApp, req: &Req) -> OpResult {
        let points = points_of(req, "points")?;
        let session = self.match_draw_session(app, req)?;
        let checked = session.check(self.uia.as_ref(), &points).map_err(|e| match e {
            OpError::Failed(msg) => OpError::Failed(format!("nothing drawn: {msg}")),
            other => OpError::Failed(format!("nothing drawn: {other}")),
        })?;
        ok(json!({ "checked": checked }))
    }

    fn chunk_draw(&mut self, app: &ResolvedApp, req: &Req) -> OpResult {
        let lines = lines_of(req, "lines")?;
        let _ = self.match_draw_session(app, req)?;
        let session = self.draw_session.as_mut().expect("draw session checked");
        let segments = session.chunk(&lines)?;
        ok(json!({ "segments": segments, "regains": session.regains() }))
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

    fn capture(&mut self, app: &ResolvedApp) -> Result<Captured, OpError> {
        let h = unminimize(main(app)?);
        if self.gpu.is_none() {
            self.gpu = Gpu::new().map_err(|e| session::log(&format!("GPU: {e}"))).ok();
        }
        capture::capture(self.gpu.as_ref(), h)
    }

    fn frame(&mut self, app: &ResolvedApp, req: &Req) -> OpResult {
        let h = main(app)?;
        let cap = self.capture(app)?;
        let (w, hgt) = (cap.image.width, cap.image.height);
        self.frames.insert(h.0 as isize, (w as f64, hgt as f64));
        let r = cap.frame;
        let mut out = ok(json!({
            "png": cap.image.png_base64()?,
            "width": w,
            "height": hgt,
            "scale": geom::dpi_scale(h),
            "capture": cap.method,
            "window": { "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top, "id": geom::hwnd_id(h) },
        }))?;
        if req.get("ocr").and_then(Value::as_bool) == Some(true) {
            out.insert("text".into(), Value::Array(self.ocr.recognize(&cap.image)?));
        }
        Ok(out)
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

/// A minimized window has no frame on screen: restore it without activating it (contract,
/// "What app names") and give it a moment to lay out.
fn unminimize(h: HWND) -> HWND {
    if geom::minimized(h) {
        unsafe {
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    h
}
