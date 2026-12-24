//! Magic link / OTP challenge store + Email adapter + `FakeInbox` (`P1-E04-T02`, `FR-AU-003`).

use std::collections::HashMap;

use kestrel_common::ids::is_valid_project_ref;

use crate::{constant_time_eq, normalize_email, sha256_hex, AuthError};

pub const OTP_TTL_SECS: u64 = 600;
pub const MAX_OTP_ATTEMPTS: u8 = 5;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboundEmail {
    pub to: String,
    pub subject: String,
    pub body: String,
}

/// Email delivery adapter trait (production uses SMTP/API provider; tests use `FakeInbox`).
pub trait EmailAdapter {
    fn send(&mut self, msg: OutboundEmail) -> Result<(), AuthError>;
}

/// Deterministic in-memory fake inbox for testing auth flows (`TESTING.md` §4).
#[derive(Debug, Default)]
pub struct FakeInbox {
    pub messages: Vec<OutboundEmail>,
}

impl EmailAdapter for FakeInbox {
    fn send(&mut self, msg: OutboundEmail) -> Result<(), AuthError> {
        self.messages.push(msg);
        Ok(())
    }
}

#[derive(Debug, Clone)]
struct OtpChallenge {
    code_hash: String,
    expires_at_secs: u64,
    attempts: u8,
    consumed: bool,
}

#[derive(Debug, Default)]
pub struct OtpStore {
    challenges: HashMap<(String, String), OtpChallenge>,
}

impl OtpStore {
    /// Issue a single-use OTP/magic-link challenge and send it via `email_adapter`.
    pub fn issue(
        &mut self,
        project_ref: &str,
        raw_email: &str,
        raw_code: &str,
        now_secs: u64,
        email_adapter: &mut dyn EmailAdapter,
    ) -> Result<(), AuthError> {
        if !is_valid_project_ref(project_ref) || raw_code.len() < 6 {
            return Err(AuthError::InvalidInput);
        }
        let email = normalize_email(raw_email)?;
        let code_hash = sha256_hex(raw_code.as_bytes());
        self.challenges.insert(
            (project_ref.to_string(), email.clone()),
            OtpChallenge {
                code_hash,
                expires_at_secs: now_secs.saturating_add(OTP_TTL_SECS),
                attempts: 0,
                consumed: false,
            },
        );
        email_adapter.send(OutboundEmail {
            to: email,
            subject: "Your Kestrel sign-in code".to_string(),
            body: format!("Use code {raw_code} within 10 minutes."),
        })
    }

    /// Verify and consume a single-use OTP challenge.
    pub fn verify(
        &mut self,
        project_ref: &str,
        raw_email: &str,
        presented_code: &str,
        now_secs: u64,
    ) -> Result<(), AuthError> {
        if !is_valid_project_ref(project_ref) {
            return Err(AuthError::InvalidInput);
        }
        let email = normalize_email(raw_email)?;
        let Some(challenge) = self.challenges.get_mut(&(project_ref.to_string(), email)) else {
            return Err(AuthError::InvalidCredentials);
        };
        if challenge.consumed || now_secs > challenge.expires_at_secs {
            return Err(AuthError::InvalidCredentials);
        }
        if challenge.attempts >= MAX_OTP_ATTEMPTS {
            return Err(AuthError::RateLimited {
                retry_after_secs: challenge.expires_at_secs.saturating_sub(now_secs).max(1),
            });
        }
        challenge.attempts = challenge.attempts.saturating_add(1);
        let presented_hash = sha256_hex(presented_code.as_bytes());
        if !constant_time_eq(challenge.code_hash.as_bytes(), presented_hash.as_bytes()) {
            return Err(AuthError::InvalidCredentials);
        }
        challenge.consumed = true;
        Ok(())
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    const PROJ: &str = "aaaaaaaaaaaaaaaaaaaa";

    #[test]
    fn fr_au_003__otp_is_single_use_and_rate_limited_after_max_attempts() {
        let mut store = OtpStore::default();
        let mut inbox = FakeInbox::default();
        store
            .issue(PROJ, "Alice@Example.com", "849201", 1000, &mut inbox)
            .unwrap();
        assert_eq!(inbox.messages.len(), 1);
        assert_eq!(inbox.messages[0].to, "alice@example.com");

        // Wrong attempts up to MAX_OTP_ATTEMPTS
        for _ in 0..MAX_OTP_ATTEMPTS {
            assert_eq!(
                store.verify(PROJ, "alice@example.com", "000000", 1010),
                Err(AuthError::InvalidCredentials)
            );
        }
        assert!(matches!(
            store.verify(PROJ, "alice@example.com", "849201", 1011),
            Err(AuthError::RateLimited { .. })
        ));

        // Fresh issue succeeds once, then second consume fails.
        store
            .issue(PROJ, "alice@example.com", "991122", 1020, &mut inbox)
            .unwrap();
        assert_eq!(
            store.verify(PROJ, "alice@example.com", "991122", 1030),
            Ok(())
        );
        assert_eq!(
            store.verify(PROJ, "alice@example.com", "991122", 1031),
            Err(AuthError::InvalidCredentials)
        );
    }
}
