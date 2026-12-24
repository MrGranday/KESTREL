#![forbid(unsafe_code)]
//! Shared gateway building blocks.
//!
//! The binary (`src/main.rs`) is the edge-facing stub. Verification helpers live
//! in this library so route wiring and integration tests can consume them
//! without duplicating parsing or hashing rules.

pub mod auth;
pub mod context;
