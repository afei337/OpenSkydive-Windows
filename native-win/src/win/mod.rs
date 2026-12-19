//! Windows side of the helper: session checks, pipe server, worker thread and the ops.

pub mod apps;
pub mod args;
pub mod capture;
pub mod display;
pub mod focus;
pub mod geom;
pub mod launch;
pub mod ocr;
pub mod quit;
pub mod pipe;
pub mod printwin;
pub mod router;
pub mod router_input;
pub mod session;
pub mod shared;
pub mod uia;
pub mod worker;

pub fn run() -> i32 {
    unsafe {
        let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let user = session::user_name();
    let path = std::env::var("OPENSKYDIVE_NATIVE_SOCK").unwrap_or_else(|_| pipe::default_path(&user));
    let Some(_instance) = session::single_instance(&path) else {
        return 0; // Another helper serves this pipe.
    };
    display::watch();
    let Some(sid) = session::user_sid() else {
        session::log("cannot read the user SID");
        return 1;
    };
    session::log(&format!(
        "listening on {path} (session {}, interactive {}, integrity {})",
        session::session_id(),
        session::interactive(),
        session::integrity_name(session::own_integrity())
    ));
    let worker = worker::start();
    match pipe::serve(&path, &sid, worker) {
        Ok(()) => 0,
        Err(e) => {
            session::log(&e);
            // A second server on the same pipe means another helper already answers.
            0
        }
    }
}
