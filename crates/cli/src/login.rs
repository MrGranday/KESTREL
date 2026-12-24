#![forbid(unsafe_code)]
//! RFC 8628 device-authorization flow — P1-E05-T01 (`kestrel login`), pure.
//!
//! The flow is a pure state machine ([`LoginFlow`]) plus a generic driver
//! ([`run_login`]) over a [`Transport`]. No clock, no network, no I/O here:
//! the caller injects time implicitly (each `advance` advances by one poll
//! interval) and supplies poll results, so every transition is unit-testable.
//! The real HTTP transport lands with the auth service (ADR-012).
//!
//! RFC 8628 behaviours implemented: an optional poll `interval` (default 5 s,
//! clamped), `authorization_pending` keeps polling, `slow_down` adds 5 s to
//! the interval (capped), `access_denied`/`expired_token` terminate, and the
//! whole flow expires once elapsed time reaches `expires_in`. All input is
//! gated and bounded (SEC-CODE-07); error text never carries tokens or URLs
//! (SEC-LOG-01).

use std::fmt;

/// Default poll interval when the server omits `interval` (RFC 8628 §3.2).
pub const DEFAULT_POLL_INTERVAL_SECS: u64 = 5;
/// `slow_down` increments the interval by this many seconds (RFC 8628 §3.5).
pub const SLOW_DOWN_STEP_SECS: u64 = 5;
/// Lower clamp for the poll interval.
pub const MIN_POLL_INTERVAL_SECS: u64 = 1;
/// Upper clamp for the poll interval (a `slow_down` storm cannot spin forever).
pub const MAX_POLL_INTERVAL_SECS: u64 = 60;
/// Upper bound on `expires_in` (an hour) — rejects absurd server values.
pub const MAX_DEVICE_FLOW_SECS: u64 = 3600;
/// Hard cap on polls per flow (bounded work even against a hostile server).
pub const MAX_POLLS: usize = 720;

const MAX_USER_CODE_LEN: usize = 64;
const MAX_URI_LEN: usize = 2048;
const MAX_DEVICE_CODE_LEN: usize = 512;
const MAX_TOKEN_LEN: usize = 8192;

/// Failure of the device flow. Messages are static text (never tokens/URLs).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginError {
    /// The server's device-authorization response failed the gate.
    BadGrant,
    /// A poll response was malformed (e.g. an empty/oversized token).
    BadResponse,
    /// No transport is available in this build (ADR-012 IdP pending).
    Unavailable,
}

impl fmt::Display for LoginError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LoginError::BadGrant => write!(f, "device authorization response is invalid"),
            LoginError::BadResponse => write!(f, "device authorization poll response is invalid"),
            LoginError::Unavailable => write!(f, "device login is not available in this build"),
        }
    }
}

impl std::error::Error for LoginError {}

/// Gated device-authorization response (RFC 8628 §3.2). `device_code` is the
/// secret poll credential and is never rendered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeviceGrant {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in_secs: u64,
    pub interval_secs: u64,
}

