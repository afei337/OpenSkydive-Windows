//! One frame of one window: Windows.Graphics.Capture (no border, no cursor), PrintWindow as the
//! fallback. The result is cropped to the DWM extended frame bounds, the same rect `window`
//! reports, so frame pixels map 1:1 onto screen pixels. No capture session outlives the call.

use super::{geom, printwin};
use crate::error::OpError;
use crate::raster::Bgra;
use std::time::{Duration, Instant};
use windows::core::Interface;
use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Win32::Foundation::{HMODULE, HWND, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

pub struct Gpu {
    d3d: ID3D11Device,
    ctx: ID3D11DeviceContext,
    device: IDirect3DDevice,
}

impl Gpu {
    pub fn new() -> Result<Gpu, OpError> {
        let mut d3d = None;
        let mut ctx = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut d3d),
                None,
                Some(&mut ctx),
            )?;
        }
        let d3d: ID3D11Device = d3d.ok_or_else(|| OpError::Failed("no D3D11 device".into()))?;
        let ctx = ctx.ok_or_else(|| OpError::Failed("no D3D11 context".into()))?;
        let dxgi: IDXGIDevice = d3d.cast()?;
        let device: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }?.cast()?;
        Ok(Gpu { d3d, ctx, device })
    }

    fn wgc(&self, hwnd: HWND) -> Result<Bgra, OpError> {
        let interop = windows_core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(hwnd) }?;
        let size = item.Size()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&self.device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, size)?;
        let session = pool.CreateCaptureSession(&item)?;
        let _ = session.SetIsBorderRequired(false);
        let _ = session.SetIsCursorCaptureEnabled(false);
        session.StartCapture()?;
        let start = Instant::now();
        let frame = loop {
            if let Ok(f) = pool.TryGetNextFrame() {
                break Ok(f);
            }
            if start.elapsed() > Duration::from_millis(1500) {
                break Err(OpError::Failed("capture: no frame within 1.5 s".into()));
            }
            std::thread::sleep(Duration::from_millis(4));
        };
        let out = frame.and_then(|f| {
            let content = f.ContentSize()?;
            let img = self.read(&f.Surface()?.cast::<IDirect3DDxgiInterfaceAccess>()?, content.Width, content.Height);
            let _ = f.Close();
            img
        });
        let _ = session.Close();
        let _ = pool.Close();
        out
    }

    fn read(&self, access: &IDirect3DDxgiInterfaceAccess, cw: i32, ch: i32) -> Result<Bgra, OpError> {
        let tex: ID3D11Texture2D = unsafe { access.GetInterface() }?;
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { tex.GetDesc(&mut desc) };
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        desc.MiscFlags = 0;
        let mut staging = None;
        unsafe { self.d3d.CreateTexture2D(&desc, None, Some(&mut staging)) }?;
        let staging = staging.ok_or_else(|| OpError::Failed("no staging texture".into()))?;
        unsafe { self.ctx.CopyResource(&staging, &tex) };
        let mut map = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe { self.ctx.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut map)) }?;
        let w = (cw.max(0) as u32).min(desc.Width);
        let h = (ch.max(0) as u32).min(desc.Height);
        let pitch = map.RowPitch as usize;
        let src = unsafe { std::slice::from_raw_parts(map.pData as *const u8, pitch * desc.Height as usize) };
        let img = Bgra::from_rows(w, h, pitch, src);
        unsafe { self.ctx.Unmap(&staging, 0) };
        Ok(img)
    }
}

/// Crops a capture of `hwnd` to its frame bounds. The capture covers either the frame bounds
/// already or the full window rect (with the invisible resize border); anything else is
/// anchored at the window rect's origin.
pub fn crop_to_frame(img: Bgra, frame: RECT, wr: RECT) -> Bgra {
    let (fw, fh) = (frame.right - frame.left, frame.bottom - frame.top);
    if img.width as i32 == fw && img.height as i32 == fh {
        return img;
    }
    img.crop(frame.left - wr.left, frame.top - wr.top, fw, fh)
}

pub struct Captured {
    pub image: Bgra,
    pub frame: RECT,
    pub method: &'static str,
    /// The window shows nothing below its title bar (`Bgra::looks_blank`), whichever method ran.
    pub blank: bool,
}

/// Captures the window, WGC first, PrintWindow when WGC fails, returns nothing or a blank window
/// (PrintWindow's frame is kept only when it shows something).
pub fn capture(gpu: Option<&Gpu>, hwnd: HWND) -> Result<Captured, OpError> {
    let frame = geom::frame_rect(hwnd);
    let wr = geom::window_rect(hwnd);
    let wgc = match gpu {
        Some(g) => g.wgc(hwnd),
        None => Err(OpError::Failed("no GPU device".into())),
    };
    let (image, method) = match wgc {
        Ok(img) if img.width > 0 && img.height > 0 => (crop_to_frame(img, frame, wr), "wgc"),
        Ok(_) | Err(_) => (crop_to_frame(printwin::print_window(hwnd, wr)?, frame, wr), "printwindow"),
    };
    if method == "wgc" && image.looks_blank() {
        if let Ok(pw) = printwin::print_window(hwnd, wr).map(|raw| crop_to_frame(raw, frame, wr)) {
            if !pw.looks_blank() {
                return Ok(Captured { image: pw, frame, method: "printwindow", blank: false });
            }
        }
    }
    let blank = image.looks_blank();
    Ok(Captured { image, frame, method, blank })
}
