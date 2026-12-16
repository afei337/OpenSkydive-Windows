//! All ops run on one thread with COM initialised as MTA: UIA elements, capture objects and
//! the element store live there, and the input module is called there too.

use super::router::Router;
use super::session::log;
use crate::error::OpError;
use crate::proto::{encode_reply, parse_request};
use std::sync::mpsc::{channel, Sender};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

struct Job {
    line: String,
    reply: Sender<String>,
}

#[derive(Clone)]
pub struct Worker {
    tx: Sender<Job>,
}

impl Worker {
    pub fn start() -> Worker {
        let (tx, rx) = channel::<Job>();
        std::thread::Builder::new()
            .name("osd-worker".into())
            .spawn(move || {
                if let Err(e) = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok() {
                    log(&format!("CoInitializeEx: {e}"));
                }
                let mut router = Router::new();
                for job in rx {
                    let reply = match parse_request(&job.line) {
                        Ok(req) => {
                            let id = req.get("id").cloned();
                            let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| router.handle(&req)))
                                .unwrap_or_else(|_| Err(OpError::Failed("internal error (panic)".into())));
                            encode_reply(id.as_ref(), out)
                        }
                        Err(e) => encode_reply(None, Err(e)),
                    };
                    let _ = job.reply.send(reply);
                }
            })
            .expect("worker thread");
        Worker { tx }
    }

    /// Runs one request line and returns its reply line.
    pub fn call(&self, line: &str) -> String {
        let (rtx, rrx) = channel();
        if self.tx.send(Job { line: line.to_string(), reply: rtx }).is_err() {
            return encode_reply(None, Err(OpError::Failed("worker stopped".into())));
        }
        rrx.recv().unwrap_or_else(|_| encode_reply(None, Err(OpError::Failed("worker stopped".into()))))
    }
}
