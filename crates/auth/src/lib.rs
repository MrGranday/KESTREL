#![forbid(unsafe_code)]
//! Application end-user authentication core (`P1-E04-T01..T03`; `FR-AU-*`,
//! `SEC-AUTHN-*`, `SEC-SESS-*`).
//!
//! Architecture & security invariants:
//! - Pure core + explicit traits for password hashing, email delivery, and
//!   CAPTCHA verification so every state transition is deterministic and
//!   unit-tested without network or DB flakiness.
//! - Uniform auth failures (`AuthError::InvalidCredentials`) prevent user
//!   enumeration (`SEC-AUTHN-03`).
//! - Refresh token reuse revokes the entire token family (`SEC-SESS-02`).
//! - JWT verification enforces an explicit asymmetric algorithm allow-list
//!   (`EdDSA` / `ES256`), `kid` pinning, `iss`/`aud`/`exp`/`nbf`, and bounded
//!   clock skew (`SEC-SESS-01`).

pub mod jwt;
pub mod oauth;
pub mod otp;
pub mod password;
pub mod protection;
pub mod session;

use sha2::{Digest, Sha256};

/// Errors emitted by the auth service. User-facing credential/lookup errors
/// collapse to [`AuthError::InvalidCredentials`] (`SEC-AUTHN-03`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthError {
    /// Uniform response for wrong password, unknown email, expired/revoked
    /// OTP, or unknown refresh token.
    InvalidCredentials,
    /// Password fails minimum length or breached-corpus policy.
    WeakPassword,
    /// Password was found in the breached-password corpus (`SEC-AUTHN-02`).
    BreachedPassword,
    /// Refresh token reuse detected; entire session family was revoked.
    TokenReuseDetected,
    /// OAuth/OIDC redirect URI, state, nonce, or PKCE check failed.
    OAuthRejected,
    /// JWT header, signature, kid, algorithm, or claims validation failed.
    InvalidToken,
    /// Rate limit or account lockout active.
    RateLimited { retry_after_secs: u64 },
    /// CAPTCHA challenge required by risk policy.
    CaptchaRequired,
    /// Invalid project ref, email format, or capacity bound exceeded.
    InvalidInput,
}

impl AuthError {
    /// Stable `domain.reason` error code (`packages/schemas/errors.json`).
    pub fn code(&self) -> &'static str {
        match self {
            AuthError::InvalidCredentials | AuthError::TokenReuseDetected => {
                "auth.invalid_credentials"
            }
            AuthError::WeakPassword | AuthError::BreachedPassword => "auth.weak_password",
            AuthError::OAuthRejected => "auth.oauth_rejected",
            AuthError::InvalidToken => "auth.invalid_token",
            AuthError::RateLimited { .. } => "gateway.rate_limited",
            AuthError::CaptchaRequired => "auth.captcha_required",
            AuthError::InvalidInput => "auth.bad_request",
        }
    }

    /// Safe static message (never reveals whether an account exists).
    pub fn safe_message(&self) -> &'static str {
        match self {
            AuthError::InvalidCredentials | AuthError::TokenReuseDetected => "Invalid credentials.",
            AuthError::WeakPassword => {
                "Password does not meet length requirements (12..=512 characters)."
            }
            AuthError::BreachedPassword => {
                "This password appears in a known data breach; choose a different passphrase."
            }
            AuthError::OAuthRejected => "OAuth authorization failed validation.",
            AuthError::InvalidToken => "Access token is invalid or expired.",
            AuthError::RateLimited { .. } => "Too many authentication attempts; retry later.",
            AuthError::CaptchaRequired => "Additional verification is required.",
            AuthError::InvalidInput => "Invalid authentication request.",
        }
    }
}

/// SHA-256 lowercase hex digest used for token hashing and k-anonymity checks.
pub fn sha256_hex(input: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let digest = Sha256::digest(input);
    let mut out = String::with_capacity(64);
    for &b in digest.as_slice() {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// Constant-time byte slice equality (returns false immediately only on length mismatch).
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Strict, bounded email validation (canonicalised lowercase by caller).
pub fn normalize_email(raw: &str) -> Result<String, AuthError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 254
        || trimmed.bytes().any(|b| !(0x21..=0x7e).contains(&b))
    {
        return Err(AuthError::InvalidInput);
    }
    let (local, domain) = trimmed.split_once('@').ok_or(AuthError::InvalidInput)?;
    if local.is_empty()
        || local.len() > 64
        || domain.is_empty()
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
    {
        return Err(AuthError::InvalidInput);
    }
    Ok(trimmed.to_ascii_lowercase())
}
