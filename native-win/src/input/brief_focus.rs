//! Brief-focus input for non-high-risk Electron and Chromium apps on Windows
//! (docs/windows-executor.md, docs/windows-input-spike.md).
//! Mirrors the macOS ElectronFocus exception: briefly focus the target window, send real input,
//! restore cursor and previous foreground/focus, and reply `focusTaken: true`, `focusMs`, and
//! `focusRestored` (`false` when the previous foreground is elevated and cannot be given back
//! from medium integrity). High-risk apps (browsers, terminals, password managers) are always
//! refused.

use super::keyname::{Mod, Spec};
use super::{send, surface, Reply, Win};
use crate::win::focus;
use serde_json::{Map, Value};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, IsIconic, SetCursorPos,
    SetForegroundWindow, ShowWindow, SW_RESTORE,
};

/// High-risk Windows apps that must never be driven (browsers, terminals, password managers,
/// consent/logon UI, remote desktop). Mirrors `HIGH_RISK` in `src/executor/approvals.js`.
const HIGH_RISK: &[&str] = &[
    "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe",
    "iexplore.exe", "arc.exe", "zen.exe", "chromium.exe",
    "1password.exe", "bitwarden.exe", "keepass.exe", "keepassxc.exe", "dashlane.exe",
    "cmd.exe", "powershell.exe", "pwsh.exe", "windowsterminal.exe", "wt.exe", "conhost.exe",
    "openconsole.exe", "mintty.exe", "wsl.exe", "bash.exe", "termius.exe",
    "consent.exe", "logonui.exe", "credentialuibroker.exe", "lockapp.exe",
    "mstsc.exe", "msrdc.exe", "anydesk.exe", "teamviewer.exe",
];

pub fn is_high_risk(image: &str) -> bool {
    let lower = image.trim().to_ascii_lowercase();
    let name = lower.rsplit(['\\', '/']).next().unwrap_or(&lower);
    HIGH_RISK.contains(&name)
}

fn focus_window(target: HWND) -> bool {
    unsafe {
        if IsIconic(target).as_bool() {
            let _ = ShowWindow(target, SW_RESTORE);
        }
        let me = GetCurrentThreadId();
        for attempt in 0..4 {
            if GetForegroundWindow() == target {
                return true;
            }
            let cur_tid = GetWindowThreadProcessId(GetForegroundWindow(), None);
            let tgt_tid = GetWindowThreadProcessId(target, None);
            let a1 = cur_tid != 0 && cur_tid != me && AttachThreadInput(me, cur_tid, true).as_bool();
            let a2 = tgt_tid != 0 && tgt_tid != me && tgt_tid != cur_tid && AttachThreadInput(me, tgt_tid, true).as_bool();
            if attempt > 0 {
                // Zero-distance mouse move satisfies Windows foreground lock without pressing Alt.
                send::zero_move();
            }
            let _ = SetForegroundWindow(target);
            let _ = BringWindowToTop(target);
            if a2 {
                let _ = AttachThreadInput(me, tgt_tid, false);
            }
            if a1 {
                let _ = AttachThreadInput(me, cur_tid, false);
            }
            if GetForegroundWindow() == target {
                return true;
            }
            sleep(Duration::from_millis(30));
        }
        GetForegroundWindow() == target
    }
}

fn run_brief<F: FnOnce() -> Result<(), String>>(win: &Win, f: F) -> Reply {
    if is_high_risk(&win.image) {
        return Err(format!("needs-focus: {} is high risk (browser, terminal or password manager); refusing to drive it", win.image));
    }
    // Real input in the foreground: no other request's input or focus check may run meanwhile.
    // The caller holds the gate shared (router_input.rs); this takes it alone, then shares again.
    let _alone = crate::win::shared::GATE.exclusive();
    let top = surface::hwnd(win.hwnd);
    let before = focus::snapshot();
    let already_front = before.foreground == win.hwnd;
    let t0 = Instant::now();

    if !already_front {
        if !focus_window(top) {
            let _ = unsafe { SetCursorPos(before.cursor.0, before.cursor.1) };
            let _ = focus::restore(&before);
            return Err("needs-focus: could not briefly focus Chromium/Electron window".into());
        }
        // Let Chromium's renderer process register window activation before input lands.
        sleep(Duration::from_millis(60));
    }

    let op_res = f();
    sleep(Duration::from_millis(50));

    let _ = unsafe { SetCursorPos(before.cursor.0, before.cursor.1) };
    let restored = if already_front {
        true
    } else {
        focus::restore(&before);
        sleep(Duration::from_millis(20));
        focus::snapshot().foreground == before.foreground
    };

    let ms = t0.elapsed().as_millis() as u64;
    op_res?;

    let mut out = Map::new();
    out.insert("via".into(), Value::String("brief-focus".into()));
    out.insert("focusTaken".into(), Value::Bool(true));
    out.insert("focusMs".into(), Value::Number(ms.into()));
    out.insert("focusRestored".into(), Value::Bool(restored));
    if !restored {
        out.insert("note".into(), Value::String("previous foreground could not be restored (elevated or closed)".into()));
    }
    Ok(out)
}

pub fn click(win: &Win, (x, y): (i32, i32), button: &str, count: u32, hold_ms: u32, mods: &[Mod]) -> Reply {
    run_brief(win, || send::click(x, y, button, count, hold_ms, mods))
}

pub fn drag(win: &Win, from: (i32, i32), to: (i32, i32), mods: &[Mod]) -> Reply {
    run_brief(win, || send::drag(from, to, mods))
}

pub fn scroll(win: &Win, (x, y): (i32, i32), direction: &str, notches: u32) -> Reply {
    run_brief(win, || send::scroll(x, y, direction, notches))
}

pub fn type_text(win: &Win, text: &str) -> Reply {
    run_brief(win, || send::text(text))
}

pub fn key(win: &Win, spec: &Spec) -> Reply {
    run_brief(win, || send::key(spec))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn high_risk_blocks_browsers_terminals_and_password_managers() {
        for blocked in ["chrome.exe", "MSEdge.exe", "C:\\Program Files\\Brave\\brave.exe", "windowsterminal.exe", "termius.exe", "1password.exe", "keepassxc.exe"] {
            assert!(is_high_risk(blocked), "{blocked} must be blocked");
        }
        for allowed in ["code.exe", "cursor.exe", "comfyui.exe", "obsidian.exe", "notion.exe"] {
            assert!(!is_high_risk(allowed), "{allowed} should be allowed");
        }
    }
}
