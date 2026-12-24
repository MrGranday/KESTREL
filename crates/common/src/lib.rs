#![forbid(unsafe_code)]
//! `kestrel-common` — cross-cutting code only (errors, config, telemetry, ids,
//! redaction, limits, keys). No business logic per docs/standards/CODING_STANDARDS.md §2.
//!
//! Design notes (SRS §11.4, docs/architecture/ARCHITECTURE.md §9):
//! - Error shape: `{ error: { code, message, request_id, retryable } }`
//! - IDs: UUID v7 for entities; project ref = 20-char lowercase alphanumeric.
//! - Secrets: never `Display`/`Debug` the value; see `redaction` module.
//! - API keys: opaque prefixed strings; classification in `keys` (SRS §19.2).
//! - No external dependencies at bootstrap (supply-chain minimal, SEC-SC-01).

pub mod config;
pub mod error;
pub mod ids;
pub mod keys;
pub mod limits;
pub mod redaction;
pub mod telemetry;
