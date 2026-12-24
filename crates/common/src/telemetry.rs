#![forbid(unsafe_code)]
//! Telemetry helpers — NFR-OBS-001, SEC-LOG-01.
//! Every response carries `x-request-id`; logs never include secrets/PII.
//! This module only formats IDs/headers; the tracing subscriber lives in binaries.

/// Generate a request ID (`req_` + 26 lowercase alnum). Uniqueness from
/// `UuidV7`; callers must propagate it via `x-request-id` + `traceparent`.
pub fn new_request_id() -> String {
    let id = crate::ids::UuidV7::generate().to_hyphenated();
    let compact: String = id.chars().filter(|&c| c != '-').collect();
    format!("req_{}", &compact[..26.min(compact.len())])
}

/// Header name mandated by SRS §11.4 / NFR-OBS-001.
pub const REQUEST_ID_HEADER: &str = "x-request-id";

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn nfr_obs_001__request_id_has_stable_prefix() {
        let r = new_request_id();
        assert!(r.starts_with("req_"), "{r}");
        assert_eq!(REQUEST_ID_HEADER, "x-request-id");
    }
}
