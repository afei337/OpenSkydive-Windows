//! Requests run on a pool of worker threads, each with COM initialised as MTA and its own Router
//! (UIA client, GPU device, OCR engine), so requests on different apps overlap as on macOS
//! (native/Sources/OSDNative/SocketServer.swift). What they share is in shared.rs.
//! OPENSKYDIVE_NATIVE_TRACE=1 logs each op's start and end with its thread, for checking overlap.

use super::router::Router;
use super::session::log;
use crate::error::OpError;
use crate::lanes::Pool;
use crate::proto::{encode_reply, parse_request};
use serde_json::Value;
use std::time::Instant;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

/// Enough for every agent cursor of a run plus reads alongside; a launch waits up to 12 s on one.
const THREADS: usize = 12;

pub type Worker = Pool;

pub fn start() -> Worker {
    let trace = std::env::var("OPENSKYDIVE_NATIVE_TRACE").is_ok_and(|v| v == "1");
    Pool::start(
        THREADS,
        || {
            if let Err(e) = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok() {
                log(&format!("CoInitializeEx: {e}"));
            }
            Router::new()
        },
        move |router: &mut Router, line: &str| match parse_request(line) {
            Ok(req) => {
                let id = req.get("id").cloned();
                let t0 = Instant::now();
                let what = trace.then(|| {
                    let s = |k: &str| req.get(k).and_then(Value::as_str).unwrap_or("").to_string();
                    let me = std::thread::current().name().unwrap_or("?").to_string();
                    log(&format!("trace start {} {} {me}", s("op"), s("app")));
                    (s("op"), s("app"), me)
                });
                let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| router.handle(&req)))
                    .unwrap_or_else(|_| Err(OpError::Failed("internal error (panic)".into())));
                if let Some((op, app, me)) = what {
                    log(&format!("trace end {op} {app} {me} {} ms ok={}", t0.elapsed().as_millis(), out.is_ok()));
                }
                encode_reply(id.as_ref(), out)
            }
            Err(e) => encode_reply(None, Err(e)),
        },
    )
}
