//! JSON-lines framing, identical to the macOS helper: one request object per line in,
//! one reply object per line out, `id` echoed, `ok` set by the router.

use crate::error::{OpError, OpResult};
use serde_json::{Map, Value};

/// Splits a byte stream into complete lines; keeps the unfinished tail between reads.
#[derive(Default)]
pub struct LineBuffer {
    buf: Vec<u8>,
}

/// A single request line may carry a long `type` text, never megabytes.
pub const MAX_LINE: usize = 4 * 1024 * 1024;

impl LineBuffer {
    /// Appends bytes and returns every complete line (without `\n` or a trailing `\r`).
    /// Blank lines are skipped. A line over `MAX_LINE` is returned as an error marker.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Result<String, String>> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=pos).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            if line.iter().all(|b| b.is_ascii_whitespace()) {
                continue;
            }
            out.push(String::from_utf8(line).map_err(|_| "invalid-args: request is not UTF-8".to_string()));
        }
        if self.buf.len() > MAX_LINE {
            self.buf.clear();
            out.push(Err("invalid-args: request line too long".to_string()));
        }
        out
    }
}

/// Parses one request line into an object; anything else is an `invalid-args` error.
pub fn parse_request(line: &str) -> Result<Map<String, Value>, OpError> {
    match serde_json::from_str::<Value>(line) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Err(OpError::InvalidArgs("request must be a JSON object".into())),
        Err(e) => Err(OpError::InvalidArgs(format!("bad JSON: {e}"))),
    }
}

/// Builds the reply line (with the trailing newline) for a request id and an op result.
pub fn encode_reply(id: Option<&Value>, result: OpResult) -> String {
    let mut out = match result {
        Ok(mut m) => {
            m.insert("ok".into(), Value::Bool(true));
            m
        }
        Err(e) => {
            let mut m = Map::new();
            m.insert("ok".into(), Value::Bool(false));
            m.insert("error".into(), Value::String(e.to_string()));
            m
        }
    };
    if let Some(id) = id {
        out.insert("id".into(), id.clone());
    }
    let mut s = Value::Object(out).to_string();
    s.push('\n');
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn splits_lines_across_reads() {
        let mut lb = LineBuffer::default();
        assert!(lb.push(b"{\"id\":1,").is_empty());
        let got = lb.push(b"\"op\":\"ping\"}\r\n\n{\"id\":2}\n{\"id\"");
        assert_eq!(got, vec![Ok("{\"id\":1,\"op\":\"ping\"}".to_string()), Ok("{\"id\":2}".to_string())]);
        assert_eq!(lb.push(b":3}\n"), vec![Ok("{\"id\":3}".to_string())]);
    }

    #[test]
    fn keeps_unicode_intact() {
        let mut lb = LineBuffer::default();
        let line = "{\"op\":\"type\",\"text\":\"你好 👋\"}\n".as_bytes();
        let (a, b) = line.split_at(17);
        assert!(lb.push(a).is_empty());
        let req = parse_request(&lb.push(b)[0].clone().unwrap()).unwrap();
        assert_eq!(req["text"], "你好 👋");
    }

    #[test]
    fn rejects_non_objects() {
        assert!(matches!(parse_request("[1]"), Err(OpError::InvalidArgs(_))));
        assert!(matches!(parse_request("{"), Err(OpError::InvalidArgs(_))));
    }

    #[test]
    fn encodes_ok_and_error_replies() {
        let mut m = Map::new();
        m.insert("text".into(), json!("x"));
        let ok: Value = serde_json::from_str(&encode_reply(Some(&json!(7)), Ok(m))).unwrap();
        assert_eq!(ok, json!({"id": 7, "ok": true, "text": "x"}));
        let line = encode_reply(Some(&json!("a")), Err(OpError::Permission("no-desktop".into())));
        assert!(line.ends_with('\n') && !line[..line.len() - 1].contains('\n'));
        let err: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(err, json!({"id": "a", "ok": false, "error": "permission: no-desktop"}));
        let no_id: Value = serde_json::from_str(&encode_reply(None, Ok(Map::new()))).unwrap();
        assert_eq!(no_id, json!({"ok": true}));
    }
}
