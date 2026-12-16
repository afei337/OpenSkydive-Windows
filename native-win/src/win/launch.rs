//! Starting an app that is not running, without activating it where Windows allows.

use crate::error::OpError;
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_LOCAL_SERVER};
use windows::Win32::System::Threading::GetProcessId;
use windows::Win32::UI::Shell::{
    ApplicationActivationManager, IApplicationActivationManager, ShellExecuteExW, AO_NOERRORUI, SEE_MASK_FLAG_NO_UI,
    SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE;

/// Runs an exe path or an image name the shell can find (App Paths, PATH). Returns the started
/// pid when the shell reports one (a stub such as Windows 11 `notepad.exe` may exit at once).
pub fn shell_execute(file: &str) -> Result<Option<u32>, OpError> {
    let wfile = HSTRING::from(file);
    let verb = HSTRING::from("open");
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC,
        lpVerb: PCWSTR(verb.as_ptr()),
        lpFile: PCWSTR(wfile.as_ptr()),
        nShow: SW_SHOWNOACTIVATE.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut info) }.map_err(|e| OpError::NotFound(format!("cannot start {file}: {}", e.message())))?;
    if info.hProcess.is_invalid() {
        return Ok(None);
    }
    let pid = unsafe { GetProcessId(info.hProcess) };
    let _ = unsafe { CloseHandle(info.hProcess) };
    Ok((pid != 0).then_some(pid))
}

/// Starts a packaged app by AppUserModelID. Windows activates it; the caller restores the
/// previous foreground window and reports `focusTaken`.
pub fn activate_aumid(aumid: &str) -> Result<u32, OpError> {
    let mgr: IApplicationActivationManager =
        unsafe { CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER) }?;
    let id = HSTRING::from(aumid);
    unsafe { mgr.ActivateApplication(PCWSTR(id.as_ptr()), PCWSTR::null(), AO_NOERRORUI) }
        .map_err(|e| OpError::NotFound(format!("cannot start {aumid}: {}", e.message())))
}
