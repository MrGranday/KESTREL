#![forbid(unsafe_code)]
//! Gateway API-key verification core — SRS FR-API-001/004/007/013/014.
//!
//! This module keeps verification independent of transport wiring: it resolves
//! the project from the `Host` header, hashes the full presented key with
//! SHA-256, looks the digest up in a bounded cache, and checks key kind,
//! project binding, lifecycle state, and the browser-secret guard.
//!
//! Secrets never appear in error values. Missing, unknown, mismatched,
//! revoked, or expired keys fail closed with one uniform
//! `auth.invalid_credentials` outcome. A present but malformed key keeps the
//! gateway's `gateway.invalid_key` contract from the request stub.

use std::collections::HashMap;

use kestrel_common::ids::is_valid_project_ref;
use kestrel_common::keys::{
    guard_secret_key, parse_api_key, resolve_role, ApiKeyKind, ProjectRole,
};
use sha2::{Digest, Sha256};

/// Maximum accepted presented API-key length, matching `kestrel-common`.
pub const MAX_API_KEY_LENGTH: usize = 256;
/// Largest cache the gateway may configure.
pub const MAX_KEY_CACHE_ENTRIES: usize = 100_000;
const MAX_HOST_LENGTH: usize = 255;
const MAX_API_DOMAIN_LENGTH: usize = 253;
const SHA256_HEX_LENGTH: usize = 64;
const HEX: &[u8; 16] = b"0123456789abcdef";

/// Uniform auth failures for key verification.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyAuthError {
    /// Presented key has an invalid shape, prefix, or length.
    MalformedKey,
    /// Unknown, wrong-tenant, browser-guarded, wrong-kind, or unusable key.
    InvalidCredentials,
}

impl KeyAuthError {
    /// Wire error code exposed to clients.
    pub const fn code(self) -> &'static str {
        match self {
            Self::MalformedKey => "gateway.invalid_key",
            Self::InvalidCredentials => "auth.invalid_credentials",
        }
    }

    /// HTTP status paired with [`Self::code`].
    pub const fn http_status(self) -> u16 {
        match self {
            Self::MalformedKey => 400,
            Self::InvalidCredentials => 401,
        }
    }
}

/// Configuration/insert failures for [`KeyCache`]. These are server-side
/// invariant violations, never client outcomes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CacheError {
    InvalidCapacity,
    Capacity,
    InvalidHash,
    InvalidProjectRef,
}

/// Cached lifecycle state of a key. Mirrors control-plane `key-lifecycle.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyState {
    Active,
    Retiring { grace_until_ms: u64 },
    Revoked,
}

impl KeyState {
    fn usable_at(self, now_ms: u64) -> bool {
        match self {
            Self::Active => true,
            Self::Retiring { grace_until_ms } => now_ms <= grace_until_ms,
            Self::Revoked => false,
        }
    }
}

#[derive(Clone)]
struct CachedKey {
    project_ref: String,
    kind: ApiKeyKind,
    state: KeyState,
}

/// Safe verification result. Contains no key material or digest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedKey {
    project_ref: String,
    kind: ApiKeyKind,
}

impl VerifiedKey {
    /// Project bound to both the key and the request host.
    pub fn project_ref(&self) -> &str {
        &self.project_ref
    }

    /// Publishable or secret key classification.
    pub fn kind(&self) -> ApiKeyKind {
        self.kind
    }

    /// Resolve the Postgres role (FR-API-014). Callers must pass `true` only
    /// after independently verifying a user JWT; the key alone never proves a
    /// user identity.
    pub fn role(&self, verified_user_token_present: bool) -> ProjectRole {
        resolve_role(self.kind, verified_user_token_present)
    }
}

