#![forbid(unsafe_code)]
//! Gateway stub — P1-E01-T01 (SRS §16.3 weeks 4–5), key checks + rate limits P1-E03-T01.
//! Serves `/health` with `x-request-id`. Unknown routes → 404 structured
//! error (SRS §11.4); a present-but-malformed `apikey` header → 400
//! `gateway.invalid_key` (FR-API-013, fail closed); over-limit callers →
//! 429 `gateway.rate_limited` with `Retry-After` (SEC-CODE-07). No proxying,
//! no JWT, no caps yet — those arrive in P1-E02+. Std-only HTTP (no new
//! deps, SEC-SC-01).

mod limits;

use kestrel_common::error::KestrelError;
use kestrel_common::telemetry::{new_request_id, REQUEST_ID_HEADER};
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

/// Decide status + body for a request. Health is public (infrastructure
/// endpoint, no key semantics) and exempt from rate limiting (liveness must
/// not depend on quota state). Unknown routes stay 404; a
/// present-but-malformed key fails closed with 400; a valid secret key from
/// a browser-looking context is rejected with 401 as defence in depth
/// (SRS §19.2 — documented non-boundary); denied callers get 429 with a
/// `Retry-After` hint (CODING_STANDARDS.md §5). The key itself is never
/// echoed. Pure: fully unit-testable without sockets.
fn respond(
    path: &str,
    api_key: Option<&str>,
    user_agent: Option<&str>,
    rate_ok: bool,
    request_id: &str,
) -> (&'static str, String, Option<u64>) {
    use kestrel_common::keys::{guard_secret_key, parse_api_key};
    if path == "/health" || path == "/healthz" {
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
    for stream in listener.incoming() {
        let mut stream = match stream {
            Ok(s) => s,
            Err(_) => continue,
        };
        let mut buf = [0u8; 8192];
        let n = stream.read(&mut buf).unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let path = req
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("/");
        let request_id = new_request_id();
        let api_key = header_value(&req, "apikey");
        let user_agent = header_value(&req, "user-agent");
        // Peer addresses that cannot be read share one fallback bucket:
        // still bounded, never a bypass, never a global outage.
        let peer = stream
            .peer_addr()
            .map(|addr| addr.ip().to_string())
            .unwrap_or_else(|_| "unknown-peer".to_string());
        let rate_ok = limiter.check(&peer, std::time::Instant::now());
        let (status, body, retry_after) = respond(path, api_key, user_agent, rate_ok, &request_id);
        let resp = response_text(status, &body, &request_id, retry_after);
        let _ = stream.write_all(resp.as_bytes());
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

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
}