fn is_user_code(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_USER_CODE_LEN
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn is_device_code(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_DEVICE_CODE_LEN
        && value.chars().all(|c| c.is_ascii_graphic())
}

/// `https://…`, or an explicit loopback dev URL. ASCII graphic, no spaces.
fn is_verification_uri(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_URI_LEN
        && value.chars().all(|c| c.is_ascii_graphic())
        && (value.starts_with("https://")
            || value.starts_with("http://localhost")
            || value.starts_with("http://127.0.0.1"))
}

impl DeviceGrant {
    /// Gate a server response. `interval` 0 means "unset" (use the RFC default);
    /// otherwise it is clamped into `[MIN, MAX]` rather than rejected.
    pub fn new(
        device_code: &str,
        user_code: &str,
        verification_uri: &str,
        expires_in_secs: u64,
        interval_secs: u64,
    ) -> Result<Self, LoginError> {
        if !is_device_code(device_code)
            || !is_user_code(user_code)
            || !is_verification_uri(verification_uri)
            || expires_in_secs == 0
            || expires_in_secs > MAX_DEVICE_FLOW_SECS
        {
            return Err(LoginError::BadGrant);
        }
        let interval_secs = if interval_secs == 0 {
            DEFAULT_POLL_INTERVAL_SECS
        } else {
            interval_secs.clamp(MIN_POLL_INTERVAL_SECS, MAX_POLL_INTERVAL_SECS)
        };
        Ok(Self {
            device_code: device_code.to_string(),
            user_code: user_code.to_string(),
            verification_uri: verification_uri.to_string(),
            expires_in_secs,
            interval_secs,
        })
    }
}

/// One token-endpoint poll result (RFC 8628 §3.5), already normalised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyResult {
    Authorized { token: String },
    AuthorizationPending,
    SlowDown,
    AccessDenied,
    ExpiredToken,
}

/// Terminal/interim state of a device flow.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoginOutcome {
    Pending,
    Authorized(String),
    Denied,
    Expired,
}

/// Pure device-flow machine. Construct with [`LoginFlow::start`], then feed
/// poll results with [`LoginFlow::advance`]. Each `advance` advances the
/// elapsed clock by one poll interval (no wall clock needed).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginFlow {
    device_code: String,
    user_code: String,
    verification_uri: String,
    interval_secs: u64,
    expires_in_secs: u64,
    elapsed_secs: u64,
    done: Option<LoginOutcome>,
}

impl LoginFlow {
    pub fn start(grant: DeviceGrant) -> Self {
        Self {
            device_code: grant.device_code,
            user_code: grant.user_code,
            verification_uri: grant.verification_uri,
            interval_secs: grant.interval_secs,
            expires_in_secs: grant.expires_in_secs,
            elapsed_secs: 0,
            done: None,
        }
    }

    pub fn user_code(&self) -> &str {
        &self.user_code
    }

    pub fn verification_uri(&self) -> &str {
        &self.verification_uri
    }

    pub fn interval_secs(&self) -> u64 {
        self.interval_secs
    }

    pub fn is_finished(&self) -> bool {
        self.done.is_some()
    }

    /// Feed one poll result. Idempotent once terminal (returns the same
    /// outcome). `slow_down` widens the interval; expiry is checked after the
    /// transition so an `authorized` that lands exactly on the deadline wins.
    pub fn advance(&mut self, result: VerifyResult) -> Result<LoginOutcome, LoginError> {
        if let Some(done) = &self.done {
            return Ok(done.clone());
        }
        self.elapsed_secs = self.elapsed_secs.saturating_add(self.interval_secs);
        let outcome = match result {
            VerifyResult::Authorized { token } => {
                if token.is_empty() || token.len() > MAX_TOKEN_LEN || !token.is_ascii() {
                    return Err(LoginError::BadResponse);
                }
                Some(LoginOutcome::Authorized(token))
            }
            VerifyResult::AccessDenied => Some(LoginOutcome::Denied),
            VerifyResult::ExpiredToken => Some(LoginOutcome::Expired),
            VerifyResult::SlowDown => {
                self.interval_secs =
                    (self.interval_secs + SLOW_DOWN_STEP_SECS).min(MAX_POLL_INTERVAL_SECS);
                None
            }
            VerifyResult::AuthorizationPending => None,
        };
        if let Some(done) = outcome {
            self.done = Some(done);
        } else if self.elapsed_secs >= self.expires_in_secs {
            self.done = Some(LoginOutcome::Expired);
        }
        Ok(self.done.clone().unwrap_or(LoginOutcome::Pending))
    }
}

/// Where the device flow gets its grant and poll results. Implemented for
/// real by the auth client (later) and by scripted fakes in tests.
pub trait Transport {
    fn device_grant(&self) -> Result<DeviceGrant, LoginError>;
    fn poll(&self, device_code: &str) -> Result<VerifyResult, LoginError>;
}

