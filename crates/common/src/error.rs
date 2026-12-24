#![forbid(unsafe_code)]
//! Structured errors — SRS §11.4, docs/standards/CODING_STANDARDS.md §6.
//! Wire shape: `{ "error": { code, message, request_id, retryable } }`
//! `code` is `domain.reason` and must exist in `packages/schemas/errors.json`.

use std::fmt;

/// Stable machine-readable error code (`domain.reason`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ErrorCode(&'static str);

impl ErrorCode {
    /// Caller must ensure `code` is registered in `packages/schemas/errors.json`.
    pub const fn new(code: &'static str) -> Self {
        Self(code)
    }

    pub fn as_str(&self) -> &'static str {
        self.0
    }
}

/// Service-level error with safe message + internal context (never exposed).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KestrelError {
    /// Stable code, e.g. `auth.invalid_credentials`.
    pub code: &'static str,
    /// Plain-language message safe for clients (no internals, SEC-CODE-08).
    pub message: &'static str,
    /// Whether the caller may retry with the same idempotency key.
    pub retryable: bool,
    /// Correlation ID for logs/traces (`x-request-id`, NFR-OBS-001).
    pub request_id: String,
}

impl KestrelError {
    /// Create an error. `message` must be client-safe (no SQL, hosts, secrets).
    pub fn new(
        code: &'static str,
        message: &'static str,
        request_id: &str,
        retryable: bool,
    ) -> Self {
        Self {
            code,
            message,
            retryable,
            request_id: request_id.to_string(),
        }
    }

    /// Minimal JSON body per SRS §11.4 (hand-rolled to keep zero deps).
    pub fn to_json_body(&self) -> String {
        format!(
            "{{\"error\":{{\"code\":\"{}\",\"message\":\"{}\",\"request_id\":\"{}\",\"retryable\":{}}}}}",
            escape_json(self.code),
            escape_json(self.message),
            escape_json(&self.request_id),
            self.retryable
        )
    }
}

impl fmt::Display for KestrelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{}: {} (request_id={})",
            self.code, self.message, self.request_id
        )
    }
}

impl std::error::Error for KestrelError {}

fn escape_json(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn fr_api_structured_error_shape__includes_code_message_request_id() {
        let e = KestrelError::new(
            "policy.denied",
            "You don't have permission.",
            "req_01J9",
            false,
        );
        let body = e.to_json_body();
        assert!(body.contains("\"code\":\"policy.denied\""), "{body}");
        assert!(body.contains("\"request_id\":\"req_01J9\""), "{body}");
        assert!(body.contains("\"retryable\":false"), "{body}");
    }

    #[test]
    fn sec_code_08__error_escaping_never_breaks_json() {
        let e = KestrelError::new("internal.error", "bad \"quote\"\nnewline", "r1", false);
        let body = e.to_json_body();
        assert!(body.contains("\\\"quote\\\""), "{body}");
        assert!(body.contains("\\n"), "{body}");
    }
}
