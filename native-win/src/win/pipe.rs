//! Named-pipe server: one byte-mode pipe instance per client, JSON lines both ways. Requests of
//! one connection run at once on the worker pool and replies go out whole as each finishes, matched
//! by id (as the macOS helper does). The pipe is overlapped: on a synchronous handle a reply written
//! from a worker would wait behind the pending read of the next request.
//! The ACL grants the current user only (any of their local logons, an SSH session included);
//! clients on other machines are refused by PIPE_REJECT_REMOTE_CLIENTS.

use super::session::log;
use super::worker::Worker;
use crate::lanes::Inflight;
use crate::proto::{encode_reply, LineBuffer};
use std::sync::{Arc, Mutex};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::{
    CloseHandle, GetLastError, HANDLE, HLOCAL, LocalFree, ERROR_IO_PENDING, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE,
};
use windows::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows::Win32::Security::{PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES};
use windows::Win32::Storage::FileSystem::{
    FlushFileBuffers, ReadFile, WriteFile, FILE_FLAGS_AND_ATTRIBUTES, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED,
    PIPE_ACCESS_DUPLEX,
};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
    PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
};
use windows::Win32::System::Threading::CreateEventW;
use windows::Win32::System::IO::{GetOverlappedResult, OVERLAPPED};

#[derive(Clone, Copy)]
struct Pipe(HANDLE);
// The reader thread owns the handle; workers write replies through `Writer`, under its lock, and
// the reader closes it only after the last reply is out.
unsafe impl Send for Pipe {}
unsafe impl Sync for Pipe {}

pub fn default_path(user: &str) -> String {
    format!("\\\\.\\pipe\\openskydive-native-{user}")
}

struct Security {
    sd: PSECURITY_DESCRIPTOR,
    attrs: SECURITY_ATTRIBUTES,
}

fn security(sid: &str) -> Result<Security, String> {
    let sddl = HSTRING::from(format!("D:P(A;;GA;;;{sid})"));
    let mut sd = PSECURITY_DESCRIPTOR::default();
    unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(PCWSTR(sddl.as_ptr()), SDDL_REVISION_1, &mut sd, None) }
        .map_err(|e| format!("pipe ACL: {e}"))?;
    let attrs = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: sd.0,
        bInheritHandle: false.into(),
    };
    Ok(Security { sd, attrs })
}

fn create(path: &HSTRING, sec: &Security, first: bool) -> Result<HANDLE, String> {
    let flags = if first { FILE_FLAG_FIRST_PIPE_INSTANCE } else { FILE_FLAGS_AND_ATTRIBUTES(0) };
    let h = unsafe {
        CreateNamedPipeW(
            PCWSTR(path.as_ptr()),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | flags,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            PIPE_UNLIMITED_INSTANCES,
            1 << 20,
            1 << 16,
            0,
            Some(&sec.attrs),
        )
    };
    if h == INVALID_HANDLE_VALUE || h.is_invalid() {
        return Err(format!("CreateNamedPipe({path}): {:?}", unsafe { GetLastError() }));
    }
    Ok(h)
}

/// Serves forever. Returns an error only when the first instance cannot be created
/// (another helper owns the pipe, or the ACL failed).
pub fn serve(path: &str, sid: &str, worker: Worker) -> Result<(), String> {
    let sec = security(sid)?;
    let wpath = HSTRING::from(path);
    let mut first = true;
    loop {
        let h = match create(&wpath, &sec, first) {
            Ok(h) => h,
            Err(e) if first => {
                unsafe { LocalFree(Some(HLOCAL(sec.sd.0))) };
                return Err(e);
            }
            Err(e) => {
                log(&e);
                std::thread::sleep(std::time::Duration::from_millis(200));
                continue;
            }
        };
        first = false;
        if !connect(h) {
            unsafe { let _ = CloseHandle(h); }
            continue;
        }
        let pipe = Pipe(h);
        let w = worker.clone();
        std::thread::spawn(move || client(pipe, w));
    }
}

