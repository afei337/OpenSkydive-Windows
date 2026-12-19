//! Process facts: user name, desktop session, integrity level, single instance, log file.

use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, LocalFree, HLOCAL};
use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel, TokenUser, TOKEN_MANDATORY_LABEL,
    TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::System::StationsAndDesktops::{CloseDesktop, OpenInputDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS};
use windows::Win32::System::Threading::{
    CreateMutexW, GetCurrentProcess, GetCurrentProcessId, OpenProcess, OpenProcessToken,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::WindowsProgramming::GetUserNameW;

pub fn user_name() -> String {
    let mut buf = [0u16; 257];
    let mut len = buf.len() as u32;
    match unsafe { GetUserNameW(Some(PWSTR(buf.as_mut_ptr())), &mut len) } {
        Ok(()) => String::from_utf16_lossy(&buf[..len.saturating_sub(1) as usize]),
        Err(_) => std::env::var("USERNAME").unwrap_or_else(|_| "user".into()),
    }
}

pub fn session_id() -> u32 {
    let mut id = 0u32;
    let _ = unsafe { ProcessIdToSessionId(GetCurrentProcessId(), &mut id) };
    id
}

/// True when this process can reach the interactive input desktop (not session 0, not a
/// non-interactive logon such as an SSH session).
pub fn interactive() -> bool {
    if session_id() == 0 {
        return false;
    }
    match unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS) } {
        Ok(h) => {
            let _ = unsafe { CloseDesktop(h) };
            true
        }
        Err(_) => false,
    }
}

fn token_of(process: HANDLE) -> Option<HANDLE> {
    let mut tok = HANDLE::default();
    unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut tok) }.ok().map(|_| tok)
}

fn token_info(tok: HANDLE, class: windows::Win32::Security::TOKEN_INFORMATION_CLASS) -> Vec<u8> {
    let mut len = 0u32;
    let _ = unsafe { GetTokenInformation(tok, class, None, 0, &mut len) };
    let mut buf = vec![0u8; len as usize];
    if unsafe { GetTokenInformation(tok, class, Some(buf.as_mut_ptr().cast()), len, &mut len) }.is_err() {
        buf.clear();
    }
    buf
}

/// Mandatory integrity RID of a token (0x2000 medium, 0x3000 high, 0x4000 system).
fn integrity_rid(tok: HANDLE) -> Option<u32> {
    let buf = token_info(tok, TokenIntegrityLevel);
    if buf.is_empty() {
        return None;
    }
    unsafe {
        let label = &*(buf.as_ptr() as *const TOKEN_MANDATORY_LABEL);
        let n = *GetSidSubAuthorityCount(label.Label.Sid);
        Some(*GetSidSubAuthority(label.Label.Sid, (n as u32).saturating_sub(1)))
    }
}

pub fn own_integrity() -> u32 {
    token_of(unsafe { GetCurrentProcess() }).and_then(|t| {
        let r = integrity_rid(t);
        let _ = unsafe { CloseHandle(t) };
        r
    }).unwrap_or(0x2000)
}

/// Integrity RID of another process; `None` when its token cannot be opened, which for a
/// process in our session means it runs elevated (or as another user).
pub fn integrity_of(pid: u32) -> Option<u32> {
    let p = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let r = token_of(p).and_then(|t| {
        let r = integrity_rid(t);
        let _ = unsafe { CloseHandle(t) };
        r
    });
    let _ = unsafe { CloseHandle(p) };
    r
}

pub fn integrity_name(rid: u32) -> &'static str {
    match rid {
        r if r >= 0x4000 => "system",
        r if r >= 0x3000 => "high",
        r if r >= 0x2000 => "medium",
        _ => "low",
    }
}

/// SID string of the current user (`S-1-5-21-...`), for the pipe ACL.
pub fn user_sid() -> Option<String> {
    let tok = token_of(unsafe { GetCurrentProcess() })?;
    let buf = token_info(tok, TokenUser);
    let _ = unsafe { CloseHandle(tok) };
    if buf.is_empty() {
        return None;
    }
    unsafe {
        let user = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut s = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut s).ok()?;
        let out = s.to_string().ok();
        let _ = LocalFree(Some(HLOCAL(s.0.cast())));
        out
    }
}

/// Holds the instance mutex of this pipe; `None` when another helper already serves it.
pub fn single_instance(pipe: &str) -> Option<HANDLE> {
    let name = HSTRING::from(crate::instance::mutex_name(pipe));
    let h = unsafe { CreateMutexW(None, true, PCWSTR(name.as_ptr())) }.ok()?;
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        let _ = unsafe { CloseHandle(h) };
        return None;
    }
    Some(h)
}

/// Appends one line to %LOCALAPPDATA%\OpenSkydive\native.log (best effort; the helper has no console).
pub fn log(msg: &str) {
    use std::io::Write;
    let Ok(base) = std::env::var("LOCALAPPDATA") else { return };
    let dir = std::path::Path::new(&base).join("OpenSkydive");
    let _ = std::fs::create_dir_all(&dir);
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    // One write per line: worker threads log at the same time.
    let line = format!("{}.{:03} [{}] {msg}\n", ms / 1000, ms % 1000, std::process::id());
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("native.log")) {
        let _ = f.write_all(line.as_bytes());
    }
}
