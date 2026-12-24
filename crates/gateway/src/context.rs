#![forbid(unsafe_code)]
//! Signed internal context & inbound header sanitization (`P1-E03-T01`,
//! `ARCHITECTURE.md` §6/§8, `SEC-TEN-01`, `SEC-CRYPTO-05`).
//!
//! When the gateway forwards an authenticated request to a Zone D data-plane
//! service (`data-api`, `auth`, `storage`, `realtime`), it:
//! 1. Strips any client-supplied `x-kestrel-internal-*` headers (`SEC-TEN-01`).
//! 2. Signs a domain-separated [`InternalContext`] payload using HMAC-SHA-256
//!    (RFC 2104 over `sha2::Sha256`, already pinned in `crates/gateway`).
//! 3. Verifies tags in constant time (`ct_eq`) and rejects expired contexts.

use kestrel_common::ids::is_valid_project_ref;
use sha2::{Digest, Sha256};

/// Header carrying the signed internal context token from Zone G -> Zone D.
pub const INTERNAL_CONTEXT_HEADER: &str = "x-kestrel-internal-context";
/// Prefix stripped from all untrusted inbound client headers.
pub const INTERNAL_HEADER_PREFIX: &str = "x-kestrel-internal-";
/// Domain separation label (`SEC-CRYPTO-05`).
const DOMAIN_LABEL: &str = "kestrel-internal-ctx-v1";
/// Maximum allowed context TTL in seconds (prevents long-lived replay).
pub const MAX_CONTEXT_TTL_SECS: u64 = 300;
/// Minimum signing key length in bytes (256-bit security).
pub const MIN_SIGNING_KEY_BYTES: usize = 32;

/// Role asserted in the signed internal context (`ARCHITECTURE.md` §7).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContextRole {
    Anon,
    Authenticated,
    ServiceRole,
}

impl ContextRole {
    pub fn as_str(&self) -> &'static str {
        match self {
            ContextRole::Anon => "anon",
            ContextRole::Authenticated => "authenticated",
            ContextRole::ServiceRole => "service_role",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "anon" => Some(ContextRole::Anon),
            "authenticated" => Some(ContextRole::Authenticated),
            "service_role" => Some(ContextRole::ServiceRole),
            _ => None,
        }
    }
}

/// Errors from signing or verifying an internal context (unit variants only).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContextError {
    WeakKey,
    BadProjectRef,
    BadField,
    MalformedToken,
    BadSignature,
    Expired,
}

/// Trusted per-request context forwarded from Gateway to Zone D services.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InternalContext {
    pub project_ref: String,
    pub role: ContextRole,
    pub request_id: String,
    pub issued_at_secs: u64,
    pub max_rows: u32,
    pub statement_timeout_ms: u32,
}

impl InternalContext {
    /// Validate context fields against strict charsets (no delimiters `\n`, `|`, `:`).
    pub fn validate(&self) -> Result<(), ContextError> {
        if !is_valid_project_ref(&self.project_ref) {
            return Err(ContextError::BadProjectRef);
        }
        if self.request_id.is_empty()
            || self.request_id.len() > 128
            || !self
                .request_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(ContextError::BadField);
        }
        if self.max_rows == 0 || self.statement_timeout_ms == 0 {
            return Err(ContextError::BadField);
        }
        Ok(())
    }

    fn canonical_payload(&self) -> String {
        format!(
            "{DOMAIN_LABEL}|{}|{}|{}|{}|{}|{}",
            self.project_ref,
            self.role.as_str(),
            self.request_id,
            self.issued_at_secs,
            self.max_rows,
            self.statement_timeout_ms
        )
    }

    /// Sign this context with `secret` (`>= 32` bytes), returning `<payload>.<hex_mac>`.
    pub fn sign(&self, secret: &[u8]) -> Result<String, ContextError> {
        if secret.len() < MIN_SIGNING_KEY_BYTES {
            return Err(ContextError::WeakKey);
        }
        self.validate()?;
        let payload = self.canonical_payload();
        let mac = hmac_sha256(secret, payload.as_bytes());
        Ok(format!("{payload}.{}", hex_encode(&mac)))
    }

    /// Verify a signed token against `secret`, `now_secs`, and `ttl_secs`.
    pub fn verify(
        token: &str,
        secret: &[u8],
        now_secs: u64,
        ttl_secs: u64,
    ) -> Result<Self, ContextError> {
        if secret.len() < MIN_SIGNING_KEY_BYTES {
            return Err(ContextError::WeakKey);
        }
        let (payload, sig_hex) = token.rsplit_once('.').ok_or(ContextError::MalformedToken)?;
        let provided_mac = hex_decode_32(sig_hex).ok_or(ContextError::MalformedToken)?;
        let expected_mac = hmac_sha256(secret, payload.as_bytes());
        if !ct_eq(&provided_mac, &expected_mac) {
            return Err(ContextError::BadSignature);
        }

        let parts: Vec<&str> = payload.split('|').collect();
        if parts.len() != 7 || parts[0] != DOMAIN_LABEL {
            return Err(ContextError::MalformedToken);
        }
        let project_ref = parts[1].to_string();
        let role = ContextRole::parse(parts[2]).ok_or(ContextError::MalformedToken)?;
        let request_id = parts[3].to_string();
        let issued_at_secs = parts[4]
            .parse::<u64>()
            .map_err(|_| ContextError::MalformedToken)?;
        let max_rows = parts[5]
            .parse::<u32>()
            .map_err(|_| ContextError::MalformedToken)?;
        let statement_timeout_ms = parts[6]
            .parse::<u32>()
            .map_err(|_| ContextError::MalformedToken)?;

        let ctx = InternalContext {
            project_ref,
            role,
            request_id,
            issued_at_secs,
            max_rows,
            statement_timeout_ms,
        };
        ctx.validate()?;

        let clamped_ttl = ttl_secs.min(MAX_CONTEXT_TTL_SECS);
        let expires_at = ctx.issued_at_secs.saturating_add(clamped_ttl);
        if now_secs > expires_at || now_secs.saturating_add(30) < ctx.issued_at_secs {
            return Err(ContextError::Expired);
        }
        Ok(ctx)
    }
}

