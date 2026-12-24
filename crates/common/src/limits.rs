#![forbid(unsafe_code)]
//! Resource limits — SEC-CODE-07, SRS §12.2.
//! Every I/O path gets bounded sizes, timeouts, pagination caps. Pure types,
//! no I/O here; enforcement lives at the boundary (gateway, data-api).

/// Validated limit set for one request path. All values bounded and non-zero.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequestLimits {
    /// Max body bytes (SEC-CODE-07). Must be > 0 and <= 25 MiB at bootstrap.
    pub max_body_bytes: usize,
    /// Max response rows / page size (SRS §11.4 pagination caps).
    pub max_rows: usize,
    /// Max embed depth for relation expansion (FR-API-009).
    pub max_embed_depth: u8,
    /// Timeout in milliseconds for the whole request.
    pub timeout_ms: u64,
}

impl Default for RequestLimits {
    fn default() -> Self {
        Self {
            max_body_bytes: 1_048_576, // 1 MiB
            max_rows: 1000,            // SRS §11.6 default
            max_embed_depth: 3,        // SRS §11.6 default
            timeout_ms: 8000,          // SRS §10.4 statement_timeout
        }
    }
}

impl RequestLimits {
    /// Allow-list validation: reject unbounded / absurd values (fail closed).
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.max_body_bytes == 0 || self.max_body_bytes > 25 * 1024 * 1024 {
            return Err("max_body_bytes out of range (1..=25MiB)");
        }
        if self.max_rows == 0 || self.max_rows > 10_000 {
            return Err("max_rows out of range (1..=10000)");
        }
        if self.max_embed_depth == 0 || self.max_embed_depth > 5 {
            return Err("max_embed_depth out of range (1..=5)");
        }
        if self.timeout_ms == 0 || self.timeout_ms > 60_000 {
            return Err("timeout_ms out of range (1..=60000)");
        }
        Ok(())
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn sec_code_07__default_limits_are_bounded_and_valid() {
        let l = RequestLimits::default();
        l.validate().expect("defaults must validate");
        assert!(l.max_body_bytes <= 25 * 1024 * 1024);
    }

    #[test]
    fn sec_code_07__unbounded_limits_rejected_fail_closed() {
        let bad = RequestLimits {
            max_body_bytes: 0,
            ..RequestLimits::default()
        };
        assert!(bad.validate().is_err());
        let bad = RequestLimits {
            max_rows: 1_000_000,
            ..RequestLimits::default()
        };
        assert!(bad.validate().is_err());
        let bad = RequestLimits {
            max_embed_depth: 99,
            ..RequestLimits::default()
        };
        assert!(bad.validate().is_err());
    }
}
