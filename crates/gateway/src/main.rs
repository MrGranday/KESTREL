#![forbid(unsafe_code)]
//! Gateway stub — P1-E01-T01 (SRS §16.3 weeks 4–5).
//! Only serves `/health` with `x-request-id`. No routing, no auth, no proxying
//! yet — those arrive in P1-E02+. Fail-closed: unknown routes → 404 structured
//! error (SRS §11.4). Std-only HTTP (no new deps, SEC-SC-01).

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

fn main() {
    let addr = std::env::var("KESTREL_BIND").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
    let listener = TcpListener::bind(&addr).expect("bind gateway addr");
    println!("kestrel-gateway listening on {addr}");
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
        let (status, body) = if path == "/health" || path == "/healthz" {
            ("200 OK", health_body(&request_id))
        } else {
            ("404 Not Found", not_found_body(&request_id))
        };
        let resp = format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\n{REQUEST_ID_HEADER}: {request_id}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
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
}
