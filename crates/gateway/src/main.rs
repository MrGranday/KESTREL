#![forbid(unsafe_code)]
//! Gateway stub — P1-E01-T01 (SRS §16.3 weeks 4–5), key checks + rate limits P1-E03-T01.
//! Serves `/health` with `x-request-id`. The request line itself is gated
//! first (listed method + HTTP/1.x, else 400 `gateway.bad_request`).
//! Unknown routes → 404 structured error (SRS §11.4); a present-but-malformed
//! `apikey` header → 400 `gateway.invalid_key` (FR-API-013, fail closed);
//! protected service namespaces require host-bound API-key verification
//! against the bounded cache (empty until control-plane sync exists, so they
//! fail closed); over-limit callers → 429 `gateway.rate_limited` with
//! `Retry-After` (SEC-CODE-07). No proxying, no JWT, no caps yet — those
//! arrive in later slices. HTTP handling stays std-only in this binary.

mod limits;

use kestrel_common::error::KestrelError;
use kestrel_common::telemetry::{new_request_id, REQUEST_ID_HEADER};
use kestrel_gateway::auth::{KeyAuthError, KeyCache, VerifiedKey, MAX_KEY_CACHE_ENTRIES};
use std::io::{Read, Write};
use std::net::TcpListener;

fn health_body(request_id: &str) -> String {
    format!("{{\"status\":\"ok\",\"request_id\":\"{request_id}\"}}")
}

fn not_found_body(request_id: &str) -> String {
    KestrelError::new("gateway.not_found", "Route not found.", request_id, false).to_json_body()
}

fn invalid_key_body(request_id: &str) -> String {
    KestrelError::new("gateway.invalid_key", "Invalid request.", request_id, false).to_json_body()
}

fn bad_request_body(request_id: &str) -> String {
    KestrelError::new("gateway.bad_request", "Invalid request.", request_id, false).to_json_body()
}

fn payload_too_large_body(request_id: &str) -> String {
    KestrelError::new(
        "gateway.payload_too_large",
        "Request exceeds the size limit.",
        request_id,
        false,
    )
    .to_json_body()
}

fn unauthorized_body(request_id: &str) -> String {
    KestrelError::new(
        "auth.invalid_credentials",
        "Invalid credentials.",
        request_id,
        false,
    )
    .to_json_body()
}

fn rate_limited_body(request_id: &str) -> String {
    KestrelError::new(
        "gateway.rate_limited",
        "Too many requests.",
        request_id,
        true,
    )
    .to_json_body()
}

/// Parse the HTTP request line into `(method, path)`. Returns `None` for
/// anything malformed: missing line, wrong part count, unlisted method, or
/// unsupported version. Methods are matched exactly (uppercase canonical —
/// `get` fails closed); versions are `HTTP/1.0` and `HTTP/1.1` only.
/// Validation changes nothing about routing yet (every listed method routes
/// the same in this scaffold) — it only rejects what is not HTTP-shaped
/// before any other logic runs. Pure: fully unit-testable without sockets.
fn parse_request_line(request: &str) -> Option<(&str, &str)> {
    let line = request.lines().next()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    let path = parts.next()?;
    let version = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    match method {
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS" => {}
        _ => return None,
    }
    match version {
        "HTTP/1.0" | "HTTP/1.1" => {}
        _ => return None,
    }
    Some((method, path))
}

/// Extract the first header value for `name` (case-insensitive) from a raw
/// HTTP request. Stops at the blank line; trims whitespace. Pure: fully
/// unit-testable without sockets.
fn header_value<'a>(request: &'a str, name: &str) -> Option<&'a str> {
    for line in request.lines().skip(1) {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.trim().eq_ignore_ascii_case(name) {
                return Some(value.trim());
            }
        }
    }
    None
}

/// Service namespaces exposed by the gateway (SRS §19.1). Requests under
/// these bases require a verified project API key before any upstream work.
const PROTECTED_SERVICE_BASES: [&str; 9] = [
    "/rest/v1",
    "/graphql/v1",
    "/auth/v1",
    "/storage/v1",
    "/realtime/v1",
    "/functions/v1",
    "/search/v1",
    "/mail/v1",
    "/kv/v1",
];

/// Gateway-held verification state. The key cache is intentionally empty
/// until a control-plane sync exists, so protected requests fail closed.
struct GatewayAuth {
    keys: KeyCache,
    api_domain: String,
}

impl GatewayAuth {
    fn from_env() -> Self {
        Self {
            keys: KeyCache::new(MAX_KEY_CACHE_ENTRIES)
                .expect("gateway key cache capacity is valid"),
            api_domain: std::env::var("KESTREL_API_DOMAIN").unwrap_or_default(),
        }
    }

    fn verify(
        &self,
        api_key: Option<&str>,
        host: Option<&str>,
        user_agent: Option<&str>,
        now_ms: u64,
    ) -> Result<VerifiedKey, KeyAuthError> {
        self.keys.verify(
            api_key,
            host.unwrap_or(""),
            &self.api_domain,
            user_agent.unwrap_or(""),
            now_ms,
        )
    }
}

