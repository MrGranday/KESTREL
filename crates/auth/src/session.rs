//! Refresh-token family rotation, reuse detection, and device session store
//! (`SEC-SESS-02`, `FR-AU-010`, `FR-AU-011`, `FR-AU-012`).

use std::collections::HashMap;

use kestrel_common::ids::is_valid_project_ref;

use crate::{constant_time_eq, sha256_hex, AuthError};

/// Maximum tracked sessions in the bounded in-memory store.
pub const MAX_SESSIONS: usize = 50_000;
/// Default idle timeout: 7 days.
pub const DEFAULT_IDLE_SECS: u64 = 7 * 86_400;
/// Default absolute session lifetime: 30 days.
pub const DEFAULT_ABSOLUTE_SECS: u64 = 30 * 86_400;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRecord {
    pub session_id: String,
    pub family_id: String,
    pub project_ref: String,
    pub user_id: String,
    pub device_label: String,
    pub current_token_hash: String,
    pub previous_token_hashes: Vec<String>,
    pub created_at_secs: u64,
    pub last_used_at_secs: u64,
    pub expires_at_secs: u64,
    pub revoked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IssuedSession {
    pub session_id: String,
    pub family_id: String,
    pub refresh_token: String,
}

#[derive(Debug, Default)]
pub struct SessionStore {
    sessions: HashMap<String, SessionRecord>,
    /// Map `token_hash -> session_id` for O(1) lookup (includes retired hashes for reuse detection).
    by_token_hash: HashMap<String, String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewSessionInput<'a> {
    pub project_ref: &'a str,
    pub user_id: &'a str,
    pub session_id: &'a str,
    pub family_id: &'a str,
    pub refresh_token: &'a str,
    pub device_label: &'a str,
    pub now_secs: u64,
}

impl SessionStore {
    /// Issue a new session family. Raw `refresh_token` is never stored; only its SHA-256 hash is persisted.
    pub fn create_session(
        &mut self,
        input: NewSessionInput<'_>,
    ) -> Result<IssuedSession, AuthError> {
        if !is_valid_project_ref(input.project_ref)
            || input.user_id.is_empty()
            || input.session_id.is_empty()
            || input.family_id.is_empty()
            || input.refresh_token.len() < 32
        {
            return Err(AuthError::InvalidInput);
        }
        if self.sessions.len() >= MAX_SESSIONS {
            return Err(AuthError::InvalidInput);
        }
        let token_hash = sha256_hex(input.refresh_token.as_bytes());
        let record = SessionRecord {
            session_id: input.session_id.to_string(),
            family_id: input.family_id.to_string(),
            project_ref: input.project_ref.to_string(),
            user_id: input.user_id.to_string(),
            device_label: input.device_label.chars().take(64).collect(),
            current_token_hash: token_hash.clone(),
            previous_token_hashes: Vec::new(),
            created_at_secs: input.now_secs,
            last_used_at_secs: input.now_secs,
            expires_at_secs: input.now_secs.saturating_add(DEFAULT_ABSOLUTE_SECS),
            revoked: false,
        };
        self.by_token_hash
            .insert(token_hash, input.session_id.to_string());
        self.sessions.insert(input.session_id.to_string(), record);
        Ok(IssuedSession {
            session_id: input.session_id.to_string(),
            family_id: input.family_id.to_string(),
            refresh_token: input.refresh_token.to_string(),
        })
    }

    /// Rotate a refresh token.
    ///
    /// - Valid current token -> retires current hash, installs `next_refresh_token` hash.
    /// - Retired token (reuse!) -> **revokes the entire session family** and returns
    ///   [`AuthError::TokenReuseDetected`] (`SEC-SESS-02`).
    /// - Unknown/expired/revoked -> [`AuthError::InvalidCredentials`].
    pub fn rotate_refresh_token(
        &mut self,
        project_ref: &str,
        presented_token: &str,
        next_refresh_token: &str,
        now_secs: u64,
    ) -> Result<IssuedSession, AuthError> {
        if !is_valid_project_ref(project_ref) || next_refresh_token.len() < 32 {
            return Err(AuthError::InvalidInput);
        }
        let presented_hash = sha256_hex(presented_token.as_bytes());
        let Some(session_id) = self.by_token_hash.get(&presented_hash).cloned() else {
            return Err(AuthError::InvalidCredentials);
        };
        let Some(session) = self.sessions.get(&session_id) else {
            return Err(AuthError::InvalidCredentials);
        };
        if session.project_ref != project_ref {
            return Err(AuthError::InvalidCredentials);
        }
        if session.revoked {
            return Err(AuthError::InvalidCredentials);
        }
        if now_secs > session.expires_at_secs
            || now_secs.saturating_sub(session.last_used_at_secs) > DEFAULT_IDLE_SECS
        {
            return Err(AuthError::InvalidCredentials);
        }

        // Reuse detection: presented hash matches a previously retired token in this family!
        if session
            .previous_token_hashes
            .iter()
            .any(|h| constant_time_eq(h.as_bytes(), presented_hash.as_bytes()))
        {
            let fam = session.family_id.clone();
            self.revoke_family(project_ref, &fam);
            return Err(AuthError::TokenReuseDetected);
        }

        if !constant_time_eq(
            session.current_token_hash.as_bytes(),
            presented_hash.as_bytes(),
        ) {
            return Err(AuthError::InvalidCredentials);
        }

        let next_hash = sha256_hex(next_refresh_token.as_bytes());
        let session_mut = self
            .sessions
            .get_mut(&session_id)
            .ok_or(AuthError::InvalidCredentials)?;
        let old_hash = std::mem::replace(&mut session_mut.current_token_hash, next_hash.clone());
        session_mut.previous_token_hashes.push(old_hash);
        session_mut.last_used_at_secs = now_secs;
        let family_id = session_mut.family_id.clone();

        self.by_token_hash.insert(next_hash, session_id.clone());

        Ok(IssuedSession {
            session_id,
            family_id,
            refresh_token: next_refresh_token.to_string(),
        })
    }

    /// Revoke all sessions sharing `family_id` within `project_ref`.
    pub fn revoke_family(&mut self, project_ref: &str, family_id: &str) {
        for session in self.sessions.values_mut() {
            if session.project_ref == project_ref && session.family_id == family_id {
                session.revoked = true;
            }
        }
    }

    /// List active (non-revoked, non-expired) sessions for a user in a project.
    pub fn list_user_sessions(
        &self,
        project_ref: &str,
        user_id: &str,
        now_secs: u64,
    ) -> Vec<&SessionRecord> {
        self.sessions
            .values()
            .filter(|s| {
                s.project_ref == project_ref
                    && s.user_id == user_id
                    && !s.revoked
                    && now_secs <= s.expires_at_secs
            })
            .collect()
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    const PROJ: &str = "aaaaaaaaaaaaaaaaaaaa";
    const OTHER_PROJ: &str = "bbbbbbbbbbbbbbbbbbbb";

    #[test]
    fn sec_sess_02__rotation_succeeds_once_and_reuse_revokes_entire_family() {
        let mut store = SessionStore::default();
        let tok1 = "refresh_token_1_0123456789abcdef0123456789";
        let tok2 = "refresh_token_2_0123456789abcdef0123456789";
        let tok3 = "refresh_token_3_0123456789abcdef0123456789";

        store
            .create_session(NewSessionInput {
                project_ref: PROJ,
                user_id: "u_1",
                session_id: "s_1",
                family_id: "fam_1",
                refresh_token: tok1,
                device_label: "Chrome",
                now_secs: 1000,
            })
            .unwrap();

        // Normal rotation: tok1 -> tok2
        let rotated = store.rotate_refresh_token(PROJ, tok1, tok2, 1010).unwrap();
        assert_eq!(rotated.refresh_token, tok2);

        // Reuse attack with tok1 -> must fail AND revoke the family (so tok2 is also dead).
        assert_eq!(
            store.rotate_refresh_token(PROJ, tok1, tok3, 1020),
            Err(AuthError::TokenReuseDetected)
        );
        assert_eq!(
            store.rotate_refresh_token(PROJ, tok2, tok3, 1030),
            Err(AuthError::InvalidCredentials)
        );
    }

    #[test]
    fn sec_ten_05__cross_project_session_rotation_is_rejected() {
        let mut store = SessionStore::default();
        let tok1 = "refresh_token_1_0123456789abcdef0123456789";
        let tok2 = "refresh_token_2_0123456789abcdef0123456789";
        store
            .create_session(NewSessionInput {
                project_ref: PROJ,
                user_id: "u_1",
                session_id: "s_1",
                family_id: "fam_1",
                refresh_token: tok1,
                device_label: "CLI",
                now_secs: 1000,
            })
            .unwrap();

        assert_eq!(
            store.rotate_refresh_token(OTHER_PROJ, tok1, tok2, 1010),
            Err(AuthError::InvalidCredentials)
        );
    }
}