/// An event for one overlapped call at a time (manual reset, as GetOverlappedResult expects).
struct Event(HANDLE);

impl Event {
    fn new() -> Option<Event> {
        unsafe { CreateEventW(None, true, false, None) }.ok().map(Event)
    }

    fn overlapped(&self) -> OVERLAPPED {
        OVERLAPPED { hEvent: self.0, ..Default::default() }
    }
}

impl Drop for Event {
    fn drop(&mut self) {
        unsafe { let _ = CloseHandle(self.0); }
    }
}
unsafe impl Send for Event {}

/// Waits for an overlapped call `start` began on `h`; the bytes it moved, or None on failure.
fn finish(h: HANDLE, ov: &OVERLAPPED, started: windows::core::Result<()>) -> Option<u32> {
    if let Err(e) = started {
        if e.code() != ERROR_IO_PENDING.to_hresult() {
            return None;
        }
    }
    let mut n = 0u32;
    unsafe { GetOverlappedResult(h, ov, &mut n, true) }.ok().map(|_| n)
}

fn connect(h: HANDLE) -> bool {
    let Some(ev) = Event::new() else { return false };
    let mut ov = ev.overlapped();
    match unsafe { ConnectNamedPipe(h, Some(&mut ov)) } {
        Ok(()) => true,
        Err(e) if e.code() == ERROR_PIPE_CONNECTED.to_hresult() => true,
        Err(e) if e.code() == ERROR_IO_PENDING.to_hresult() => finish(h, &ov, Ok(())).is_some(),
        Err(_) => (unsafe { GetLastError() }) == ERROR_PIPE_CONNECTED,
    }
}

/// Writes whole reply lines from any worker thread, one at a time.
struct Writer {
    pipe: Pipe,
    ev: Mutex<Option<Event>>,
}

impl Writer {
    fn write(&self, mut bytes: &[u8]) -> bool {
        let ev = self.ev.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ev) = ev.as_ref() else { return false };
        while !bytes.is_empty() {
            let mut ov = ev.overlapped();
            let started = unsafe { WriteFile(self.pipe.0, Some(bytes), None, Some(&mut ov)) };
            match finish(self.pipe.0, &ov, started) {
                Some(n) if n > 0 => bytes = &bytes[n as usize..],
                _ => return false,
            }
        }
        true
    }
}

fn client(pipe: Pipe, worker: Worker) {
    let h = pipe.0;
    let writer = Arc::new(Writer { pipe, ev: Mutex::new(Event::new()) });
    let inflight = Arc::new(Inflight::default());
    if let Some(rev) = Event::new() {
        let mut lines = LineBuffer::default();
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let mut ov = rev.overlapped();
            let started = unsafe { ReadFile(h, Some(&mut buf), None, Some(&mut ov)) };
            let n = match finish(h, &ov, started) {
                Some(n) if n > 0 => n,
                _ => break,
            };
            for line in lines.push(&buf[..n as usize]) {
                match line {
                    Ok(l) => {
                        inflight.enter();
                        let (w, f) = (writer.clone(), inflight.clone());
                        let sent = worker.submit(&l, move |reply| {
                            w.write(reply.as_bytes());
                            f.leave();
                        });
                        if !sent {
                            writer.write(encode_reply(None, Err(crate::error::OpError::Failed("worker stopped".into()))).as_bytes());
                            inflight.leave();
                        }
                    }
                    Err(e) => {
                        writer.write(encode_reply(None, Err(crate::error::OpError::Failed(e))).as_bytes());
                    }
                }
            }
        }
    } else {
        log("pipe: no event for reads");
    }
    // The client hung up or the read failed: replies still running finish (and fail to write)
    // before the handle goes.
    inflight.wait_zero();
    unsafe {
        let _ = FlushFileBuffers(h);
        let _ = DisconnectNamedPipe(h);
        let _ = CloseHandle(h);
    }
}
