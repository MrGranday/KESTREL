#![forbid(unsafe_code)]
//! Opaque project API keys — SRS §19.2, FR-API-013/014.
//!
//! Pure classification: prefix parsing, the key→role matrix, and a
//! browser-context heuristic (defence in depth only, NOT a security
//! boundary). Shared by every Rust service that touches the request path
//! (gateway, data-api, auth); mirrors `services/control-plane` `src/keys.ts`
//! (the two must agree; the cross-compat check is a follow-up).
//!
//! Fail-closed: anything unexpected is an error. Returned values never
//! contain key material (kind/role only), so they are safe to log.

/// Allow-listed publishable-key prefix (SRS FR-API-013).
pub const PUBLISHABLE_PREFIX: &str = "sb_publishable_";
/// Allow-listed secret-key prefix (SRS FR-API-013).
pub const SECRET_PREFIX: &str = "sb_secret_";

const MAX_KEY_LENGTH: usize = 256;
const MAX_UA_LENGTH: usize = 1024;

/// Key privilege class. The value itself is never returned or logged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiKeyKind {
    Publishable,
    Secret,
}

/// Project role for a request (FR-API-014 matrix).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProjectRole {
    Anon,
    Authenticated,
    ServiceRole,
}

/// Key failure. Message is generic and key-free by construction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyError {
    /// Stable code (`control.bad_request` or `auth.invalid_credentials`).
    pub code: &'static str,
}

impl KeyError {
    const fn new(code: &'static str) -> Self {
        Self { code }
    }
}

impl std::fmt::Display for KeyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.code)
    }
}

impl std::error::Error for KeyError {}

/// Classify an untrusted key by its allow-listed prefix. Returns the kind
/// only — never echoes the key.
pub fn parse_api_key(value: &str) -> Result<ApiKeyKind, KeyError> {
    if value.is_empty() || value.len() > MAX_KEY_LENGTH {
        return Err(KeyError::new("control.bad_request"));
    }
    if value.starts_with(PUBLISHABLE_PREFIX) && value.len() > PUBLISHABLE_PREFIX.len() {
        Ok(ApiKeyKind::Publishable)
    } else if value.starts_with(SECRET_PREFIX) && value.len() > SECRET_PREFIX.len() {
        Ok(ApiKeyKind::Secret)
    } else {
        Err(KeyError::new("control.bad_request"))
    }
}

/// Resolve the Postgres role for a request (FR-API-014 matrix). A user
/// token always wins over the secret key's RLS bypass.
pub fn resolve_role(kind: ApiKeyKind, user_token_present: bool) -> ProjectRole {
    match (kind, user_token_present) {
        (ApiKeyKind::Secret, false) => ProjectRole::ServiceRole,
        (ApiKeyKind::Secret, true) => ProjectRole::Authenticated,
        (ApiKeyKind::Publishable, true) => ProjectRole::Authenticated,
        (ApiKeyKind::Publishable, false) => ProjectRole::Anon,
    }
}

const BROWSER_TOKENS: [&str; 7] = [
    "mozilla", "chrome", "safari", "firefox", "edg/", "opr/", "brave",
];

/// Heuristic browser detection for the secret-key guard. Non-string input
/// cannot occur here (`&str` only); empty/absurd values → false. NOT a
/// security boundary (documented); per-request allocation is acceptable
/// until hot-path benches say otherwise (SRS §9.4).
pub fn looks_like_browser(user_agent: &str) -> bool {
    if user_agent.is_empty() || user_agent.len() > MAX_UA_LENGTH {
        return false;
    }
    let lower = user_agent.to_ascii_lowercase();
    BROWSER_TOKENS.iter().any(|token| lower.contains(token))
}

/// Reject secret keys arriving over browser-looking contexts (HTTP 401
/// semantics at the route layer). Publishable keys pass through.
pub fn guard_secret_key(kind: ApiKeyKind, user_agent: &str) -> Result<(), KeyError> {
    if kind == ApiKeyKind::Secret && looks_like_browser(user_agent) {
        return Err(KeyError::new("auth.invalid_credentials"));
    }
    Ok(())
}

#[cfg(test)]
#[allow(non_snake_case)] // TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn fr_api_013__parses_prefixed_kinds() {
        assert_eq!(
            parse_api_key("sb_publishable_abc123"),
            Ok(ApiKeyKind::Publishable)
        );
        assert_eq!(parse_api_key("sb_secret_xyz789"), Ok(ApiKeyKind::Secret));
    }

    #[test]
    fn fr_api_013__invalid_key_matrix_rejected_fail_closed() {
        for bad in [
            "",
            "bearer xyz",
            "sb_public_x",
            "sb_publishable_",
            "sb_secret_",
            "SB_SECRET_upper",
        ] {
            assert!(parse_api_key(bad).is_err(), "{bad}");
        }
        let long = "k".repeat(MAX_KEY_LENGTH + 1);
        assert!(parse_api_key(&long).is_err());
    }

    #[test]
    fn fr_api_014__role_matrix_including_secret_with_user_token() {
        assert_eq!(
            resolve_role(ApiKeyKind::Publishable, false),
            ProjectRole::Anon
        );
        assert_eq!(
            resolve_role(ApiKeyKind::Publishable, true),
            ProjectRole::Authenticated
        );
        assert_eq!(
            resolve_role(ApiKeyKind::Secret, false),
            ProjectRole::ServiceRole
        );
        // The subtle rule: a user token wins over the secret key's bypass.
        assert_eq!(
            resolve_role(ApiKeyKind::Secret, true),
            ProjectRole::Authenticated
        );
    }

    #[test]
    fn fr_api_013__browser_heuristic_matrix() {
        assert!(looks_like_browser(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0"
        ));
        assert!(!looks_like_browser("curl/8.0.1"));
        assert!(!looks_like_browser(""));
        assert!(!looks_like_browser(&"x".repeat(MAX_UA_LENGTH + 1)));
    }

    #[test]
    fn fr_api_007__secret_from_browser_rejected_publishable_passes() {
        let chrome = "Mozilla/5.0 Chrome/120.0";
        assert_eq!(
            guard_secret_key(ApiKeyKind::Secret, chrome),
            Err(KeyError::new("auth.invalid_credentials"))
        );
        assert_eq!(guard_secret_key(ApiKeyKind::Secret, "curl/8.0.1"), Ok(()));
        assert_eq!(guard_secret_key(ApiKeyKind::Publishable, chrome), Ok(()));
    }

    #[test]
    fn sec_sec_01__key_errors_never_contain_key_material() {
        let secret = "sb_secret_supersecret123";
        let displayed = format!("{}", parse_api_key("bearer nothing").unwrap_err());
        assert!(!displayed.contains("supersecret"), "{displayed}");
        assert!(!displayed.contains(secret), "{displayed}");
        assert_eq!(displayed, "control.bad_request");
    }
}
