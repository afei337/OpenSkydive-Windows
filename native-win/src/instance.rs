//! Single-instance key: one helper per pipe, so a helper on a test or side pipe
//! (OPENSKYDIVE_NATIVE_SOCK) never blocks the default one, nor the reverse.

/// `Local\` mutex name for a pipe path such as `\\.\pipe\openskydive-native-admin`. The pipe's own
/// name already carries the user for the default pipe; any character a kernel object name cannot
/// hold (a backslash) becomes `-`, and the name is cut to stay well under MAX_PATH.
pub fn mutex_name(pipe: &str) -> String {
    let lower = pipe.to_lowercase();
    let name = lower.strip_prefix("\\\\.\\pipe\\").unwrap_or(&lower);
    let safe: String = name.chars().map(|c| if c.is_alphanumeric() || "-_.".contains(c) { c } else { '-' }).take(200).collect();
    format!("Local\\openskydive-native-pipe-{safe}")
}

#[cfg(test)]
mod tests {
    use super::mutex_name;

    #[test]
    fn one_mutex_per_pipe() {
        let default = mutex_name("\\\\.\\pipe\\openskydive-native-admin");
        assert_eq!(default, "Local\\openskydive-native-pipe-openskydive-native-admin");
        assert_ne!(default, mutex_name("\\\\.\\pipe\\openskydive-native-e2e-42"));
        // Pipe names are case-insensitive, so are the instances.
        assert_eq!(default, mutex_name("\\\\.\\PIPE\\OpenSkydive-Native-Admin"));
    }

    #[test]
    fn no_backslash_after_the_namespace() {
        let n = mutex_name("\\\\.\\pipe\\a\\b c");
        assert_eq!(n.matches('\\').count(), 1);
        assert!(n.ends_with("a-b-c"));
    }
}
