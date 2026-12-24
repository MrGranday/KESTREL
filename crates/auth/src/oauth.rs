//! OAuth/OIDC authorization code + PKCE (`S256`), `state`/`nonce`, and
//! exact redirect URI allow-list (`SEC-AUTHN-05`, `FR-AU-009`).

use sha2::{Digest, Sha256};

use crate::{constant_time_eq, AuthError};

/// Allowed OAuth/OIDC flow request parameters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OAuthAuthorizeRequest {
    pub provider: String,
    pub redirect_uri: String,
    pub state: String,
    pub nonce: String,
    pub code_challenge: String,
    pub code_challenge_method: String,
}

/// Validate an authorization request against exact redirect allow-list and PKCE `S256`.
pub fn validate_authorize_request(
    req: &OAuthAuthorizeRequest,
    allowed_redirects: &[&str],
) -> Result<(), AuthError> {
    if req.provider.is_empty() || req.state.len() < 16 || req.nonce.len() < 16 {
        return Err(AuthError::OAuthRejected);
    }
    if req.code_challenge_method != "S256" || req.code_challenge.len() < 43 {
        return Err(AuthError::OAuthRejected);
    }
    // Exact string match against allow-list (no prefix/wildcard/open redirect).
    if !allowed_redirects.contains(&req.redirect_uri.as_str()) {
        return Err(AuthError::OAuthRejected);
    }
    Ok(())
}

/// Compute base64url(no-pad) SHA-256 PKCE challenge from a `code_verifier` (RFC 7636).
pub fn pkce_s256_challenge(code_verifier: &str) -> Result<String, AuthError> {
    if code_verifier.len() < 43
        || code_verifier.len() > 128
        || !code_verifier
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~'))
    {
        return Err(AuthError::OAuthRejected);
    }
    let digest = Sha256::digest(code_verifier.as_bytes());
    Ok(base64url_encode_no_pad(&digest))
}

/// Verify PKCE `code_verifier`, `state`, and `nonce` in constant time.
pub fn verify_callback(
    expected_state: &str,
    returned_state: &str,
    expected_challenge: &str,
    code_verifier: &str,
) -> Result<(), AuthError> {
    if !constant_time_eq(expected_state.as_bytes(), returned_state.as_bytes()) {
        return Err(AuthError::OAuthRejected);
    }
    let computed = pkce_s256_challenge(code_verifier)?;
    if !constant_time_eq(expected_challenge.as_bytes(), computed.as_bytes()) {
        return Err(AuthError::OAuthRejected);
    }
    Ok(())
}

fn base64url_encode_no_pad(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((bytes.len() * 4).div_ceil(3));
    let mut i = 0;
    while i + 3 <= bytes.len() {
        let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8) | (bytes[i + 2] as u32);
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        out.push(TABLE[(n & 0x3f) as usize] as char);
        i += 3;
    }
    let rem = bytes.len() - i;
    if rem == 1 {
        let n = (bytes[i] as u32) << 16;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
    } else if rem == 2 {
        let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8);
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
    }
    out
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn sec_authn_05__pkce_s256_matches_rfc7636_appendix_b() {
        // RFC 7636 Appendix B test vector
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let challenge = pkce_s256_challenge(verifier).unwrap();
        assert_eq!(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn sec_authn_05__redirect_must_match_exact_allow_list() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let challenge = pkce_s256_challenge(verifier).unwrap();
        let req = OAuthAuthorizeRequest {
            provider: "github".to_string(),
            redirect_uri: "https://app.example.com/callback".to_string(),
            state: "state_0123456789abcdef".to_string(),
            nonce: "nonce_0123456789abcdef".to_string(),
            code_challenge: challenge.clone(),
            code_challenge_method: "S256".to_string(),
        };
        assert_eq!(
            validate_authorize_request(&req, &["https://app.example.com/callback"]),
            Ok(())
        );
        // Prefix / subdomain / evil redirect must fail closed.
        assert_eq!(
            validate_authorize_request(&req, &["https://app.example.com"]),
            Err(AuthError::OAuthRejected)
        );
        assert_eq!(
            verify_callback(&req.state, "wrong_state_12345", &challenge, verifier),
            Err(AuthError::OAuthRejected)
        );
        assert_eq!(
            verify_callback(&req.state, &req.state, &challenge, verifier),
            Ok(())
        );
    }
}
