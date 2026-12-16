//! Windows.Media.Ocr returns Chinese and Japanese lines with a space between every character;
//! join them back so `observe` text matches what the app shows.

fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x3000..=0x303F | 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF | 0x20000..=0x2FA1F)
}

/// Removes a space only when the characters on both sides are CJK.
pub fn join_cjk(words: &[String]) -> String {
    let mut out = String::new();
    for w in words {
        let w = w.trim();
        if w.is_empty() {
            continue;
        }
        let glue = match (out.chars().last(), w.chars().next()) {
            (Some(a), Some(b)) => !(is_cjk(a) && is_cjk(b)),
            _ => false,
        };
        if glue {
            out.push(' ');
        }
        out.push_str(w);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn joins_cjk_only() {
        assert_eq!(join_cjk(&v(&["文件", "传", "输", "助手"])), "文件传输助手");
        assert_eq!(join_cjk(&v(&["Hello", "world"])), "Hello world");
        assert_eq!(join_cjk(&v(&["打开", "Notepad", "了"])), "打开 Notepad 了");
        assert_eq!(join_cjk(&v(&["你好", "，", "世界"])), "你好，世界");
        assert_eq!(join_cjk(&v(&[" ", "a"])), "a");
    }
}
