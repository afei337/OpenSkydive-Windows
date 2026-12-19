//! openskydive-native.exe: OpenSkydive's Windows helper. Same JSON-lines protocol and ops as the
//! macOS helper (docs/native-executor.md), served on a per-user named pipe
//! (docs/windows-executor.md).
#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
// Off Windows only the platform-neutral modules build, for their unit tests.
#![cfg_attr(not(windows), allow(dead_code))]

mod appname;
mod axfmt;
mod cover;
mod error;
mod instance;
mod lanes;
mod ocrtext;
mod proto;
mod raster;

#[cfg(windows)]
mod input;
#[cfg(windows)]
mod win;

#[cfg(windows)]
fn main() {
    std::process::exit(win::run());
}

#[cfg(not(windows))]
fn main() {
    eprintln!("openskydive-native is the Windows helper; on macOS use native/ (OpenSkydiveNative.app)");
    std::process::exit(2);
}
