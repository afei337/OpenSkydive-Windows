//! BGRA frames: crop to the window's frame bounds, PNG + base64 for the wire, a cheap hash,
//! and an integer downscale for OCR size limits.

use base64::Engine;

#[derive(Debug, Clone, PartialEq)]
pub struct Bgra {
    pub width: u32,
    pub height: u32,
    /// Tightly packed rows, 4 bytes per pixel, top row first.
    pub data: Vec<u8>,
}

impl Bgra {
    /// Copies rows out of a buffer with its own row pitch (a mapped texture or a DIB).
    pub fn from_rows(width: u32, height: u32, pitch: usize, src: &[u8]) -> Bgra {
        let row = width as usize * 4;
        let mut data = Vec::with_capacity(row * height as usize);
        for y in 0..height as usize {
            data.extend_from_slice(&src[y * pitch..y * pitch + row]);
        }
        Bgra { width, height, data }
    }

    /// The part of the image at (x, y) of size w × h, clamped to the image.
    pub fn crop(&self, x: i32, y: i32, w: i32, h: i32) -> Bgra {
        let x0 = x.clamp(0, self.width as i32) as usize;
        let y0 = y.clamp(0, self.height as i32) as usize;
        let x1 = (x + w).clamp(x0 as i32, self.width as i32) as usize;
        let y1 = (y + h).clamp(y0 as i32, self.height as i32) as usize;
        let mut data = Vec::with_capacity((x1 - x0) * (y1 - y0) * 4);
        let stride = self.width as usize * 4;
        for row in y0..y1 {
            data.extend_from_slice(&self.data[row * stride + x0 * 4..row * stride + x1 * 4]);
        }
        Bgra { width: (x1 - x0) as u32, height: (y1 - y0) as u32, data }
    }