/// Borrowed request metadata needed by routing and authentication.
struct Inbound<'a> {
    path: &'a str,
    host: Option<&'a str>,
    api_key: Option<&'a str>,
    user_agent: Option<&'a str>,
}

/// Health endpoints are public and exempt from rate limiting (liveness must
/// not depend on quota state), so the loop must not consume their tokens.
fn is_health_path(path: &str) -> bool {
    path == "/health" || path == "/healthz"
}

/// True when `path` belongs to a protected service namespace, using a path
/// or query delimiter boundary (so `/rest/v1x` is not treated as `/rest/v1`).
fn is_protected_path(path: &str) -> bool {
    PROTECTED_SERVICE_BASES.iter().any(|base| {
        path.strip_prefix(base).is_some_and(|rest| {
            rest.is_empty() || matches!(rest.as_bytes().first(), Some(b'/' | b'?' | b'#'))
        })
    })
}

fn unix_time_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(u64::MAX)
}

/// Decide status + body for a request. Health is public (infrastructure
/// endpoint, no key semantics) and exempt from rate limiting (liveness must
/// not depend on quota state). Protected service routes require host-bound
/// key verification and fail closed: a malformed key is 400
/// `gateway.invalid_key`; missing, unknown, wrong-tenant, revoked, expired,
/// wrong-kind, or browser-guarded keys are uniform 401
/// `auth.invalid_credentials`. Unknown routes stay 404; existing non-service
/// paths keep the scaffold key-shape/browser checks. Denied callers get 429
/// with a `Retry-After` hint (docs/standards/CODING_STANDARDS.md §5). The key
/// itself is never echoed. Pure: fully unit-testable without sockets.
fn route_request(
    inbound: Inbound<'_>,
    rate_ok: bool,
    request_id: &str,
    auth: &GatewayAuth,
    now_ms: u64,
) -> (&'static str, String, Option<u64>) {
    use kestrel_common::keys::{guard_secret_key, parse_api_key};
    let Inbound {
        path,
        host,
        api_key,
        user_agent,
    } = inbound;
    if is_health_path(path) {
        return ("200 OK", health_body(request_id), None);
    }
    if !rate_ok {
        // Static one-second hint for the scaffold; computed from bucket
        // state once metering exists.
        return (
            "429 Too Many Requests",
            rate_limited_body(request_id),
            Some(1),
        );
    }
    if is_protected_path(path) {
        return match auth.verify(api_key, host, user_agent, now_ms) {
            // Authentication succeeded; upstream proxying is the next slice.
            Ok(_) => ("404 Not Found", not_found_body(request_id), None),
            Err(KeyAuthError::MalformedKey) => {
                ("400 Bad Request", invalid_key_body(request_id), None)
            }
            Err(KeyAuthError::InvalidCredentials) => {
                ("401 Unauthorized", unauthorized_body(request_id), None)
            }
        };
    }
    match api_key {
        Some(key) => match parse_api_key(key) {
            Ok(kind) => match guard_secret_key(kind, user_agent.unwrap_or("")) {
                Ok(()) => ("404 Not Found", not_found_body(request_id), None),
                Err(_) => ("401 Unauthorized", unauthorized_body(request_id), None),
            },
            Err(_) => ("400 Bad Request", invalid_key_body(request_id), None),
        },
        None => ("404 Not Found", not_found_body(request_id), None),
    }
}

/// Render the full HTTP response. `retry_after` emits `Retry-After` (seconds)
/// exactly when present, so 429s always carry it and nothing else does.
/// Pure: fully unit-testable without sockets.
fn response_text(status: &str, body: &str, request_id: &str, retry_after: Option<u64>) -> String {
    let mut headers = format!(
        "HTTP/1.1 {status}\r\ncontent-type: application/json\r\n{REQUEST_ID_HEADER}: {request_id}\r\ncontent-length: {}",
        body.len()
    );
    if let Some(seconds) = retry_after {
        headers.push_str(&format!("\r\nretry-after: {seconds}"));
    }
    headers.push_str("\r\nconnection: close\r\n\r\n");
    headers.push_str(body);
    headers
}

fn main() {
    let addr = std::env::var("KESTREL_BIND").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
    let listener = TcpListener::bind(&addr).expect("bind gateway addr");
    println!("kestrel-gateway listening on {addr}");
    // Scaffold limits: 100-request bursts at 10 rps per peer IP. Tuned by
    // load validation later (SRS §12); strict until then (fail closed).
    let limits = limits::LimitConfig::new(100, 10).expect("scaffold limits valid");
    let mut limiter = limits::Limiter::new(limits);
    let auth = GatewayAuth::from_env();
    for stream in listener.incoming() {
        let mut stream = match stream {
            Ok(s) => s,
            Err(_) => continue,
        };
        // A failed connection never takes down the loop (fail closed).
        let _ = handle_stream(&mut stream, &mut limiter, &auth, READ_TIMEOUT);
    }
}

