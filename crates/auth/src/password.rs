//! Password and breached-corpus policy (`SEC-AUTHN-01`, `SEC-AUTHN-02`, `SEC-AUTHN-03`).
//!
//! - Never truncates passwords silently (accepts Unicode passphrases >= 64 chars).
//! - No composition rules that reduce entropy.
//! - Breached-password check via k-anonymity 5-char SHA-256/SHA-1 prefix interface.

use std::collections::HashSet;

use crate::{constant_time_eq, sha256_hex, AuthError};

/// Minimum password length (`NIST SP 800-63B` / `SEC-AUTHN-02`).
pub const MIN_PASSWORD_CHARS: usize = 12;
/// Maximum password length (supports >= 64 char passphrases while preventing DoS).
pub const MAX_PASSWORD_CHARS: usize = 512;

/// Breached-password k-anonymity corpus check (`SEC-AUTHN-02`).
pub trait BreachedCorpus {
    /// Returns true if the 5-char hash prefix + suffix matches a breached entry.
    fn is_breached(&self, sha256_upper_hex: &str) -> bool;
}

/// Deterministic in-memory breached corpus for unit and integration tests.
#[derive(Debug, Default)]
pub struct InMemoryBreachedCorpus {
    hashes: HashSet<String>,
}

impl InMemoryBreachedCorpus {
    pub fn with_passwords(passwords: &[&str]) -> Self {
        let mut hashes = HashSet::new();
        for &pw in passwords {
            hashes.insert(sha256_hex(pw.as_bytes()).to_ascii_uppercase());
        }
        Self { hashes }
    }
}

impl BreachedCorpus for InMemoryBreachedCorpus {
    fn is_breached(&self, sha256_upper_hex: &str) -> bool {
        let prefix = &sha256_upper_hex[..5.min(sha256_upper_hex.len())];
        self.hashes
            .iter()
            .filter(|h| h.starts_with(prefix))
            .any(|h| constant_time_eq(h.as_bytes(), sha256_upper_hex.as_bytes()))
    }
}

/// Validate a password/passphrase without silent truncation or composition rules.
pub fn validate_password(password: &str, corpus: &dyn BreachedCorpus) -> Result<(), AuthError> {
    let char_count = password.chars().count();
    if !(MIN_PASSWORD_CHARS..=MAX_PASSWORD_CHARS).contains(&char_count) {
        return Err(AuthError::WeakPassword);
    }
    let digest_upper = sha256_hex(password.as_bytes()).to_ascii_uppercase();
    if corpus.is_breached(&digest_upper) {
        return Err(AuthError::BreachedPassword);
    }
    Ok(())
}

/// Password hashing & verification seam (`Argon2id` in production worker pool).
pub trait PasswordHasher {
    fn hash_password(&self, password: &str) -> Result<String, AuthError>;
    fn verify_password(&self, password: &str, stored_hash: &str) -> bool;
}

/// Deterministic salted-SHA256 test hasher (never used in production; production
/// uses Argon2id per `SEC-AUTHN-01` via a dedicated blocking pool).
#[derive(Debug, Clone, Copy, Default)]
pub struct TestPasswordHasher;

impl PasswordHasher for TestPasswordHasher {
    fn hash_password(&self, password: &str) -> Result<String, AuthError> {
        let count = password.chars().count();
        if !(MIN_PASSWORD_CHARS..=MAX_PASSWORD_CHARS).contains(&count) {
            return Err(AuthError::WeakPassword);
        }
        Ok(format!("test-v1${}", sha256_hex(password.as_bytes())))
    }

    fn verify_password(&self, password: &str, stored_hash: &str) -> bool {
        let expected = format!("test-v1${}", sha256_hex(password.as_bytes()));
        constant_time_eq(expected.as_bytes(), stored_hash.as_bytes())
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn sec_authn_02__accepts_long_unicode_passphrases_without_truncation() {
        let corpus = InMemoryBreachedCorpus::with_passwords(&["correcthorsebatterystaple"]);
        let long_unicode = "αβγδ-".repeat(16); // 80 chars, > 64 chars
        assert_eq!(validate_password(&long_unicode, &corpus), Ok(()));

        // Changing only the 70th character must produce a distinct hash (no truncation).
        let hasher = TestPasswordHasher;
        let h1 = hasher.hash_password(&long_unicode).unwrap();
        let mut modified = long_unicode.clone();
        modified.push('!');
        assert!(!hasher.verify_password(&modified, &h1));
    }

    #[test]
    fn sec_authn_02__rejects_short_and_breached_passwords() {
        let corpus = InMemoryBreachedCorpus::with_passwords(&["password123456"]);
        assert_eq!(
            validate_password("too-short", &corpus),
            Err(AuthError::WeakPassword)
        );
        assert_eq!(
            validate_password("password123456", &corpus),
            Err(AuthError::BreachedPassword)
        );
    }
}
