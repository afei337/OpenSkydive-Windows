//! Pixel readback for surfaces whose UIA tree does not show the change (scroll in Electron).

use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

/// FNV-1a hash of the window as PrintWindow(PW_RENDERFULLCONTENT) renders it, top 40 px skipped.
pub fn hash(h: HWND) -> String {
    unsafe {
        let mut r = RECT::default();
        if GetWindowRect(h, &mut r).is_err() {
            return "<none>".into();
        }
        let (w, ht) = (r.right - r.left, r.bottom - r.top);
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, w, ht);
        let old = SelectObject(dc, bmp.into());
        let ok = PrintWindow(h, dc, PRINT_WINDOW_FLAGS(2)).as_bool();
        let mut bi = BITMAPINFO::default();
        bi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -ht,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        };
        let mut buf = vec![0u8; (w * ht * 4) as usize];
        GetDIBits(dc, bmp, 0, ht as u32, Some(buf.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
        SelectObject(dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        if !ok {
            return "<none>".into();
        }
        let mut x: u64 = 0xcbf29ce484222325;
        for b in &buf[(40 * w * 4) as usize..] {
            x ^= *b as u64;
            x = x.wrapping_mul(0x100000001b3);
        }
        format!("{x:016x}")
    }
}
