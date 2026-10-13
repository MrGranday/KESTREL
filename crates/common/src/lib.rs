#![forbid(unsafe_code)]
//! `kestrel-common` — cross-cutting code only (errors, config, telemetry, ids,
//! redaction, limits). No business logic per CODING_STANDARDS.md §2.
//!
//! Design notes (SRS §11.4, ARCHITECTURE.md §9):
//! - Error shape: `{ error: { code, message, request_id, retryable } }`
//! - IDs: UUID v7 for entities; project ref = 20-char lowercase alphanumeric.
//! - Secrets: never `Display`/`Debug` the value; see `redaction` module.
//! - No external dependencies at bootstrap (supply-chain minimal, SEC-SC-01).

pub mod config;
pub mod error;
pub mod ids;
pub mod limits;
pub mod redaction;
pub mod telemetry;
