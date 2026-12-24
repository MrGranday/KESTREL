//! Auth abuse protection: per-IP/per-account lockout/backoff, CAPTCHA hook,
//! and structured audit log (`P1-E04-T03`, `FR-AU-006`, `SEC-AUTHN-06`).

use std::collections::HashMap;

use crate::AuthError;

pub const MAX_FAILURES_BEFORE_LOCK: u32 = 5;
pub const BASE_LOCKOUT_SECS: u64 = 30;
pub const MAX_LOCKOUT_SECS: u64 = 3600;
pub const CAPTCHA_THRESHOLD: u32 = 3;

pub trait CaptchaVerifier {
    fn verify_token(&self, token: Option<&str>) -> bool;
}

/// Fail-closed default CAPTCHA verifier requiring a non-empty challenge token.
#[derive(Debug, Default)]
pub struct NonEmptyCaptchaVerifier;

impl CaptchaVerifier for NonEmptyCaptchaVerifier {
    fn verify_token(&self, token: Option<&str>) -> bool {
        token.is_some_and(|t| !t.trim().is_empty())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthAuditEvent {
    pub project_ref: String,
    pub actor_hash: String,
    pub action: &'static str,
    pub outcome: &'static str,
    pub timestamp_secs: u64,
}

#[derive(Debug, Clone, Default)]
struct FailureState {
    consecutive_failures: u32,
    locked_until_secs: u64,
}

#[derive(Debug, Default)]
pub struct AuthGuard {
    by_key: HashMap<String, FailureState>,
    pub audit_log: Vec<AuthAuditEvent>,
}

impl AuthGuard {
    /// Check if `subject_key` (e.g. `ip:<addr>` or `acct:<project>:<email_hash>`)
    /// is locked out or requires CAPTCHA before attempting credential verification.
    pub fn pre_check(
        &self,
        subject_key: &str,
        captcha_token: Option<&str>,
        captcha: &dyn CaptchaVerifier,
        now_secs: u64,
    ) -> Result<(), AuthError> {
        if let Some(state) = self.by_key.get(subject_key) {
            if now_secs < state.locked_until_secs {
                return Err(AuthError::RateLimited {
                    retry_after_secs: state.locked_until_secs - now_secs,
                });
            }
            if state.consecutive_failures >= CAPTCHA_THRESHOLD
                && !captcha.verify_token(captcha_token)
            {
                return Err(AuthError::CaptchaRequired);
            }
        }
        Ok(())
    }

    /// Record a failed auth attempt with exponential backoff lockout.
    pub fn record_failure(
        &mut self,
        project_ref: &str,
        subject_key: &str,
        actor_hash: &str,
        now_secs: u64,
    ) {
        let state = self.by_key.entry(subject_key.to_string()).or_default();
        state.consecutive_failures = state.consecutive_failures.saturating_add(1);
        if state.consecutive_failures >= MAX_FAILURES_BEFORE_LOCK {
            let shift = (state.consecutive_failures - MAX_FAILURES_BEFORE_LOCK).min(10);
            let duration = BASE_LOCKOUT_SECS
                .saturating_mul(1u64 << shift)
                .min(MAX_LOCKOUT_SECS);
            state.locked_until_secs = now_secs.saturating_add(duration);
        }
        self.audit_log.push(AuthAuditEvent {
            project_ref: project_ref.to_string(),
            actor_hash: actor_hash.to_string(),
            action: "auth.login",
            outcome: "denied",
            timestamp_secs: now_secs,
        });
    }

    /// Clear failure state on successful login and emit an audit record.
    pub fn record_success(
        &mut self,
        project_ref: &str,
        subject_key: &str,
        actor_hash: &str,
        now_secs: u64,
    ) {
        self.by_key.remove(subject_key);
        self.audit_log.push(AuthAuditEvent {
            project_ref: project_ref.to_string(),
            actor_hash: actor_hash.to_string(),
            action: "auth.login",
            outcome: "allowed",
            timestamp_secs: now_secs,
        });
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn fr_au_006__captcha_and_exponential_lockout_enforce_and_audit() {
        let mut guard = AuthGuard::default();
        let captcha = NonEmptyCaptchaVerifier;
        let key = "acct:proj:hash_alice";

        for i in 0..CAPTCHA_THRESHOLD {
            assert_eq!(
                guard.pre_check(key, None, &captcha, 1000 + i as u64),
                Ok(())
            );
            guard.record_failure("aaaaaaaaaaaaaaaaaaaa", key, "hash_alice", 1000 + i as u64);
        }

        // At threshold, missing CAPTCHA fails closed.
        assert_eq!(
            guard.pre_check(key, None, &captcha, 1010),
            Err(AuthError::CaptchaRequired)
        );
        assert_eq!(
            guard.pre_check(key, Some("ok-captcha"), &captcha, 1010),
            Ok(())
        );

        // Additional failures trigger lockout.
        guard.record_failure("aaaaaaaaaaaaaaaaaaaa", key, "hash_alice", 1011);
        guard.record_failure("aaaaaaaaaaaaaaaaaaaa", key, "hash_alice", 1012);
        assert_eq!(
            guard.pre_check(key, Some("ok-captcha"), &captcha, 1015),
            Err(AuthError::RateLimited {
                retry_after_secs: 27
            })
        );
        assert_eq!(guard.audit_log.len(), 5);
    }
}
