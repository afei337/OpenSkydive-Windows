//! Windows.Media.Ocr over a captured frame. Language: the first installed of zh-Hans, zh-Hant,
//! en-US (each engine reads Latin text too). Lines come back in frame pixels, top-left origin.

use crate::error::OpError;
use crate::ocrtext::join_cjk;
use crate::raster::Bgra;
use serde_json::{json, Value};
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;

const ORDER: [&str; 5] = ["zh-hans", "zh-cn", "zh-hant", "zh-tw", "en"];

fn engine() -> Result<OcrEngine, OpError> {
    let langs = OcrEngine::AvailableRecognizerLanguages()?;
    let mut tags = Vec::new();
    for l in langs {
        tags.push((l.LanguageTag()?.to_string().to_lowercase(), l));
    }
    for want in ORDER {
        if let Some((_, l)) = tags.iter().find(|(t, _)| t.starts_with(want)) {
            return Ok(OcrEngine::TryCreateFromLanguage(l)?);
        }
    }
    OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| OpError::Failed("ocr: no OCR language installed".into()))
}

pub struct Ocr {
    engine: Option<OcrEngine>,
}

impl Ocr {
    pub fn new() -> Ocr {
        Ocr { engine: None }
    }

    pub fn recognize(&mut self, img: &Bgra) -> Result<Vec<Value>, OpError> {
        if self.engine.is_none() {
            self.engine = Some(engine()?);
        }
        let engine = self.engine.as_ref().unwrap();
        let max = OcrEngine::MaxImageDimension().unwrap_or(2600).max(1);
        let f = img.width.max(img.height).div_ceil(max).max(1);
        let small = img.downscale(f);
        if small.width == 0 || small.height == 0 {
            return Ok(Vec::new());
        }
        let writer = DataWriter::new()?;
        writer.WriteBytes(&small.data)?;
        let buf = writer.DetachBuffer()?;
        let bmp = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
            &buf,
            BitmapPixelFormat::Bgra8,
            small.width as i32,
            small.height as i32,
            BitmapAlphaMode::Ignore,
        )?;
        let result = engine.RecognizeAsync(&bmp)?.join()?;
        let k = f as f64;
        let mut out = Vec::new();
        for line in result.Lines()? {
            let mut words = Vec::new();
            let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
            for w in line.Words()? {
                words.push(w.Text()?.to_string());
                let r = w.BoundingRect()?;
                x0 = x0.min(r.X as f64);
                y0 = y0.min(r.Y as f64);
                x1 = x1.max((r.X + r.Width) as f64);
                y1 = y1.max((r.Y + r.Height) as f64);
            }
            let text = join_cjk(&words);
            if text.is_empty() || x1 < x0 {
                continue;
            }
            out.push(json!({
                "text": text,
                "x": (x0 * k).round(),
                "y": (y0 * k).round(),
                "width": ((x1 - x0) * k).round(),
                "height": ((y1 - y0) * k).round(),
                "confidence": 1,
            }));
        }
        Ok(out)
    }
}
