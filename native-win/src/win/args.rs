//! Typed access to request fields, as the macOS router reads them.

use crate::error::OpError;
use serde_json::{Map, Value};

pub type Req = Map<String, Value>;

pub fn str_of<'a>(req: &'a Req, k: &str) -> Option<&'a str> {
    req.get(k).and_then(Value::as_str)
}

pub fn int_of(req: &Req, k: &str) -> Option<i64> {
    req.get(k).and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
}

pub fn num_of(req: &Req, k: &str) -> Option<f64> {
    req.get(k).and_then(Value::as_f64)
}

pub fn point(v: Option<&Value>) -> Option<(f64, f64)> {
    let a = v?.as_array()?;
    (a.len() == 2).then_some(())?;
    Some((a[0].as_f64()?, a[1].as_f64()?))
}

pub fn point_of(req: &Req, k: &str) -> Result<(f64, f64), OpError> {
    point(req.get(k)).ok_or_else(|| OpError::InvalidArgs(format!("{k} must be [x, y]")))
}

/// `size: {width, height}` sent by the client from its last frame.
pub fn size_of(req: &Req) -> Option<(f64, f64)> {
    let s = req.get("size")?.as_object()?;
    Some((s.get("width")?.as_f64()?, s.get("height")?.as_f64()?))
}

pub fn mods_of(req: &Req) -> Vec<String> {
    req.get("modifiers")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|m| m.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

pub fn text_of(req: &Req, k: &str) -> Result<String, OpError> {
    str_of(req, k).map(str::to_string).ok_or_else(|| OpError::InvalidArgs(format!("{k} is required")))
}

/// Frame-pixel points: `[[x, y], ...]`.
pub fn points_of(req: &Req, k: &str) -> Result<Vec<(f64, f64)>, OpError> {
    let arr = req.get(k).and_then(Value::as_array).ok_or_else(|| OpError::InvalidArgs(format!("{k} must be an array")))?;
    let mut out = Vec::with_capacity(arr.len());
    for v in arr {
        let p = point(Some(v)).ok_or_else(|| OpError::InvalidArgs(format!("{k} must contain [x, y] points")))?;
        if !p.0.is_finite() || !p.1.is_finite() {
            return Err(OpError::InvalidArgs(format!("{k} contains a non-finite point")));
        }
        out.push(p);
    }
    Ok(out)
}

/// Draw polylines: `[[[x, y], ...], ...]`, each at least two points, at most 8000 points total.
pub fn lines_of(req: &Req, k: &str) -> Result<Vec<Vec<(f64, f64)>>, OpError> {
    let arr = req.get(k).and_then(Value::as_array).ok_or_else(|| OpError::InvalidArgs(format!("{k} must be an array")))?;
    let mut out = Vec::with_capacity(arr.len());
    let mut total = 0usize;
    for line in arr {
        let line = line.as_array().ok_or_else(|| OpError::InvalidArgs(format!("{k} must contain polylines")))?;
        let mut pts = Vec::with_capacity(line.len());
        for v in line {
            let p = point(Some(v)).ok_or_else(|| OpError::InvalidArgs(format!("{k} must contain [x, y] points")))?;
            if !p.0.is_finite() || !p.1.is_finite() {
                return Err(OpError::InvalidArgs(format!("{k} contains a non-finite point")));
            }
            pts.push(p);
        }
        if pts.len() < 2 {
            return Err(OpError::InvalidArgs("each polyline needs at least two points".into()));
        }
        total += pts.len();
        if total > 8000 {
            return Err(OpError::InvalidArgs("draw takes at most 8000 points per step".into()));
        }
        out.push(pts);
    }
    if out.is_empty() {
        return Err(OpError::InvalidArgs("draw needs at least one polyline".into()));
    }
    Ok(out)
}
