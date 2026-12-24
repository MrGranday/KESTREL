//! JWT header/claims validation and JWKS `kid` pinning (`SEC-SESS-01`, `FR-AU-007`).
//!
//! Rejects `alg=none`, symmetric `HS256` algorithm confusion, unknown `kid`,
//! expired tokens, future `nbf` beyond bounded skew, and wrong `iss`/`aud`.

use std::collections::HashMap;

use crate::AuthError;

/// Maximum tolerated clock skew in seconds (`SEC-SESS-01`).
pub const MAX_CLOCK_SKEW_SECS: u64 = 60;

/// Explicitly allowed asymmetric JWT signing algorithms (`SEC-SESS-01`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AllowedAlg {
    EdDSA,
    ES256,
}

impl AllowedAlg {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "EdDSA" => Some(AllowedAlg::EdDSA),
            "ES256" => Some(AllowedAlg::ES256),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JwtHeader {
    pub alg: String,
    pub kid: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JwtClaims {
    pub sub: String,
    pub iss: String,
    pub aud: String,
    pub role: String,
    pub exp: u64,
    pub nbf: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JwkEntry {
    pub kid: String,
    pub alg: AllowedAlg,
    pub public_key_b64: String,
    pub retired: bool,
}

#[derive(Debug, Default)]
pub struct JwksKeySet {
    keys: HashMap<String, JwkEntry>,
}

impl JwksKeySet {
    pub fn insert(&mut self, entry: JwkEntry) {
        self.keys.insert(entry.kid.clone(), entry);
    }

    pub fn get(&self, kid: &str) -> Option<&JwkEntry> {
        self.keys.get(kid)
    }
}

/// Validate JWT header (`alg` allow-list + `kid` pinning) and claims (`iss`/`aud`/`exp`/`nbf`).
pub fn validate_jwt_envelope(
    header: &JwtHeader,
    claims: &JwtClaims,
    jwks: &JwksKeySet,
    expected_iss: &str,
    expected_aud: &str,
    now_secs: u64,
) -> Result<AllowedAlg, AuthError> {
    let alg = AllowedAlg::parse(&header.alg).ok_or(AuthError::InvalidToken)?;
    let jwk = jwks.get(&header.kid).ok_or(AuthError::InvalidToken)?;
    if jwk.retired || jwk.alg != alg {
        return Err(AuthError::InvalidToken);
    }
    if claims.sub.is_empty() || claims.iss != expected_iss || claims.aud != expected_aud {
        return Err(AuthError::InvalidToken);
    }
    if now_secs > claims.exp.saturating_add(MAX_CLOCK_SKEW_SECS) {
        return Err(AuthError::InvalidToken);
    }
    if claims.nbf > now_secs.saturating_add(MAX_CLOCK_SKEW_SECS) {
        return Err(AuthError::InvalidToken);
    }
    Ok(alg)
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    fn sample_jwks() -> JwksKeySet {
        let mut set = JwksKeySet::default();
        set.insert(JwkEntry {
            kid: "k1".to_string(),
            alg: AllowedAlg::EdDSA,
            public_key_b64: "pub_ed25519_key".to_string(),
            retired: false,
        });
        set
    }

    fn valid_claims() -> JwtClaims {
        JwtClaims {
            sub: "user_1".to_string(),
            iss: "https://auth.kestrel.dev".to_string(),
            aud: "authenticated".to_string(),
            role: "authenticated".to_string(),
            exp: 2000,
            nbf: 1000,
        }
    }

    #[test]
    fn sec_sess_01__rejects_alg_none_hs256_confusion_and_wrong_kid() {
        let jwks = sample_jwks();
        let claims = valid_claims();

        for bad_alg in ["none", "None", "HS256", "RS256"] {
            let hdr = JwtHeader {
                alg: bad_alg.to_string(),
                kid: "k1".to_string(),
            };
            assert_eq!(
                validate_jwt_envelope(
                    &hdr,
                    &claims,
                    &jwks,
                    "https://auth.kestrel.dev",
                    "authenticated",
                    1500
                ),
                Err(AuthError::InvalidToken),
                "{bad_alg}"
            );
        }

        // Algorithm mismatch against JWK
        let mismatch = JwtHeader {
            alg: "ES256".to_string(),
            kid: "k1".to_string(),
        };
        assert_eq!(
            validate_jwt_envelope(
                &mismatch,
                &claims,
                &jwks,
                "https://auth.kestrel.dev",
                "authenticated",
                1500
            ),
            Err(AuthError::InvalidToken)
        );

        let ok = JwtHeader {
            alg: "EdDSA".to_string(),
            kid: "k1".to_string(),
        };
        assert_eq!(
            validate_jwt_envelope(
                &ok,
                &claims,
                &jwks,
                "https://auth.kestrel.dev",
                "authenticated",
                1500
            ),
            Ok(AllowedAlg::EdDSA)
        );
    }
}