/// Drive a flow to a terminal outcome, polling at most [`MAX_POLLS`] times.
pub fn run_login<T: Transport>(transport: &T) -> Result<LoginOutcome, LoginError> {
    let grant = transport.device_grant()?;
    let device_code = grant.device_code.clone();
    let mut flow = LoginFlow::start(grant);
    for _ in 0..MAX_POLLS {
        let result = transport.poll(&device_code)?;
        match flow.advance(result)? {
            LoginOutcome::Pending => continue,
            done => return Ok(done),
        }
    }
    // The server never terminated: bounded, fail closed as expired.
    Ok(LoginOutcome::Expired)
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs
mod tests {
    use super::*;

    fn grant(expires: u64, interval: u64) -> DeviceGrant {
        DeviceGrant::new(
            "dc_secret",
            "ABCD-1234",
            "https://id.example/device",
            expires,
            interval,
        )
        .expect("valid grant")
    }

    #[test]
    fn fr_dx_001__grant_gates_hostile_input() {
        assert!(matches!(
            DeviceGrant::new("dc", "has space", "https://x/device", 60, 5),
            Err(LoginError::BadGrant)
        ));
        assert!(matches!(
            DeviceGrant::new("dc", "", "https://x/device", 60, 5),
            Err(LoginError::BadGrant)
        ));
        assert!(matches!(
            DeviceGrant::new("dc", &"A".repeat(65), "https://x/device", 60, 5),
            Err(LoginError::BadGrant)
        ));
        assert!(matches!(
            DeviceGrant::new("dc", "ABCD", "ftp://x/device", 60, 5),
            Err(LoginError::BadGrant)
        ));
        assert!(matches!(
            DeviceGrant::new("dc", "ABCD", "https://x/device", 0, 5),
            Err(LoginError::BadGrant)
        ));
        assert!(matches!(
            DeviceGrant::new(
                "dc",
                "ABCD",
                "https://x/device",
                MAX_DEVICE_FLOW_SECS + 1,
                5
            ),
            Err(LoginError::BadGrant)
        ));
        assert!(matches!(
            DeviceGrant::new("has space", "ABCD", "https://x/device", 60, 5),
            Err(LoginError::BadGrant)
        ));
        // Loopback dev URLs are allowed.
        assert!(DeviceGrant::new("dc", "ABCD", "http://localhost:54321/device", 60, 5).is_ok());
    }

    #[test]
    fn fr_dx_001__interval_defaults_and_clamps() {
        assert_eq!(grant(60, 0).interval_secs, DEFAULT_POLL_INTERVAL_SECS);
        assert_eq!(grant(60, 1).interval_secs, 1);
        assert_eq!(grant(60, 999).interval_secs, MAX_POLL_INTERVAL_SECS);
    }

    #[test]
    fn fr_dx_001__pending_then_authorized() {
        let mut flow = LoginFlow::start(grant(600, 5));
        assert_eq!(
            flow.advance(VerifyResult::AuthorizationPending),
            Ok(LoginOutcome::Pending)
        );
        assert_eq!(
            flow.advance(VerifyResult::Authorized {
                token: "tok_abc".to_string()
            }),
            Ok(LoginOutcome::Authorized("tok_abc".to_string()))
        );
        assert!(flow.is_finished());
    }

    #[test]
    fn fr_dx_001__slow_down_widens_interval_up_to_cap() {
        let mut flow = LoginFlow::start(grant(3600, 5));
        assert_eq!(flow.interval_secs(), 5);
        assert_eq!(
            flow.advance(VerifyResult::SlowDown),
            Ok(LoginOutcome::Pending)
        );
        assert_eq!(flow.interval_secs(), 10);
        for _ in 0..50 {
            let _ = flow.advance(VerifyResult::SlowDown);
        }
        assert_eq!(flow.interval_secs(), MAX_POLL_INTERVAL_SECS);
    }

    #[test]
    fn fr_dx_001__denied_is_terminal_and_idempotent() {
        let mut flow = LoginFlow::start(grant(600, 5));
        assert_eq!(
            flow.advance(VerifyResult::AccessDenied),
            Ok(LoginOutcome::Denied)
        );
        assert_eq!(
            flow.advance(VerifyResult::Authorized {
                token: "late".to_string()
            }),
            Ok(LoginOutcome::Denied)
        );
    }

    #[test]
    fn fr_dx_001__flow_expires_when_deadline_reached() {
        let mut flow = LoginFlow::start(grant(10, 5));
        assert_eq!(
            flow.advance(VerifyResult::AuthorizationPending),
            Ok(LoginOutcome::Pending)
        );
        assert_eq!(
            flow.advance(VerifyResult::AuthorizationPending),
            Ok(LoginOutcome::Expired)
        );
        assert_eq!(
            flow.advance(VerifyResult::AuthorizationPending),
            Ok(LoginOutcome::Expired)
        );
    }

    #[test]
    fn fr_dx_001__authorized_at_deadline_wins_over_expiry() {
        // elapsed becomes 10 == expires_in on the same advance; success wins.
        let mut flow = LoginFlow::start(grant(10, 5));
        assert_eq!(
            flow.advance(VerifyResult::AuthorizationPending),
            Ok(LoginOutcome::Pending)
        );
        assert_eq!(
            flow.advance(VerifyResult::Authorized {
                token: "tok".to_string()
            }),
            Ok(LoginOutcome::Authorized("tok".to_string()))
        );
    }

    #[test]
    fn fr_dx_001__malformed_token_is_rejected() {
        let mut flow = LoginFlow::start(grant(600, 5));
        assert_eq!(
            flow.advance(VerifyResult::Authorized {
                token: String::new()
            }),
            Err(LoginError::BadResponse)
        );
    }

    /// Scripted transport (test-only): yields a fixed outcome sequence.
    struct Scripted {
        results: std::cell::RefCell<Vec<VerifyResult>>,
    }
    impl Transport for Scripted {
        fn device_grant(&self) -> Result<DeviceGrant, LoginError> {
            Ok(grant(600, 5))
        }
        fn poll(&self, _device_code: &str) -> Result<VerifyResult, LoginError> {
            let mut results = self.results.borrow_mut();
            if results.is_empty() {
                Ok(VerifyResult::AuthorizationPending)
            } else {
                Ok(results.remove(0))
            }
        }
    }

    #[test]
    fn fr_dx_001__run_login_drives_transport_to_authorized() {
        let transport = Scripted {
            results: std::cell::RefCell::new(vec![
                VerifyResult::AuthorizationPending,
                VerifyResult::SlowDown,
                VerifyResult::Authorized {
                    token: "tok_xyz".to_string(),
                },
            ]),
        };
        assert_eq!(
            run_login(&transport),
            Ok(LoginOutcome::Authorized("tok_xyz".to_string()))
        );
    }

    /// No-transport build: `login` fails closed.
    struct Unavailable;
    impl Transport for Unavailable {
        fn device_grant(&self) -> Result<DeviceGrant, LoginError> {
            Err(LoginError::Unavailable)
        }
        fn poll(&self, _device_code: &str) -> Result<VerifyResult, LoginError> {
            Err(LoginError::Unavailable)
        }
    }

    #[test]
    fn fr_dx_001__run_login_unavailable_transport_fails_closed() {
        assert_eq!(run_login(&Unavailable), Err(LoginError::Unavailable));
    }

    #[test]
    fn sec_log_01__login_errors_are_static_text() {
        for error in [
            LoginError::BadGrant,
            LoginError::BadResponse,
            LoginError::Unavailable,
        ] {
            let text = format!("{error}");
            assert!(!text.contains("dc_secret"), "{text}");
            assert!(!text.contains("https://"), "{text}");
        }
    }
}