/// Hash a presented key for lookup, matching control-plane `hashApiKey`.
///
/// The digest is the lowercase hex SHA-256 of the full token bytes. Inputs
/// outside 1..=256 bytes fail closed; callers must not log the input.
pub fn hash_api_key(value: &str) -> Result<String, KeyAuthError> {
    if value.is_empty() || value.len() > MAX_API_KEY_LENGTH {
        return Err(KeyAuthError::MalformedKey);
    }
    let digest = Sha256::digest(value.as_bytes());
    let mut out = String::with_capacity(SHA256_HEX_LENGTH);
    for byte in digest {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    Ok(out)
}

/// Resolve the project ref from `{project_ref}.{api_domain}`.
///
/// DNS names are case-insensitive, so the authority is lowercased before
/// validation. An optional valid TCP port is accepted and ignored. User-info,
/// trailing dots, multi-label prefixes, IPv6 literals, and any host not
/// exactly one valid project label under the configured domain are rejected.
pub fn project_ref_from_host(host: &str, api_domain: &str) -> Option<String> {
    let host = normalized_authority(host)?;
    let domain = normalized_domain(api_domain)?;
    let suffix = format!(".{domain}");
    let label = host.strip_suffix(&suffix)?;
    if label.contains('.') || !is_valid_project_ref(label) {
        return None;
    }
    Some(label.to_owned())
}

fn normalized_authority(host: &str) -> Option<String> {
    if host.is_empty() || host.len() > MAX_HOST_LENGTH {
        return None;
    }
    let authority = match host.rsplit_once(':') {
        Some((name, port)) => {
            if name.contains(':')
                || port.is_empty()
                || port.len() > 5
                || !port.bytes().all(|b| b.is_ascii_digit())
            {
                return None;
            }
            let port_number: u16 = port.parse().ok()?;
            if port_number == 0 {
                return None;
            }
            name
        }
        None => host,
    };
    if authority.is_empty()
        || authority.len() > MAX_API_DOMAIN_LENGTH
        || authority.ends_with('.')
        || !authority
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
    {
        return None;
    }
    let lower = authority.to_ascii_lowercase();
    if lower
        .split('.')
        .any(|label| label.is_empty() || label.starts_with('-') || label.ends_with('-'))
    {
        return None;
    }
    Some(lower)
}

fn normalized_domain(domain: &str) -> Option<String> {
    if domain.is_empty() || domain.len() > MAX_API_DOMAIN_LENGTH || domain.ends_with('.') {
        return None;
    }
    if !domain
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
    {
        return None;
    }
    let lower = domain.to_ascii_lowercase();
    if lower
        .split('.')
        .any(|label| label.is_empty() || label.starts_with('-') || label.ends_with('-'))
    {
        return None;
    }
    Some(lower)
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == SHA256_HEX_LENGTH
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Bounded digest-to-metadata cache used by the gateway verify path.
pub struct KeyCache {
    max_entries: usize,
    entries: HashMap<String, CachedKey>,
}

impl KeyCache {
    /// Create an empty cache. Capacity must be within `1..=MAX_KEY_CACHE_ENTRIES`.
    pub fn new(max_entries: usize) -> Result<Self, CacheError> {
        if max_entries == 0 || max_entries > MAX_KEY_CACHE_ENTRIES {
            return Err(CacheError::InvalidCapacity);
        }
        Ok(Self {
            max_entries,
            entries: HashMap::new(),
        })
    }

    /// Configured entry limit.
    pub fn capacity(&self) -> usize {
        self.max_entries
    }

    /// Current number of cached key digests.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// True when no key metadata is cached.
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Insert or refresh metadata for a digest.
    ///
    /// Refreshing an existing digest never consumes extra capacity, so
    /// lifecycle updates remain possible when the cache is full.
    pub fn insert(
        &mut self,
        key_hash: &str,
        project_ref: &str,
        kind: ApiKeyKind,
        state: KeyState,
    ) -> Result<(), CacheError> {
        if !is_sha256_hex(key_hash) {
            return Err(CacheError::InvalidHash);
        }
        if !is_valid_project_ref(project_ref) {
            return Err(CacheError::InvalidProjectRef);
        }
        if !self.entries.contains_key(key_hash) && self.entries.len() >= self.max_entries {
            return Err(CacheError::Capacity);
        }
        self.entries.insert(
            key_hash.to_owned(),
            CachedKey {
                project_ref: project_ref.to_owned(),
                kind,
                state,
            },
        );
        Ok(())
    }

    /// Verify a presented API key against host-derived project and cache state.
    ///
    /// `api_key` is the raw `apikey` header value. Missing, malformed, unknown,
    /// browser-guarded secret, wrong-project, wrong-kind, expired-grace, and
    /// revoked cases all fail without returning metadata.
    #[allow(clippy::too_many_arguments)]
    pub fn verify(
        &self,
        api_key: Option<&str>,
        host: &str,
        api_domain: &str,
        user_agent: &str,
        now_ms: u64,
    ) -> Result<VerifiedKey, KeyAuthError> {
        let value = api_key.ok_or(KeyAuthError::InvalidCredentials)?;
        let kind = parse_api_key(value).map_err(|_| KeyAuthError::MalformedKey)?;
        let host_project =
            project_ref_from_host(host, api_domain).ok_or(KeyAuthError::InvalidCredentials)?;
        if guard_secret_key(kind, user_agent).is_err() {
            return Err(KeyAuthError::InvalidCredentials);
        }
        let digest = hash_api_key(value)?;
        let entry = self
            .entries
            .get(&digest)
            .ok_or(KeyAuthError::InvalidCredentials)?;
        if entry.kind != kind || entry.project_ref != host_project || !entry.state.usable_at(now_ms)
        {
            return Err(KeyAuthError::InvalidCredentials);
        }
        Ok(VerifiedKey {
            project_ref: entry.project_ref.clone(),
            kind: entry.kind,
        })
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs
mod tests {
    use super::*;

    const PROJECT_REF: &str = "abcdefghij1234567890";
    const OTHER_REF: &str = "zyxwvutsrq0987654321";
    const API_DOMAIN: &str = "api.example.com";
    const PUBLISHABLE: &str = "sb_publishable_0123456789abcdefghijklmnopqrstuv";
    const SECRET: &str = "sb_secret_ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvu";
    const CURL_UA: &str = "curl/8.0.1";
    const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0";

    fn fixture_cases(kind: &str) -> Vec<Vec<String>> {
        include_str!("../../../packages/schemas/api-keys.txt")
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .map(|line| line.split('\t').map(str::to_owned).collect::<Vec<_>>())
            .filter(|fields| fields.first().map(String::as_str) == Some(kind))
            .collect()
    }

    fn expand_fixture(value: &str) -> String {
        match value {
            "<EMPTY>" => String::new(),
            "<OVERLONG>" => "x".repeat(300),
            other => other.to_owned(),
        }
    }

    fn host_for(project_ref: &str) -> String {
        format!("{project_ref}.{API_DOMAIN}")
    }

    fn cache_with(entries: &[(&str, &str, ApiKeyKind, KeyState)]) -> KeyCache {
        let mut cache = KeyCache::new(16).expect("test cache capacity");
        for (token, project_ref, kind, state) in entries {
            let digest = hash_api_key(token).expect("test token");
            cache
                .insert(&digest, project_ref, *kind, *state)
                .expect("valid cache entry");
        }
        cache
    }

    fn material_cache() -> KeyCache {
        cache_with(&[
            (
                PUBLISHABLE,
                PROJECT_REF,
                ApiKeyKind::Publishable,
                KeyState::Active,
            ),
            (SECRET, PROJECT_REF, ApiKeyKind::Secret, KeyState::Active),
        ])
    }

    #[test]
    fn fr_api_013__shared_contract_fixture_key_hash() {
        let mut checked = 0;
        for fields in fixture_cases("hash") {
            assert_eq!(fields.len(), 3, "{}", fields.join("\t"));
            let input = expand_fixture(&fields[1]);
            let got = hash_api_key(&input).unwrap_or_else(|_| "ERROR".to_owned());
            assert_eq!(got, fields[2], "input={input:?}");
            checked += 1;
        }
        assert!(checked >= 4, "fixture missing hash cases");
    }

    #[test]
    fn fr_api_013__hash_rejects_empty_and_overlong_matches_ts_bounds() {
        assert_eq!(hash_api_key(""), Err(KeyAuthError::MalformedKey));
        let max = "a".repeat(MAX_API_KEY_LENGTH);
        assert_eq!(hash_api_key(&max).expect("256 bytes accepted").len(), 64);
        let overlong = "a".repeat(MAX_API_KEY_LENGTH + 1);
        assert_eq!(hash_api_key(&overlong), Err(KeyAuthError::MalformedKey));
    }

    #[test]
    fn fr_api_001__project_ref_from_host_matrix() {
        let host = host_for(PROJECT_REF);
        assert_eq!(
            project_ref_from_host(&host, API_DOMAIN).as_deref(),
            Some(PROJECT_REF)
        );
        assert_eq!(
            project_ref_from_host(&host.to_ascii_uppercase(), API_DOMAIN).as_deref(),
            Some(PROJECT_REF)
        );
        assert_eq!(
            project_ref_from_host(
                &format!("{}:443", host.to_ascii_uppercase()),
                "API.EXAMPLE.COM"
            )
            .as_deref(),
            Some(PROJECT_REF)
        );
        assert_eq!(
            project_ref_from_host(
                &format!("{}.{}", PROJECT_REF.to_ascii_uppercase(), API_DOMAIN),
                API_DOMAIN
            )
            .as_deref(),
            Some(PROJECT_REF)
        );

        for rejected in [
            String::new(),
            API_DOMAIN.to_owned(),
            format!(".{API_DOMAIN}"),
            format!("a.b.{API_DOMAIN}"),
            format!("{host}."),
            format!("{host}.evil"),
            format!("{PROJECT_REF}.evil.{API_DOMAIN}"),
            format!("{host}:0"),
            format!("{host}:65536"),
            format!("{host}:abc"),
            format!("{host}:"),
            format!("{host}:80:90"),
            format!("user@{host}"),
            format!("bad_{PROJECT_REF}.{API_DOMAIN}"),
            format!("short.{API_DOMAIN}"),
            "[::1]:443".to_owned(),
        ] {
            assert_eq!(
                project_ref_from_host(&rejected, API_DOMAIN),
                None,
                "host={rejected:?}"
            );
        }
        assert_eq!(project_ref_from_host(&host, ""), None);
        assert_eq!(project_ref_from_host(&host, "example.com."), None);
        assert_eq!(project_ref_from_host(&host, "-example.com"), None);
    }

    #[test]
    fn fr_api_013__verify_returns_safe_metadata_and_role() {
        let cache = material_cache();
        let host = host_for(PROJECT_REF);

        let publishable = cache
            .verify(Some(PUBLISHABLE), &host, API_DOMAIN, CURL_UA, 0)
            .expect("publishable key is active");
        assert_eq!(publishable.project_ref(), PROJECT_REF);
        assert_eq!(publishable.kind(), ApiKeyKind::Publishable);
        assert_eq!(publishable.role(false), ProjectRole::Anon);
        assert_eq!(publishable.role(true), ProjectRole::Authenticated);

        let secret = cache
            .verify(Some(SECRET), &host, API_DOMAIN, CURL_UA, 0)
            .expect("secret key is active");
        assert_eq!(secret.project_ref(), PROJECT_REF);
        assert_eq!(secret.kind(), ApiKeyKind::Secret);
        assert_eq!(secret.role(false), ProjectRole::ServiceRole);
        assert_eq!(secret.role(true), ProjectRole::Authenticated);

        let verbose_debug = format!("{publishable:?}");
        assert!(!verbose_debug.contains(PUBLISHABLE));
        assert!(!verbose_debug.contains(SECRET));
    }

    #[test]
    fn fr_api_013__verify_rejects_missing_malformed_unknown_and_browser_secret() {
        let cache = material_cache();
        let host = host_for(PROJECT_REF);

        let missing = cache.verify(None, &host, API_DOMAIN, CURL_UA, 0);
        assert_eq!(missing, Err(KeyAuthError::InvalidCredentials));
        assert_eq!(
            missing.expect_err("missing").code(),
            "auth.invalid_credentials"
        );

        let overlong = format!("sb_publishable_{}", "x".repeat(300));
        for malformed in ["", "sb_public_x", "bearer abc", overlong.as_str()] {
            assert_eq!(
                cache.verify(Some(malformed), &host, API_DOMAIN, CURL_UA, 0),
                Err(KeyAuthError::MalformedKey),
                "key={malformed:?}"
            );
        }

        for unknown in [
            "sb_publishable_unknown_but_valid_shape",
            "sb_secret_unknown_but_valid_shape",
        ] {
            assert_eq!(
                cache.verify(Some(unknown), &host, API_DOMAIN, CURL_UA, 0),
                Err(KeyAuthError::InvalidCredentials),
                "key={unknown:?}"
            );
        }

        assert_eq!(
            cache.verify(Some(SECRET), &host, API_DOMAIN, BROWSER_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
        assert_eq!(
            cache.verify(Some(SECRET), &host, API_DOMAIN, "", 0),
            Ok(VerifiedKey {
                project_ref: PROJECT_REF.to_owned(),
                kind: ApiKeyKind::Secret,
            })
        );
        assert_eq!(
            cache
                .verify(Some(PUBLISHABLE), &host, API_DOMAIN, BROWSER_UA, 0)
                .expect("browser guard only blocks secret keys")
                .kind(),
            ApiKeyKind::Publishable
        );

        assert_eq!(
            cache.verify(Some(PUBLISHABLE), "", API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
        assert_eq!(
            cache.verify(Some(PUBLISHABLE), &host, "wrong.example.com", CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
    }

    #[test]
    fn fr_api_013__verify_rejects_wrong_tenant_or_host_alias() {
        let cache = material_cache();
        let other_host = host_for(OTHER_REF);

        assert_eq!(
            cache.verify(Some(PUBLISHABLE), &other_host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
        assert_eq!(
            cache.verify(Some(SECRET), &other_host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );

        for bad_host in [
            format!("evil.{PROJECT_REF}.{API_DOMAIN}"),
            format!("{PROJECT_REF}.{API_DOMAIN}.evil"),
            format!("{PROJECT_REF}.{API_DOMAIN}:0"),
        ] {
            assert_eq!(
                cache.verify(Some(PUBLISHABLE), &bad_host, API_DOMAIN, CURL_UA, 0),
                Err(KeyAuthError::InvalidCredentials),
                "host={bad_host:?}"
            );
        }

        let alias = format!(
            "{}.{}:443",
            PROJECT_REF.to_ascii_uppercase(),
            API_DOMAIN.to_ascii_uppercase()
        );
        assert_eq!(
            cache
                .verify(Some(PUBLISHABLE), &alias, API_DOMAIN, CURL_UA, 0)
                .expect("DNS-normalized host binds the same project")
                .project_ref(),
            PROJECT_REF
        );
    }

    #[test]
    fn fr_api_007__verify_enforces_revocation_retiring_grace_and_kind_binding() {
        let host = host_for(PROJECT_REF);

        let cases = [
            (KeyState::Active, 0, true),
            (KeyState::Active, u64::MAX, true),
            (
                KeyState::Retiring {
                    grace_until_ms: 1_000,
                },
                999,
                true,
            ),
            (
                KeyState::Retiring {
                    grace_until_ms: 1_000,
                },
                1_000,
                true,
            ),
            (
                KeyState::Retiring {
                    grace_until_ms: 1_000,
                },
                1_001,
                false,
            ),
            (KeyState::Revoked, 0, false),
        ];
        for (state, now_ms, allowed) in cases {
            let cache = cache_with(&[(SECRET, PROJECT_REF, ApiKeyKind::Secret, state)]);
            let result = cache.verify(Some(SECRET), &host, API_DOMAIN, CURL_UA, now_ms);
            if allowed {
                assert!(result.is_ok(), "state={state:?} now={now_ms}");
            } else {
                assert_eq!(
                    result,
                    Err(KeyAuthError::InvalidCredentials),
                    "state={state:?} now={now_ms}"
                );
            }
        }

        let wrong_kind = cache_with(&[
            (
                SECRET,
                PROJECT_REF,
                ApiKeyKind::Publishable,
                KeyState::Active,
            ),
            (
                PUBLISHABLE,
                PROJECT_REF,
                ApiKeyKind::Secret,
                KeyState::Active,
            ),
        ]);
        assert_eq!(
            wrong_kind.verify(Some(SECRET), &host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
        assert_eq!(
            wrong_kind.verify(Some(PUBLISHABLE), &host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );

        let mut refreshed = material_cache();
        let secret_hash = hash_api_key(SECRET).expect("secret hash");
        refreshed
            .insert(
                &secret_hash,
                PROJECT_REF,
                ApiKeyKind::Secret,
                KeyState::Revoked,
            )
            .expect("refresh cached metadata");
        assert_eq!(
            refreshed.verify(Some(SECRET), &host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
    }

    #[test]
    fn sec_code_07__cache_is_bounded_validates_entries_and_allows_updates() {
        assert_eq!(KeyCache::new(0).err(), Some(CacheError::InvalidCapacity));
        assert_eq!(
            KeyCache::new(MAX_KEY_CACHE_ENTRIES + 1).err(),
            Some(CacheError::InvalidCapacity)
        );

        let mut cache = KeyCache::new(1).expect("single-entry cache");
        assert_eq!(cache.capacity(), 1);
        assert!(cache.is_empty());
        let pub_hash = hash_api_key(PUBLISHABLE).expect("hash");
        let sec_hash = hash_api_key(SECRET).expect("hash");

        let bad_hashes = [
            String::new(),
            "ABC".to_owned(),
            "A".repeat(64),
            "g".repeat(64),
        ];
        for bad_hash in &bad_hashes {
            assert_eq!(
                cache.insert(
                    bad_hash,
                    PROJECT_REF,
                    ApiKeyKind::Publishable,
                    KeyState::Active
                ),
                Err(CacheError::InvalidHash),
                "hash={bad_hash:?}"
            );
        }
        for bad_ref in ["", "short", "UPPERCASE12345678901", "invalid-ref-w_12345"] {
            assert_eq!(
                cache.insert(
                    &pub_hash,
                    bad_ref,
                    ApiKeyKind::Publishable,
                    KeyState::Active
                ),
                Err(CacheError::InvalidProjectRef),
                "project_ref={bad_ref:?}"
            );
        }

        cache
            .insert(
                &pub_hash,
                PROJECT_REF,
                ApiKeyKind::Publishable,
                KeyState::Active,
            )
            .expect("first entry");
        assert_eq!(cache.len(), 1);
        assert_eq!(
            cache.insert(&sec_hash, PROJECT_REF, ApiKeyKind::Secret, KeyState::Active),
            Err(CacheError::Capacity)
        );
        assert_eq!(cache.len(), 1);

        cache
            .insert(
                &pub_hash,
                PROJECT_REF,
                ApiKeyKind::Publishable,
                KeyState::Revoked,
            )
            .expect("update does not need extra capacity");
        assert_eq!(cache.len(), 1);
        let host = host_for(PROJECT_REF);
        assert_eq!(
            cache.verify(Some(PUBLISHABLE), &host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials)
        );
    }

    #[test]
    fn sec_sec_01__auth_failures_are_uniform_key_free_and_fail_closed() {
        let cache = material_cache();
        let host = host_for(PROJECT_REF);
        let err = cache
            .verify(Some(SECRET), &host, API_DOMAIN, BROWSER_UA, 0)
            .expect_err("browser secret rejected");
        assert_eq!(err, KeyAuthError::InvalidCredentials);
        assert_eq!(err.code(), "auth.invalid_credentials");
        assert_eq!(err.http_status(), 401);

        let debug = format!("{err:?}");
        assert!(!debug.contains(SECRET));
        assert!(!debug.contains(PUBLISHABLE));
        assert!(!debug.contains("sha256"));

        let malformed = cache
            .verify(Some("bearer abc"), &host, API_DOMAIN, CURL_UA, 0)
            .expect_err("malformed rejected");
        assert_eq!(malformed.code(), "gateway.invalid_key");
        assert_eq!(malformed.http_status(), 400);

        let empty = KeyCache::new(8).expect("empty cache");
        assert_eq!(
            empty.verify(Some(PUBLISHABLE), &host, API_DOMAIN, CURL_UA, 0),
            Err(KeyAuthError::InvalidCredentials),
            "an empty cache must fail closed"
        );
    }
}