/// How long a client has in total to send a complete request head before
/// the connection is closed (slowloris protection, SEC-CODE-07). The budget
/// is per request, not per read, so a trickle of bytes cannot extend it.
/// Scaffold value; tuned by load validation later (SRS §12).
const READ_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// How long a stalled client gets for us to write the response before the
/// connection is closed (slow-consumer protection, SEC-CODE-07). Same
/// scaffold value as [`READ_TIMEOUT`].
const WRITE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// Hard cap on accumulated request-head bytes per request (SEC-CODE-07).
/// A buffer filled without a header terminator means the headers alone
/// exceed the cap → 413 `gateway.payload_too_large` (fail closed, no
/// truncation guessing). Fragmented reads are accumulated under one total
/// deadline; a partial head followed by EOF is dropped without a response.
const MAX_REQUEST_BYTES: usize = 8192;

/// True when `buf` holds the end of the HTTP headers (`\r\n\r\n` or bare
/// `\n\n`). Byte-level on purpose: runs before any UTF-8 decoding, so
/// hostile bytes cannot confuse it. Pure: fully unit-testable.
fn is_headers_complete(buf: &[u8]) -> bool {
    buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.windows(2).any(|w| w == b"\n\n")
}

/// Serve one connection: bounded head read → route → respond → write.
/// Reads accumulate across TCP segments until the header terminator arrives,
/// EOF/timeout, or the cap is reached; only complete heads are parsed.
/// Returns the I/O outcome so tests (and future metrics) can observe it.
/// A `Ok(())` with zero bytes read (or EOF before a complete head) means the
/// client went away; the loop simply moves on (fail closed, never a panic,
/// never a bypass).
fn handle_stream(
    stream: &mut std::net::TcpStream,
    limiter: &mut limits::Limiter,
    auth: &GatewayAuth,
    read_timeout: std::time::Duration,
) -> std::io::Result<()> {
    let deadline = std::time::Instant::now()
        .checked_add(read_timeout)
        .ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "read timeout too large")
        })?;
    stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
    let mut buf = [0u8; MAX_REQUEST_BYTES];
    let mut filled = 0usize;
    loop {
        if is_headers_complete(&buf[..filled]) || filled == MAX_REQUEST_BYTES {
            break;
        }
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "request head read timed out",
            ));
        }
        stream.set_read_timeout(Some(remaining))?;
        let n = stream.read(&mut buf[filled..])?;
        if n == 0 {
            return Ok(());
        }
        filled += n;
    }
    let req = String::from_utf8_lossy(&buf[..filled]);
    let request_id = new_request_id();
    // Cap reached with no header terminator: reject explicitly (413) instead
    // of parsing a truncated prefix.
    if filled == MAX_REQUEST_BYTES && !is_headers_complete(&buf[..filled]) {
        let body = payload_too_large_body(&request_id);
        let resp = response_text("413 Payload Too Large", &body, &request_id, None);
        return stream.write_all(resp.as_bytes());
    }
    // Malformed request lines fail closed before routing, keys, or limits:
    // no method smuggling past health, no version confusion downstream.
    let Some((_method, path)) = parse_request_line(&req) else {
        let body = bad_request_body(&request_id);
        let resp = response_text("400 Bad Request", &body, &request_id, None);
        return stream.write_all(resp.as_bytes());
    };
    let host = header_value(&req, "host");
    let api_key = header_value(&req, "apikey");
    let user_agent = header_value(&req, "user-agent");
    // Health is exempt without touching the limiter; other callers consume
    // one token. Peer addresses that cannot be read share one fallback
    // bucket: still bounded, never a bypass, never a global outage.
    let rate_ok = if is_health_path(path) {
        true
    } else {
        let peer = stream
            .peer_addr()
            .map(|addr| addr.ip().to_string())
            .unwrap_or_else(|_| "unknown-peer".to_string());
        limiter.check(&peer, std::time::Instant::now())
    };
    let (status, body, retry_after) = route_request(
        Inbound {
            path,
            host,
            api_key,
            user_agent,
        },
        rate_ok,
        &request_id,
        auth,
        unix_time_ms(),
    );
    let resp = response_text(status, &body, &request_id, retry_after);
    stream.write_all(resp.as_bytes())
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;
    use kestrel_common::keys::ApiKeyKind;
    use kestrel_gateway::auth::{hash_api_key, KeyState};

    const API_DOMAIN: &str = "api.example.com";
    const PROJECT_REF: &str = "abcdefghij1234567890";
    const OTHER_REF: &str = "zyxwvutsrq0987654321";
    const PUBLISHABLE: &str = "sb_publishable_0123456789abcdefghijklmnopqrstuv";
    const SECRET: &str = "sb_secret_ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvu";

    fn empty_auth() -> GatewayAuth {
        GatewayAuth {
            keys: KeyCache::new(16).expect("test cache capacity"),
            api_domain: API_DOMAIN.to_owned(),
        }
    }

    fn auth_with(entries: &[(&str, &str, ApiKeyKind, KeyState)]) -> GatewayAuth {
        let mut auth = empty_auth();
        for (token, project_ref, kind, state) in entries {
            let digest = hash_api_key(token).expect("test key hash");
            auth.keys
                .insert(&digest, project_ref, *kind, *state)
                .expect("valid test key cache entry");
        }
        auth
    }

    fn default_auth() -> GatewayAuth {
        auth_with(&[
            (
                PUBLISHABLE,
                PROJECT_REF,
                ApiKeyKind::Publishable,
                KeyState::Active,
            ),
            (SECRET, PROJECT_REF, ApiKeyKind::Secret, KeyState::Active),
        ])
    }

    fn project_host(project_ref: &str) -> String {
        format!("{project_ref}.{API_DOMAIN}")
    }

    fn inbound<'a>(
        path: &'a str,
        host: Option<&'a str>,
        api_key: Option<&'a str>,
        user_agent: Option<&'a str>,
    ) -> Inbound<'a> {
        Inbound {
            path,
            host,
            api_key,
            user_agent,
        }
    }

    fn respond(
        path: &str,
        api_key: Option<&str>,
        user_agent: Option<&str>,
        rate_ok: bool,
        request_id: &str,
    ) -> (&'static str, String, Option<u64>) {
        let auth = empty_auth();
        route_request(
            inbound(path, Some("host"), api_key, user_agent),
            rate_ok,
            request_id,
            &auth,
            0,
        )
    }

    #[test]
    fn p1_e01__health_body_carries_request_id() {
        let b = health_body("req_abc123");
        assert!(b.contains("req_abc123"), "{b}");
    }

    #[test]
    fn srs_11_4__unknown_route_is_structured_error() {
        let b = not_found_body("req_x");
        assert!(b.contains("gateway.not_found"), "{b}");
        assert!(b.contains("req_x"), "{b}");
    }

    #[test]
    fn fr_api_013__header_extraction_is_case_insensitive_and_trimmed() {
        let raw = "GET /x HTTP/1.1\r\nHost: h\r\nAPIKEY: sb_secret_a1\r\nX-O: v: w\r\n\r\n";
        assert_eq!(header_value(raw, "apikey"), Some("sb_secret_a1"));
        assert_eq!(header_value(raw, "APIKEY"), Some("sb_secret_a1"));
        assert_eq!(header_value(raw, "x-o"), Some("v: w"));
        assert_eq!(header_value(raw, "missing"), None);
        // Stops at the blank line: body text is never parsed as headers.
        let with_body = "GET /x HTTP/1.1\r\nHost: h\r\n\r\napikey: sb_secret_smuggled";
        assert_eq!(header_value(with_body, "apikey"), None);
    }

    #[test]
    fn fr_api_013__respond_matrix_health_404_malformed_key() {
        let (status, body, retry_after) = respond("/health", None, None, true, "req_1");
        assert_eq!(status, "200 OK");
        assert!(body.contains("req_1"), "{body}");
        assert_eq!(retry_after, None);

        let (status, body, _) = respond("/v1/nope", None, None, true, "req_2");
        assert_eq!(status, "404 Not Found");
        assert!(body.contains("gateway.not_found"), "{body}");

        let (status, body, _) = respond(
            "/v1/nope",
            Some("sb_publishable_ok123"),
            None,
            true,
            "req_3",
        );
        assert_eq!(status, "404 Not Found");
        assert!(body.contains("gateway.not_found"), "{body}");

        let (status, body, _) = respond("/v1/nope", Some("bearer junk"), None, true, "req_4");
        assert_eq!(status, "400 Bad Request");
        assert!(body.contains("gateway.invalid_key"), "{body}");
        assert!(body.contains("req_4"), "{body}");
        assert!(!body.contains("bearer junk"), "{body}");
    }

    #[test]
    fn fr_api_007__secret_from_browser_rejected_401_defence_in_depth() {
        let chrome = Some("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0");
        let curl = Some("curl/8.0.1");
        let secret = Some("sb_secret_serverkey123");

        let (status, body, _) = respond("/v1/nope", secret, chrome, true, "req_b1");
        assert_eq!(status, "401 Unauthorized");
        assert!(body.contains("auth.invalid_credentials"), "{body}");
        assert!(body.contains("req_b1"), "{body}");
        assert!(!body.contains("sb_secret_serverkey123"), "{body}");

        // Same secret over a non-browser client: no key semantics yet → 404.
        let (status, _, _) = respond("/v1/nope", secret, curl, true, "req_b2");
        assert_eq!(status, "404 Not Found");

        // Publishable keys are unaffected by the browser guard.
        let (status, _, _) = respond(
            "/v1/nope",
            Some("sb_publishable_web123"),
            chrome,
            true,
            "req_b3",
        );
        assert_eq!(status, "404 Not Found");

        // Health stays public even for browser-looking secret callers.
        let (status, _, _) = respond("/health", secret, chrome, true, "req_b4");
        assert_eq!(status, "200 OK");
    }

    #[test]
    fn sec_code_07__denied_callers_get_429_with_retry_after() {
        let (status, body, retry_after) = respond(
            "/v1/nope",
            Some("sb_publishable_ok123"),
            None,
            false,
            "req_rl",
        );
        assert_eq!(status, "429 Too Many Requests");
        assert!(body.contains("gateway.rate_limited"), "{body}");
        assert!(body.contains("\"retryable\":true"), "{body}");
        assert!(body.contains("req_rl"), "{body}");
        assert_eq!(retry_after, Some(1));

        // Health is exempt: liveness must not depend on quota state.
        let (status, _, retry_after) = respond("/health", None, None, false, "req_h");
        assert_eq!(status, "200 OK");
        assert_eq!(retry_after, None);
    }

    #[test]
    fn srs_11_4__response_text_carries_retry_after_only_on_429() {
        let ok = response_text("200 OK", "{}", "req_1", None);
        assert!(ok.contains("x-request-id: req_1"), "{ok}");
        assert!(!ok.contains("retry-after"), "{ok}");

        let limited = response_text("429 Too Many Requests", "{}", "req_2", Some(1));
        assert!(limited.contains("retry-after: 1"), "{limited}");
        assert!(limited.contains("x-request-id: req_2"), "{limited}");
    }

    fn test_limiter() -> limits::Limiter {
        limits::Limiter::new(limits::LimitConfig::new(100, 10).expect("test limits valid"))
    }

    fn loopback_pair() -> (std::net::TcpStream, std::net::TcpStream) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback for test");
        let addr = listener.local_addr().expect("loopback addr");
        let client = std::net::TcpStream::connect(addr).expect("connect loopback");
        let (server, _) = listener.accept().expect("accept loopback");
        (client, server)
    }

    #[test]
    fn sec_code_07__health_loopback_serves_200_with_request_id() {
        use std::io::{Read, Write};
        let (mut client, mut server) = loopback_pair();
        client
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .expect("client timeout");
        client
            .write_all(b"GET /health HTTP/1.1\r\nHost: h\r\n\r\n")
            .expect("client write");
        let mut limiter = test_limiter();
        let auth = empty_auth();
        handle_stream(&mut server, &mut limiter, &auth, READ_TIMEOUT).expect("serve health");
        // Production closes the connection after each response
        // (`connection: close`: the accept-loop drops `stream`). Drop the
        // server side here so the client's `read_to_end` sees EOF instead
        // of blocking until its read timeout.
        drop(server);
        let mut resp = Vec::new();
        client.read_to_end(&mut resp).expect("client read");
        let text = String::from_utf8_lossy(&resp);
        assert!(text.contains("200 OK"), "{text}");
        assert!(text.contains("x-request-id: req_"), "{text}");
        assert!(text.contains("\"status\":\"ok\""), "{text}");
    }

    #[test]
    fn sec_code_07__client_gone_away_returns_ok_without_response() {
        let (client, mut server) = loopback_pair();
        // Graceful FIN (not RST): `shutdown(Write)` sends FIN with no data,
        // so the server's `read` deterministically returns 0 bytes on every
        // platform. A bare `drop` may surface as RST/EconnReset on Windows.
        client
            .shutdown(std::net::Shutdown::Write)
            .expect("client shutdown write");
        drop(client);
        let mut limiter = test_limiter();
        let auth = empty_auth();
        // Zero-byte read: not an error, no panic, no response attempted —
        // the loop just moves on.
        handle_stream(&mut server, &mut limiter, &auth, READ_TIMEOUT).expect("gone away is Ok");
    }

    #[test]
    fn sec_code_07__slow_client_hits_read_timeout_fail_closed() {
        let (_client, mut server) = loopback_pair();
        // Client sends nothing: the server must stop waiting (slowloris
        // protection) instead of holding the connection forever.
        let mut limiter = test_limiter();
        let auth = empty_auth();
        let start = std::time::Instant::now();
        let outcome = handle_stream(
            &mut server,
            &mut limiter,
            &auth,
            std::time::Duration::from_millis(100),
        );
        assert!(outcome.is_err(), "expected timeout error, got {outcome:?}");
        assert!(
            start.elapsed() < std::time::Duration::from_secs(5),
            "timed out too slowly: {:?}",
            start.elapsed()
        );
    }

    #[test]
    fn fr_api_001__request_line_gate_matrix() {
        assert_eq!(
            parse_request_line("GET /health HTTP/1.1\r\nHost: h\r\n\r\n"),
            Some(("GET", "/health"))
        );
        assert_eq!(
            parse_request_line("POST /v1/x HTTP/1.0\r\n\r\n"),
            Some(("POST", "/v1/x"))
        );
        for bad in [
            "",
            "\r\n",
            "GET",
            "GET /health",
            "GET /health HTTP/1.1 extra",
            "FOO /health HTTP/1.1",
            "get /health HTTP/1.1",
            "GET /health HTTP/2.0",
            "GET /health HTTP/1.2",
            "GET /health fish",
            " /health HTTP/1.1",
        ] {
            assert_eq!(parse_request_line(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn srs_11_4__bad_request_body_is_structured() {
        let body = bad_request_body("req_bad");
        assert!(body.contains("gateway.bad_request"), "{body}");
        assert!(body.contains("req_bad"), "{body}");
        assert!(body.contains("\"retryable\":false"), "{body}");
    }

    /// Full round trip for one raw request with caller-owned limiter/auth.
    fn roundtrip_with_limiter(
        raw: &[u8],
        limiter: &mut limits::Limiter,
        auth: &GatewayAuth,
    ) -> String {
        use std::io::{Read, Write};
        let (mut client, mut server) = loopback_pair();
        client
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .expect("client timeout");
        client.write_all(raw).expect("client write");
        handle_stream(&mut server, limiter, auth, READ_TIMEOUT).expect("serve");
        drop(server);
        let mut resp = Vec::new();
        client.read_to_end(&mut resp).expect("client read");
        String::from_utf8_lossy(&resp).into_owned()
    }

    /// Full round trip for one raw request with an injectable key cache.
    fn roundtrip_with_auth(raw: &[u8], auth: &GatewayAuth) -> String {
        let mut limiter = test_limiter();
        roundtrip_with_limiter(raw, &mut limiter, auth)
    }

    /// Full round trip for one raw request: write, serve, close, read.
    fn roundtrip(raw: &[u8]) -> String {
        let auth = empty_auth();
        roundtrip_with_auth(raw, &auth)
    }

    #[test]
    fn sec_code_01__method_smuggling_cannot_reach_health() {
        // `FOO /health` is not HTTP-shaped: 400 before routing, keys, limits.
        let text = roundtrip(b"FOO /health HTTP/1.1\r\nHost: h\r\n\r\n");
        assert!(text.contains("400 Bad Request"), "{text}");
        assert!(text.contains("gateway.bad_request"), "{text}");
        // Unsupported version: same fail-closed outcome.
        let text = roundtrip(b"GET /health HTTP/2.0\r\nHost: h\r\n\r\n");
        assert!(text.contains("400 Bad Request"), "{text}");
        assert!(text.contains("gateway.bad_request"), "{text}");
        // Listed methods route exactly as before (health stays public).
        let text = roundtrip(b"POST /health HTTP/1.1\r\nHost: h\r\n\r\n");
        assert!(text.contains("200 OK"), "{text}");
        assert!(text.contains("\"status\":\"ok\""), "{text}");
    }

    #[test]
    fn sec_code_07__header_terminator_matrix() {
        assert!(is_headers_complete(b"GET / HTTP/1.1\r\n\r\n"));
        assert!(is_headers_complete(b"GET / HTTP/1.1\n\n"));
        assert!(is_headers_complete(
            b"GET / HTTP/1.1\r\nHost: h\r\n\r\nbody bytes"
        ));
        assert!(!is_headers_complete(b""));
        assert!(!is_headers_complete(b"GET / HTTP/1.1\r\nHost: h\r\n"));
        assert!(!is_headers_complete(b"GET / HTTP/1.1\nHost: h\n"));
        // A lone CR pair or LF pair split across reads is NOT complete.
        assert!(!is_headers_complete(b"GET / HTTP/1.1\r\n\r"));
    }

    #[test]
    fn srs_11_4__payload_too_large_body_is_structured() {
        let body = payload_too_large_body("req_big");
        assert!(body.contains("gateway.payload_too_large"), "{body}");
        assert!(body.contains("req_big"), "{body}");
        assert!(body.contains("\"retryable\":false"), "{body}");
    }

    #[test]
    fn sec_code_07__full_buffer_without_terminator_is_413() {
        // 8 KiB of header bytes with no blank line: headers alone exceed
        // the cap. Fail closed with 413, never parse the truncated prefix.
        let flood = vec![b'A'; MAX_REQUEST_BYTES];
        let text = roundtrip(&flood);
        assert!(text.contains("413 Payload Too Large"), "{text}");
        assert!(text.contains("gateway.payload_too_large"), "{text}");
    }

    #[test]
    fn sec_code_07__fragmented_request_head_is_accumulated_until_terminator() {
        use std::io::{Read, Write};
        let (mut client, mut server) = loopback_pair();
        client
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .expect("client timeout");
        // Send the first fragment before serving so the first read sees a
        // partial request line; the rest arrives while the server is reading.
        client.write_all(b"GET /he").expect("first fragment");
        client.flush().expect("client flush");
        let writer = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(40));
            client
                .write_all(b"alth HTTP/1.1\r\nHost: h\r\n\r\n")
                .expect("second fragment");
            let mut resp = Vec::new();
            client.read_to_end(&mut resp).expect("client read");
            resp
        });
        let mut limiter = test_limiter();
        let auth = empty_auth();
        handle_stream(&mut server, &mut limiter, &auth, READ_TIMEOUT)
            .expect("serve fragmented head");
        drop(server);
        let resp = writer.join().expect("writer join");
        let text = String::from_utf8_lossy(&resp);
        assert!(text.contains("200 OK"), "{text}");
        assert!(text.contains("\"status\":\"ok\""), "{text}");
    }

    #[test]
    fn sec_code_07__partial_head_then_eof_is_dropped_without_response() {
        use std::io::Write;
        let (mut client, mut server) = loopback_pair();
        client
            .write_all(b"GET /health HTTP/1.1\r\nHost: h\r\n")
            .expect("partial head");
        client
            .shutdown(std::net::Shutdown::Write)
            .expect("client shutdown write");
        let mut limiter = test_limiter();
        let auth = empty_auth();
        let outcome = handle_stream(&mut server, &mut limiter, &auth, READ_TIMEOUT);
        assert!(
            outcome.is_ok(),
            "partial EOF should end quietly: {outcome:?}"
        );
    }

    #[test]
    fn sec_code_07__fragmented_trickle_shares_one_total_deadline() {
        use std::io::Write;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let (mut client, mut server) = loopback_pair();
        let done = Arc::new(AtomicBool::new(false));
        let writer_done = Arc::clone(&done);
        let writer = std::thread::spawn(move || {
            for byte in b"GET /health HTTP/1.1\r\n" {
                if client.write_all(&[*byte]).is_err() {
                    break;
                }
                let _ = client.flush();
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
            writer_done.store(true, Ordering::SeqCst);
        });
        let mut limiter = test_limiter();
        let auth = empty_auth();
        let outcome = handle_stream(
            &mut server,
            &mut limiter,
            &auth,
            std::time::Duration::from_millis(120),
        );
        assert!(outcome.is_err(), "trickle must time out: {outcome:?}");
        assert!(
            !done.load(Ordering::SeqCst),
            "total deadline must not reset on each fragment"
        );
        drop(server);
        let _ = writer.join();
    }

    #[test]
    fn fr_api_001__protected_service_prefix_matrix() {
        for protected in [
            "/rest/v1",
            "/rest/v1/",
            "/rest/v1/todos",
            "/rest/v1?select=*",
            "/graphql/v1",
            "/auth/v1/token",
            "/storage/v1/object",
            "/realtime/v1",
            "/functions/v1/hello",
            "/search/v1",
            "/mail/v1/send",
            "/kv/v1/item",
        ] {
            assert!(is_protected_path(protected), "{protected}");
        }
        for open in [
            "/",
            "/health",
            "/healthz",
            "/rest",
            "/rest/v1x",
            "/rest/v1-x",
            "/rest/v10/todos",
            "/REST/v1/todos",
            "/v1/nope",
        ] {
            assert!(!is_protected_path(open), "{open}");
        }
    }

    #[test]
    fn fr_api_004__protected_route_direct_bypass_and_wrong_tenant_fail_closed() {
        let auth = default_auth();
        let host = project_host(PROJECT_REF);
        let other_host = project_host(OTHER_REF);
        let path = "/rest/v1/todos";
        let curl = Some("curl/8.0.1");
        let browser = Some("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0");

        let cases: [(Inbound<'_>, &str, &str, &str); 8] = [
            (
                inbound(path, Some(&host), None, curl),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_missing",
            ),
            (
                inbound(path, Some(&host), Some("bearer junk"), curl),
                "400 Bad Request",
                "gateway.invalid_key",
                "req_malformed",
            ),
            (
                inbound(
                    path,
                    Some(&host),
                    Some("sb_publishable_unknown_valid_shape"),
                    curl,
                ),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_unknown",
            ),
            (
                inbound(path, Some(&host), Some(SECRET), browser),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_browser",
            ),
            (
                inbound(path, Some(&other_host), Some(PUBLISHABLE), curl),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_wrong_tenant",
            ),
            (
                inbound(path, Some(&other_host), Some(SECRET), curl),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_wrong_tenant_secret",
            ),
            (
                inbound(path, None, Some(PUBLISHABLE), curl),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_missing_host",
            ),
            (
                inbound(
                    path,
                    Some("abcdefghij1234567890.api.example.com.evil"),
                    Some(PUBLISHABLE),
                    curl,
                ),
                "401 Unauthorized",
                "auth.invalid_credentials",
                "req_alias",
            ),
        ];

        for (request, expected_status, expected_code, request_id) in cases {
            let (status, body, retry_after) = route_request(request, true, request_id, &auth, 0);
            assert_eq!(status, expected_status, "{request_id}: {body}");
            assert!(body.contains(expected_code), "{request_id}: {body}");
            assert!(body.contains(request_id), "{request_id}: {body}");
            assert_eq!(retry_after, None);
            assert!(!body.contains(PUBLISHABLE), "{request_id}: {body}");
            assert!(!body.contains(SECRET), "{request_id}: {body}");
        }

        let (status, body, retry_after) = route_request(
            inbound(path, Some(&host), Some(PUBLISHABLE), curl),
            true,
            "req_valid_publishable",
            &auth,
            0,
        );
        assert_eq!(status, "404 Not Found");
        assert!(body.contains("gateway.not_found"), "{body}");
        assert_eq!(retry_after, None);

        let (status, body, _) = route_request(
            inbound(path, Some(&host), Some(SECRET), curl),
            true,
            "req_valid_secret",
            &auth,
            0,
        );
        assert_eq!(status, "404 Not Found");
        assert!(body.contains("gateway.not_found"), "{body}");

        let empty = empty_auth();
        let (status, body, _) = route_request(
            inbound(path, Some(&host), Some(PUBLISHABLE), curl),
            true,
            "req_empty_cache",
            &empty,
            0,
        );
        assert_eq!(status, "401 Unauthorized");
        assert!(body.contains("auth.invalid_credentials"), "{body}");
    }

    #[test]
    fn fr_api_007__protected_route_enforces_revocation_grace_and_dns_host_binding() {
        let curl = Some("curl/8.0.1");
        let path = "/rest/v1/todos";
        let host = project_host(PROJECT_REF);
        let upper_port_host = format!(
            "{}.{}:443",
            PROJECT_REF.to_ascii_uppercase(),
            API_DOMAIN.to_ascii_uppercase()
        );

        let active = auth_with(&[(SECRET, PROJECT_REF, ApiKeyKind::Secret, KeyState::Active)]);
        let (status, _, _) = route_request(
            inbound(path, Some(&upper_port_host), Some(SECRET), curl),
            true,
            "req_dns",
            &active,
            0,
        );
        assert_eq!(status, "404 Not Found");

        let revoking = auth_with(&[(
            SECRET,
            PROJECT_REF,
            ApiKeyKind::Secret,
            KeyState::Retiring {
                grace_until_ms: 1_000,
            },
        )]);
        let (status, _, _) = route_request(
            inbound(path, Some(&host), Some(SECRET), curl),
            true,
            "req_grace_ok",
            &revoking,
            1_000,
        );
        assert_eq!(status, "404 Not Found");
        let (status, body, _) = route_request(
            inbound(path, Some(&host), Some(SECRET), curl),
            true,
            "req_grace_expired",
            &revoking,
            1_001,
        );
        assert_eq!(status, "401 Unauthorized");
        assert!(body.contains("auth.invalid_credentials"), "{body}");
        assert!(!body.contains(SECRET), "{body}");

        let revoked = auth_with(&[(
            PUBLISHABLE,
            PROJECT_REF,
            ApiKeyKind::Publishable,
            KeyState::Revoked,
        )]);
        let (status, body, _) = route_request(
            inbound(path, Some(&host), Some(PUBLISHABLE), curl),
            true,
            "req_revoked",
            &revoked,
            0,
        );
        assert_eq!(status, "401 Unauthorized");
        assert!(body.contains("auth.invalid_credentials"), "{body}");
    }

    #[test]
    fn fr_api_004__rate_limit_precedes_protected_auth_but_not_health() {
        let auth = default_auth();
        let host = project_host(PROJECT_REF);
        let (status, body, retry_after) = route_request(
            inbound("/rest/v1/todos", Some(&host), Some(PUBLISHABLE), None),
            false,
            "req_limited",
            &auth,
            0,
        );
        assert_eq!(status, "429 Too Many Requests");
        assert!(body.contains("gateway.rate_limited"), "{body}");
        assert_eq!(retry_after, Some(1));

        let (status, _, retry_after) = route_request(
            inbound("/health", None, None, None),
            false,
            "req_health",
            &auth,
            0,
        );
        assert_eq!(status, "200 OK");
        assert_eq!(retry_after, None);
    }

    #[test]
    fn sec_code_07__health_requests_do_not_consume_rate_limit_tokens() {
        // Capacity 1: if any health request touched the limiter, the first
        // non-health request would be denied instead of reaching routing.
        let auth = empty_auth();
        let mut limiter =
            limits::Limiter::new(limits::LimitConfig::new(1, 1).expect("test limit config"));
        for raw in [
            b"GET /health HTTP/1.1\r\nHost: h\r\n\r\n".as_slice(),
            b"GET /healthz HTTP/1.1\r\nHost: h\r\n\r\n".as_slice(),
        ] {
            let text = roundtrip_with_limiter(raw, &mut limiter, &auth);
            assert!(text.contains("200 OK"), "{text}");
        }
        let text = roundtrip_with_limiter(
            b"GET /v1/nope HTTP/1.1\r\nHost: h\r\n\r\n",
            &mut limiter,
            &auth,
        );
        assert!(text.contains("404 Not Found"), "{text}");
        assert!(text.contains("gateway.not_found"), "{text}");
    }

    #[test]
    fn fr_api_004__http_loopback_protected_route_binds_host_and_key() {
        let auth = default_auth();
        let host = project_host(PROJECT_REF);
        let other_host = project_host(OTHER_REF);

        let valid = format!(
            "GET /rest/v1/todos HTTP/1.1\r\nHost: {host}\r\napikey: {PUBLISHABLE}\r\nUser-Agent: curl/8.0.1\r\n\r\n"
        );
        let text = roundtrip_with_auth(valid.as_bytes(), &auth);
        assert!(text.contains("404 Not Found"), "{text}");
        assert!(text.contains("gateway.not_found"), "{text}");
        assert!(!text.contains(PUBLISHABLE), "{text}");

        let missing_key = format!("GET /rest/v1/todos HTTP/1.1\r\nHost: {host}\r\n\r\n");
        let text = roundtrip_with_auth(missing_key.as_bytes(), &auth);
        assert!(text.contains("401 Unauthorized"), "{text}");
        assert!(text.contains("auth.invalid_credentials"), "{text}");

        let wrong_tenant = format!(
            "GET /rest/v1/todos HTTP/1.1\r\nHost: {other_host}\r\napikey: {PUBLISHABLE}\r\nUser-Agent: curl/8.0.1\r\n\r\n"
        );
        let text = roundtrip_with_auth(wrong_tenant.as_bytes(), &auth);
        assert!(text.contains("401 Unauthorized"), "{text}");
        assert!(text.contains("auth.invalid_credentials"), "{text}");
        assert!(!text.contains(PUBLISHABLE), "{text}");

        let malformed_line =
            format!("FOO /rest/v1/todos HTTP/1.1\r\nHost: {host}\r\napikey: {PUBLISHABLE}\r\n\r\n");
        let text = roundtrip_with_auth(malformed_line.as_bytes(), &auth);
        assert!(text.contains("400 Bad Request"), "{text}");
        assert!(text.contains("gateway.bad_request"), "{text}");
    }
}
