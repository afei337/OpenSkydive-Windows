//! Named-pipe server: one byte-mode pipe instance per client, JSON lines both ways.
//! The ACL grants the current user only (any of their local logons, an SSH session included);
//! clients on other machines are refused by PIPE_REJECT_REMOTE_CLIENTS.

use super::session::log;
use super::worker::Worker;
use crate::proto::{encode_reply, LineBuffer};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, GetLastError, HANDLE, HLOCAL, LocalFree, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE};
use windows::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows::Win32::Security::{PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES};
use windows::Win32::Storage::FileSystem::{
    FlushFileBuffers, ReadFile, WriteFile, FILE_FLAGS_AND_ATTRIBUTES, FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX,
};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
    PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
};

struct Pipe(HANDLE);
// The handle is owned by exactly one client thread.
unsafe impl Send for Pipe {}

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
            PIPE_ACCESS_DUPLEX | flags,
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
        let connected = unsafe { ConnectNamedPipe(h, None) };
        if connected.is_err() && unsafe { GetLastError() } != ERROR_PIPE_CONNECTED {
            unsafe { let _ = CloseHandle(h); }
            continue;
        }
        let pipe = Pipe(h);
        let w = worker.clone();
        std::thread::spawn(move || client(pipe, w));
    }
}

fn client(pipe: Pipe, worker: Worker) {
    let h = pipe.0;
    let mut lines = LineBuffer::default();
    let mut buf = vec![0u8; 64 * 1024];
    'outer: loop {
        let mut n = 0u32;
        if unsafe { ReadFile(h, Some(&mut buf), Some(&mut n), None) }.is_err() || n == 0 {
            break;
        }
        for line in lines.push(&buf[..n as usize]) {
            let reply = match line {
                Ok(l) => worker.call(&l),
                Err(e) => encode_reply(None, Err(crate::error::OpError::Failed(e))),
            };
            if !write_all(h, reply.as_bytes()) {
                break 'outer;
            }
        }
    }
    unsafe {
        let _ = FlushFileBuffers(h);
        let _ = DisconnectNamedPipe(h);
        let _ = CloseHandle(h);
    }
}

fn write_all(h: HANDLE, mut bytes: &[u8]) -> bool {
    while !bytes.is_empty() {
        let mut n = 0u32;
        if unsafe { WriteFile(h, Some(bytes), Some(&mut n), None) }.is_err() || n == 0 {
            return false;
        }
        bytes = &bytes[n as usize..];
    }
    true
}
