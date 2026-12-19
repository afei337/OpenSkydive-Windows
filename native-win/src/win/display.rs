//! Whether the console display is on, for health and doctor. With the display asleep, Windows stops
//! laying out UWP and WinUI apps: UI Automation then shows only a title bar (Calculator's buttons and
//! display are gone), so observe fails for a reason no other check names.

use std::sync::atomic::{AtomicU32, Ordering};
use windows::core::GUID;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Power::{PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, POWERBROADCAST_SETTING};
use windows::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_CALLBACK;

/// GUID_CONSOLE_DISPLAY_STATE: 0 off, 1 on, 2 dimmed.
const CONSOLE_DISPLAY_STATE: GUID = GUID::from_u128(0x6fe69556_704a_47a0_8f24_c28d936fda47);
const UNKNOWN: u32 = u32::MAX;
static STATE: AtomicU32 = AtomicU32::new(UNKNOWN);

unsafe extern "system" fn changed(_ctx: *const core::ffi::c_void, _kind: u32, setting: *const core::ffi::c_void) -> u32 {
    if !setting.is_null() {
        let s = &*(setting as *const POWERBROADCAST_SETTING);
        if s.PowerSetting == CONSOLE_DISPLAY_STATE && s.DataLength >= 4 {
            STATE.store(std::ptr::read_unaligned(s.Data.as_ptr() as *const u32), Ordering::Relaxed);
        }
    }
    0
}

/// Subscribes once for the helper's lifetime; Windows reports the current state at once, then
/// every change. The subscription needs no window, so it works in the windowless helper.
pub fn watch() {
    let params = Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS { Callback: Some(changed), Context: std::ptr::null_mut() }));
    let mut handle: *mut core::ffi::c_void = std::ptr::null_mut();
    let r = unsafe {
        PowerSettingRegisterNotification(&CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_CALLBACK, HANDLE(params as *mut _ as *mut _), &mut handle)
    };
    if r.0 != 0 {
        super::session::log(&format!("display state: not subscribed ({})", r.0));
    }
}

/// "on", "off", "dimmed" or "unknown".
pub fn state() -> &'static str {
    match STATE.load(Ordering::Relaxed) {
        0 => "off",
        1 => "on",
        2 => "dimmed",
        _ => "unknown",
    }
}
