#![forbid(unsafe_code)]
//! Secret redaction — SEC-SEC-02, SEC-LOG-01.
//! `Secret<T>` never exposes the value via `Debug`/`Display`. No `Clone` of
//! the inner value except through explicit `expose()` at the narrow use site.

use std::fmt;

/// Opaque wrapper for secret material (keys, tokens). Zero `Debug` leakage.
pub struct Secret<T> {
    inner: T,
}

impl<T> Secret<T> {
    pub fn new(value: T) -> Self {
        Self { inner: value }
    }

    /// Narrow exposure point — call only where the secret is actually needed
    /// (signing, comparing in constant time, sending to KMS).
    pub fn expose(&self) -> &T {
        &self.inner
    }
}

impl<T> fmt::Debug for Secret<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Secret([REDACTED])")
    }
}

/// Constant-time equality for secret bytes (SEC-AUTHN-03). Rejects early only
/// on length mismatch (lengths are not secret here: fixed-size hashes/keys).
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn sec_sec_02__secret_debug_never_leaks_value() {
        let s = Secret::new(String::from("sb_secret_supersecret123"));
        let dbg = format!("{s:?}");
        assert!(!dbg.contains("supersecret"), "{dbg}");
        assert!(dbg.contains("REDACTED"), "{dbg}");
        assert_eq!(s.expose(), "sb_secret_supersecret123");
    }

    #[test]
    fn sec_authn_03__constant_time_eq_matrix() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