    /// Opaque RGBA PNG, base64.
    pub fn png_base64(&self) -> Result<String, String> {
        let mut rgba = self.data.clone();
        for px in rgba.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, self.width, self.height);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_compression(png::Compression::Fast);
            let mut w = enc.write_header().map_err(|e| format!("png: {e}"))?;
            w.write_image_data(&rgba).map_err(|e| format!("png: {e}"))?;
        }
        Ok(base64::engine::general_purpose::STANDARD.encode(out))
    }

    /// FNV-1a over a 64 × 64 sample grid plus the size: changes when the window visibly changes.
    pub fn hash(&self) -> String {
        let mut h: u64 = 0xcbf29ce484222325;
        let mut mix = |b: u8| {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        };
        for b in self.width.to_le_bytes().into_iter().chain(self.height.to_le_bytes()) {
            mix(b);
        }
        if self.width > 0 && self.height > 0 {
            for gy in 0..64u64 {
                for gx in 0..64u64 {
                    let x = (gx * self.width as u64 / 64) as usize;
                    let y = (gy * self.height as u64 / 64) as usize;
                    let i = (y * self.width as usize + x) * 4;
                    // Drop the low bits so dithering and cursor blink noise do not count.
                    mix(self.data[i] & 0xF8);
                    mix(self.data[i + 1] & 0xF8);
                    mix(self.data[i + 2] & 0xF8);
                }
            }
        }
        format!("{h:016x}")
    }

    /// True when the window shows nothing below its title bar: on a 64 × 64 sample grid inside a
    /// small margin, almost no neighbours differ by more than a faint gradient. With the display asleep
    /// Windows stops laying out UWP and WinUI apps: a freshly started Paint shows only its title bar.
    pub fn looks_blank(&self) -> bool {
        const N: usize = 64;
        let (w, h) = (self.width as usize, self.height as usize);
        if w < 64 || h < 64 {
            return false;
        }
        let (x0, x1) = (w / 50 + 1, w - w / 50 - 2);
        let (y0, y1) = ((h * 6 / 100).max(40.min(h / 4)), h - h / 50 - 2);
        let at = |gx: usize, gy: usize| {
            let (x, y) = (x0 + gx * (x1 - x0) / (N - 1), y0 + gy * (y1 - y0) / (N - 1));
            let i = (y * w + x) * 4;
            [self.data[i], self.data[i + 1], self.data[i + 2]]
        };
        let differs = |a: [u8; 3], b: [u8; 3]| (0..3).any(|c| a[c].abs_diff(b[c]) > 24);
        let mut edges = 0;
        for gy in 0..N {
            for gx in 0..N {
                let p = at(gx, gy);
                edges += usize::from(gx + 1 < N && differs(p, at(gx + 1, gy)));
                edges += usize::from(gy + 1 < N && differs(p, at(gx, gy + 1)));
            }
        }
        edges <= 8
    }

    /// Box downscale by an integer factor (OCR engines cap the image side).
    pub fn downscale(&self, f: u32) -> Bgra {
        if f <= 1 {
            return self.clone();
        }
        let (w, h) = (self.width / f, self.height / f);
        let mut data = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                let mut acc = [0u32; 4];
                for dy in 0..f {
                    for dx in 0..f {
                        let i = (((y * f + dy) * self.width + x * f + dx) * 4) as usize;
                        for c in 0..4 {
                            acc[c] += self.data[i + c] as u32;
                        }
                    }
                }
                data.extend(acc.iter().map(|v| (v / (f * f)) as u8));
            }
        }
        Bgra { width: w, height: h, data }
    }

    /// Scale down by the smallest integer factor that makes the width at most `max_width`
    /// (the live video stream's cap; a frame already at or below it is returned as is).
    pub fn scale_to_width(&self, max_width: u32) -> Bgra {
        if max_width == 0 || self.width <= max_width {
            return self.clone();
        }
        self.downscale(((self.width + max_width - 1) / max_width).max(1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn img(w: u32, h: u32) -> Bgra {
        let data = (0..w * h).flat_map(|i| [i as u8, (i >> 8) as u8, 7, 0]).collect();
        Bgra { width: w, height: h, data }
    }

    #[test]
    fn crop_and_rows() {
        let a = img(4, 3);
        let c = a.crop(1, 1, 2, 5);
        assert_eq!((c.width, c.height), (2, 2));
        assert_eq!(&c.data[..4], &a.data[(4 + 1) * 4..(4 + 1) * 4 + 4]);
        assert_eq!(a.crop(-3, -3, 100, 100), a);
        assert_eq!(a.crop(9, 9, 2, 2).data.len(), 0);
        let mut padded = Vec::new();
        for row in a.data.chunks(16) {
            padded.extend_from_slice(row);
            padded.extend_from_slice(&[9; 16]);
        }
        assert_eq!(Bgra::from_rows(4, 3, 32, &padded), a);
    }

    #[test]
    fn png_round_trip_and_hash() {
        let a = img(5, 4);
        let bytes = base64::engine::general_purpose::STANDARD.decode(a.png_base64().unwrap()).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(bytes)).read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size()];
        let info = reader.next_frame(&mut buf).unwrap();
        assert_eq!((info.width, info.height), (5, 4));
        assert_eq!(&buf[..4], &[7, 0, 0, 255]); // BGRA (0,0,7,0) → RGBA (7,0,0,255)
        let mut b = a.clone();
        assert_eq!(a.hash(), b.hash());
        b.data[0] ^= 0xF0;
        assert_ne!(a.hash(), b.hash());
        assert_ne!(img(5, 4).hash(), img(4, 5).hash());
    }

    fn fill(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 3]) -> Bgra {
        let mut data = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                let [b, g, r] = f(x, y);
                data.extend_from_slice(&[b, g, r, 255]);
            }
        }
        Bgra { width: w, height: h, data }
    }

    #[test]
    fn blank_frames() {
        // One colour, and a faint backdrop gradient (Mica), are blank.
        assert!(fill(800, 600, |_, _| [32, 32, 32]).looks_blank());
        assert!(fill(800, 600, |x, y| [30 + (x / 40) as u8, 30, 34 + (y / 40) as u8]).looks_blank());
        // A drawn title bar, its caption and a 1 px window border over an undrawn client area.
        assert!(fill(800, 600, |x, y| match (x, y) {
            (0 | 799, _) | (_, 599) => [200, 120, 0],
            (_, 0..=30) if x % 9 < 3 && (10..20).contains(&y) => [255, 255, 255],
            (_, 0..=30) => [200, 120, 0],
            _ => [32, 32, 32],
        })
        .looks_blank());
        // Text lines and a toolbar are content.
        assert!(!fill(800, 600, |x, y| if y % 24 < 12 && x % 7 < 3 { [0, 0, 0] } else { [250, 250, 250] }).looks_blank());
        assert!(!fill(800, 600, |x, y| if (60..100).contains(&y) && x % 50 < 25 { [90, 90, 90] } else { [250, 250, 250] }).looks_blank());
        // Too small to judge.
        assert!(!fill(8, 8, |_, _| [0, 0, 0]).looks_blank());
    }

    #[test]
    fn downscale_averages() {
        let a = Bgra { width: 2, height: 2, data: vec![0, 0, 0, 0, 4, 4, 4, 4, 8, 8, 8, 8, 12, 12, 12, 12] };
        assert_eq!(a.downscale(2), Bgra { width: 1, height: 1, data: vec![6, 6, 6, 6] });
        assert_eq!(a.downscale(1), a);
    }

    #[test]
    fn scale_to_width_caps_the_width() {
        let a = img(10, 4);
        let s = a.scale_to_width(6);
        assert_eq!((s.width, s.height), (5, 2));
        assert_eq!(a.scale_to_width(10), a);
        assert_eq!(a.scale_to_width(0), a);
        assert_eq!(a.scale_to_width(3), a.downscale(4));
    }
}
