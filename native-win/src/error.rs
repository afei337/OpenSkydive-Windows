//! Error codes returned over the pipe. The text form keeps the macOS helper's prefixes
//! (`permission:`, `needs-focus:`, `not-found:`, `invalid-args:`) so the JS client parses both.

use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum OpError {
    /// `no-desktop`, `elevated (<image>)`.
    Permission(String),
    NeedsFocus(String),
    NotFound(String),
    InvalidArgs(String),
    /// An op this build does not implement yet.
    Unsupported(String),
    /// Free text, sent as is (input functions already carry their own prefix).
    Failed(String),
}

pub type OpResult = Result<serde_json::Map<String, serde_json::Value>, OpError>;

impl fmt::Display for OpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OpError::Permission(s) => write!(f, "permission: {s}"),
            OpError::NeedsFocus(s) => write!(f, "needs-focus: {s}"),
            OpError::NotFound(s) => write!(f, "not-found: {s}"),
            OpError::InvalidArgs(s) => write!(f, "invalid-args: {s}"),
            OpError::Unsupported(s) => write!(f, "unsupported: {s}"),
            OpError::Failed(s) => write!(f, "{s}"),
        }
    }
}

impl From<String> for OpError {
    fn from(s: String) -> Self {
        OpError::Failed(s)
    }
}

#[cfg(windows)]
impl From<windows_core::Error> for OpError {
    fn from(e: windows_core::Error) -> Self {
        OpError::Failed(format!("win32 0x{:08X}: {}", e.code().0 as u32, e.message()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefixes_match_the_macos_helper() {
        assert_eq!(OpError::Permission("no-desktop".into()).to_string(), "permission: no-desktop");
        assert_eq!(OpError::NeedsFocus("x".into()).to_string(), "needs-focus: x");
        assert_eq!(OpError::NotFound("app".into()).to_string(), "not-found: app");
        assert_eq!(OpError::InvalidArgs("op".into()).to_string(), "invalid-args: op");
        assert_eq!(OpError::Unsupported("click".into()).to_string(), "unsupported: click");
        assert_eq!(OpError::from("needs-focus: y".to_string()).to_string(), "needs-focus: y");
    }
}
