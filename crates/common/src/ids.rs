#![forbid(unsafe_code)]
//! IDs — docs/architecture/ARCHITECTURE.md §9, SRS §11.2.
//! - Entities: UUID v7 (time-ordered), serialized as lowercase hyphenated.
//! - Project public ref: 20-char lowercase alphanumeric `^[a-z0-9]{20}$`.
//!
//! Security: IDs are NOT secrets (SEC-CRYPTO-04). Uniqueness here comes from
//! wall-clock milliseconds + an atomic counter (no fake CSPRNG). Anything
//! requiring unpredictability (tokens, keys) must use the OS CSPRNG via the
//! secret-manager/KMS interface, never this module.

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// A UUID v7 value (time-ordered). Stored as 16 bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct UuidV7([u8; 16]);

impl UuidV7 {
    /// Generate a v7 ID from current time + counter. Not for security purposes.
    pub fn generate() -> Self {
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
        let mut b = [0u8; 16];
        b[0..6].copy_from_slice(&(ms & 0xFFFFFFFFFFFF).to_be_bytes()[2..8]);
        b[6] = 0x70 | ((counter >> 24) as u8 & 0x0F);
        b[7] = (counter >> 16) as u8;
        b[8] = 0x80 | ((counter >> 8) as u8 & 0x3F);
        b[9] = counter as u8;
        // Remaining 6 bytes: sub-millisecond / process-scoped randomness substitute.
        // Explicitly NOT cryptographic; uniqueness only.
        let pid = std::process::id();
        b[10..14].copy_from_slice(&pid.to_be_bytes());
        let extra = counter.wrapping_mul(0x9E37_79B9);
        b[14..16].copy_from_slice(&(extra as u16).to_be_bytes());
        // Version 7, variant 10xxxxxx.
        b[6] = (b[6] & 0x0F) | 0x70;
        b[8] = (b[8] & 0x3F) | 0x80;
        Self(b)
    }

    /// Parse a hyphenated lowercase UUID, enforcing version 7 + variant.
    pub fn parse(s: &str) -> Result<Self, &'static str> {
        let hex: String = s.chars().filter(|&c| c != '-').collect();
        if hex.len() != 32 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("invalid uuid format");
        }
        let mut b = [0u8; 16];
        for i in 0..16 {
            b[i] =
                u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).map_err(|_| "invalid uuid hex")?;
        }
        if b[6] >> 4 != 7 {
            return Err("not a uuid v7");
        }
        if b[8] >> 6 != 0b10 {
            return Err("invalid uuid variant");
        }
        Ok(Self(b))
    }

    /// Lowercase hyphenated representation.
    pub fn to_hyphenated(&self) -> String {
        let h: String = self.0.iter().map(|x| format!("{x:02x}")).collect();
        format!(
            "{}-{}-{}-{}-{}",
            &h[0..8],
            &h[8..12],
            &h[12..16],
            &h[16..20],
            &h[20..32]
        )
    }
}

/// Validate a project public ref per SRS §11.2 (`^[a-z0-9]{20}$`).
pub fn is_valid_project_ref(r: &str) -> bool {
    r.len() == 20
        && r.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn arch_09__uuid_v7_generates_parseable_versioned_ids() {
        let id = UuidV7::generate();
        let s = id.to_hyphenated();
        assert_eq!(s.len(), 36, "{s}");
        let back = UuidV7::parse(&s).expect("must parse own output");
        assert_eq!(back, id);
    }

    #[test]
    fn arch_09__uuid_parse_rejects_non_v7() {
        // v4 sample — must be rejected (version nibble 4).
        assert!(UuidV7::parse("550e8400-e29b-41d4-a716-446655440000").is_err());
        assert!(UuidV7::parse("not-a-uuid").is_err());
    }

    #[test]
    fn srs_11_2__project_ref_must_be_20_lower_alnum() {
        assert!(is_valid_project_ref("abcdefghij1234567890"));
        assert!(!is_valid_project_ref("ABCDEFghij1234567890")); // uppercase
        assert!(!is_valid_project_ref("short"));
        assert!(!is_valid_project_ref("abcdefghij1234567890!"));
    }

    // Cross-language contract: the SAME fixture drives the control-plane TS
    // ref parser (`services/control-plane/test/ref-contract.test.ts`), so the
    // two `^[a-z0-9]{20}$` rules cannot drift.
    const REF_CONTRACT: &str = include_str!("../../../packages/schemas/project-refs.txt");

    #[test]
    fn srs_11_2__shared_contract_fixture_project_ref() {
        fn expand(token: &str) -> String {
            match token {
                "<EMPTY>" => String::new(),
                "<SHORT>" => "a".repeat(19),
                "<LONG>" => "a".repeat(21),
                other => other.to_string(),
            }
        }
        let mut checked = 0;
        for line in REF_CONTRACT.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let fields: Vec<&str> = line.split('\t').collect();
            assert_eq!(fields.len(), 3, "{line:?}");
            assert_eq!(fields[0], "ref", "{line:?}");
            let input = expand(fields[1]);
            assert_eq!(
                is_valid_project_ref(&input),
                fields[2] == "ok",
                "input={input:?}"
            );
            checked += 1;
        }
        assert!(checked >= 12, "fixture missing project-ref cases");
    }
}
