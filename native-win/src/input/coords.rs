//! Frame pixels to screen pixels. A frame covers the window's DWM extended frame bounds 1:1 in
//! physical pixels; a client that resized the frame sends its `size`, and points scale with it.

/// `rect` is (x, y, w, h) in virtual-screen physical pixels; `size` the frame the point was
/// measured on (None = the rect itself); `pt` a point in that frame.
pub fn to_screen(rect: (i32, i32, i32, i32), size: Option<(f64, f64)>, pt: (f64, f64)) -> Result<(i32, i32), String> {
    let (x, y, w, h) = rect;
    if w <= 0 || h <= 0 {
        return Err("needs-focus: window has no area (minimized or hidden)".into());
    }
    let (sw, sh) = size.filter(|(a, b)| *a > 0.0 && *b > 0.0).unwrap_or((w as f64, h as f64));
    if !pt.0.is_finite() || !pt.1.is_finite() || pt.0 < 0.0 || pt.1 < 0.0 || pt.0 >= sw || pt.1 >= sh {
        return Err(format!("invalid-args: point [{}, {}] is outside the {}x{} frame", pt.0, pt.1, sw, sh));
    }
    let px = (pt.0 * w as f64 / sw).floor() as i32;
    let py = (pt.1 * h as f64 / sh).floor() as i32;
    Ok((x + px.min(w - 1), y + py.min(h - 1)))
}

/// Pack client coordinates into a mouse message LPARAM (signed 16-bit each).
pub fn pack(x: i32, y: i32) -> isize {
    ((y as i16 as u16 as isize) << 16) | (x as i16 as u16 as isize)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_to_one() {
        assert_eq!(to_screen((100, 50, 800, 600), None, (10.0, 20.0)), Ok((110, 70)));
        assert_eq!(to_screen((100, 50, 800, 600), Some((800.0, 600.0)), (799.9, 599.9)), Ok((899, 649)));
    }

    #[test]
    fn scaled_frame_and_high_dpi() {
        // 150 % DPI: the window is 1200x900 physical; the client downscaled the frame to 600x450
        assert_eq!(to_screen((0, 0, 1200, 900), Some((600.0, 450.0)), (300.0, 225.0)), Ok((600, 450)));
        // second monitor left of the primary: negative virtual-screen origin
        assert_eq!(to_screen((-1920, -200, 1920, 1080), Some((960.0, 540.0)), (1.0, 1.0)), Ok((-1918, -198)));
        // upscaled frame (client sent a larger size)
        assert_eq!(to_screen((10, 10, 400, 300), Some((800.0, 600.0)), (799.0, 599.0)), Ok((409, 309)));
    }

    #[test]
    fn outside_or_empty() {
        assert!(to_screen((0, 0, 800, 600), None, (800.0, 10.0)).unwrap_err().starts_with("invalid-args"));
        assert!(to_screen((0, 0, 800, 600), None, (-1.0, 10.0)).is_err());
        assert!(to_screen((0, 0, 800, 600), None, (f64::NAN, 1.0)).is_err());
        assert!(to_screen((0, 0, 0, 0), None, (1.0, 1.0)).unwrap_err().starts_with("needs-focus"));
    }

    #[test]
    fn pack_signed() {
        assert_eq!(pack(-10, 20), (20 << 16) | 0xFFF6);
    }
}