/// Filter out any client-supplied `x-kestrel-internal-*` headers (`SEC-TEN-01`).
pub fn sanitize_outbound_headers<'a>(inbound: &'a [(&'a str, &'a str)]) -> Vec<(&'a str, &'a str)> {
    inbound
        .iter()
        .copied()
        .filter(|(name, _)| {
            !name
                .to_ascii_lowercase()
                .starts_with(INTERNAL_HEADER_PREFIX)
        })
        .collect()
}

/// Standard RFC 2104 HMAC-SHA-256 over `sha2::Sha256`.
pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    const BLOCK_SIZE: usize = 64;
    let mut k_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let hashed = Sha256::digest(key);
        k_block[..32].copy_from_slice(&hashed);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        ipad[i] ^= k_block[i];
        opad[i] ^= k_block[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(data);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    outer.finalize().into()
}

fn ct_eq(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut diff = 0u8;
    for i in 0..32 {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_decode_32(hex: &str) -> Option<[u8; 32]> {
    if hex.len() != 64 {
        return None;
    }
    let bytes = hex.as_bytes();
    let mut out = [0u8; 32];
    for i in 0..32 {
        let hi = from_hex_nibble(bytes[i * 2])?;
        let lo = from_hex_nibble(bytes[i * 2 + 1])?;
        out[i] = (hi << 4) | lo;
    }
    Some(out)
}

fn from_hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: requirement IDs in test names
mod tests {
    use super::*;

    const TEST_KEY: &[u8; 32] = b"0123456789abcdef0123456789abcdef";
    const OTHER_KEY: &[u8; 32] = b"fedcba9876543210fedcba9876543210";
    const PROJ: &str = "abcdefghijklmnopqrst";

    #[test]
    fn sec_crypto_05__hmac_sha256_matches_rfc4231_test_vector_1() {
        // RFC 4231 Test Case 1: key = 20x 0x0b, data = "Hi There"
        let key = [0x0bu8; 20];
        let mac = hmac_sha256(&key, b"Hi There");
        assert_eq!(
            hex_encode(&mac),
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
        );
    }

    #[test]
    fn sec_ten_01__sign_and_verify_roundtrip_and_tamper_rejection() {
        let ctx = InternalContext {
            project_ref: PROJ.to_string(),
            role: ContextRole::Authenticated,
            request_id: "req_123".to_string(),
            issued_at_secs: 1_700_000_000,
            max_rows: 1000,
            statement_timeout_ms: 10_000,
        };
        let token = ctx.sign(TEST_KEY).unwrap();
        let verified = InternalContext::verify(&token, TEST_KEY, 1_700_000_010, 60).unwrap();
        assert_eq!(verified, ctx);

        assert_eq!(
            InternalContext::verify(&token, OTHER_KEY, 1_700_000_010, 60),
            Err(ContextError::BadSignature)
        );
        let tampered = token.replace("authenticated", "service_role");
        assert_eq!(
            InternalContext::verify(&tampered, TEST_KEY, 1_700_000_010, 60),
            Err(ContextError::BadSignature)
        );
        assert_eq!(
            InternalContext::verify(&token, TEST_KEY, 1_700_000_100, 60),
            Err(ContextError::Expired)
        );
    }

    #[test]
    fn sec_ten_01__sanitize_outbound_headers_strips_spoofed_internal_headers() {
        let inbound = [
            ("Host", "proj.api.kestrel.dev"),
            ("X-Kestrel-Internal-Context", "forged"),
            ("x-kestrel-internal-role", "service_role"),
            ("x-request-id", "req_1"),
        ];
        let clean = sanitize_outbound_headers(&inbound);
        assert_eq!(
            clean,
            vec![("Host", "proj.api.kestrel.dev"), ("x-request-id", "req_1")]
        );
    }
}
