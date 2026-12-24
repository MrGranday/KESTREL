#![forbid(unsafe_code)]
//! `kestrel-cli` library surface — the pure cores behind the `kestrel` binary.
//!
//! docs/standards/CODING_STANDARDS.md §1: the binary is a thin shell; testable logic lives in
//! pure modules. [`login`] (RFC 8628 device flow) is a pure state machine whose
//! network transport is not wired until the auth service lands (ADR-012), so it
//! is exposed here as library API rather than being inert dead code in the bin.

pub mod login;
