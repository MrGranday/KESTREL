#![forbid(unsafe_code)]
//! Token-bucket rate limiting — P1-E03-T01, SEC-CODE-07.
//!
//! Pure with respect to an injected [`Instant`](std::time::Instant): no clock
//! reads, no sleeps, fully deterministic unit tests. Time is supplied by the
//! caller (the request loop passes `Instant::now()`).
//!
//! Deny-by-default when the bucket table is full (fail closed against
//! table-exhaustion floods; documented limitation — proper eviction arrives
//! with the metrics work). Buckets are keyed by caller identity string
//! (peer IP in the loop).

use std::collections::HashMap;
use std::time::Instant;

/// Hard cap on tracked identities (deny past this; see above).
pub const MAX_BUCKETS: usize = 10_000;
const MAX_TOKENS: u64 = 1_000_000;

/// Validated limiter configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LimitConfig {
    /// Burst size: tokens available to a fresh bucket.
    pub capacity: u64,
    /// Sustained rate: tokens added per second.
    pub refill_per_sec: u64,
}

impl LimitConfig {
    /// Validated constructor. Bounds keep `u64 as f64` conversions exact.
    pub fn new(capacity: u64, refill_per_sec: u64) -> Result<Self, &'static str> {
        if capacity == 0 || capacity > MAX_TOKENS {
            return Err("capacity out of range (1..=1000000)");
        }
        if refill_per_sec == 0 || refill_per_sec > MAX_TOKENS {
            return Err("refill_per_sec out of range (1..=1000000)");
        }
        Ok(Self {
            capacity,
            refill_per_sec,
        })
    }
}

#[derive(Debug, Clone)]
struct Bucket {
    tokens: f64,
    last: Instant,
}

impl Bucket {
    fn allow(&mut self, now: Instant, cfg: &LimitConfig) -> bool {
        // saturating: clock adjustments never panic and never grant extra.
        let elapsed = now.saturating_duration_since(self.last).as_secs_f64();
        // Exact: both operands are <= 1e6, far below 2^53.
        self.tokens = (self.tokens + elapsed * cfg.refill_per_sec as f64).min(cfg.capacity as f64);
        self.last = now;
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

/// Per-identity token buckets. Single-threaded use (the loop owns it).
#[derive(Debug)]
pub struct Limiter {
    buckets: HashMap<String, Bucket>,
    cfg: LimitConfig,
}

impl Limiter {
    pub fn new(cfg: LimitConfig) -> Self {
        Self {
            buckets: HashMap::new(),
            cfg,
        }
    }

    /// Check-and-consume one token for `key` at `now`. `false` means deny.
    pub fn check(&mut self, key: &str, now: Instant) -> bool {
        if let Some(bucket) = self.buckets.get_mut(key) {
            return bucket.allow(now, &self.cfg);
        }
        if self.buckets.len() >= MAX_BUCKETS {
            return false;
        }
        let mut bucket = Bucket {
            tokens: self.cfg.capacity as f64,
            last: now,
        };
        let allowed = bucket.allow(now, &self.cfg);
        self.buckets.insert(key.to_string(), bucket);
        allowed
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;
    use std::time::Duration;

    fn cfg() -> LimitConfig {
        LimitConfig::new(2, 1).expect("test config valid")
    }

    #[test]
    fn sec_code_07__config_bounds_rejected_fail_closed() {
        assert!(LimitConfig::new(0, 1).is_err());
        assert!(LimitConfig::new(1, 0).is_err());
        assert!(LimitConfig::new(MAX_TOKENS + 1, 1).is_err());
        assert!(LimitConfig::new(1, MAX_TOKENS + 1).is_err());
    }

    #[test]
    fn sec_code_07__burst_then_deny_then_refill() {
        let mut limiter = Limiter::new(cfg());
        let start = Instant::now();
        assert!(limiter.check("ip", start));
        assert!(limiter.check("ip", start));
        assert!(!limiter.check("ip", start));
        // One token refills after one second.
        let later = start + Duration::from_secs(1);
        assert!(limiter.check("ip", later));
        assert!(!limiter.check("ip", later));
    }

    #[test]
    fn sec_code_07__clock_skew_never_panics_nor_grants() {
        let mut limiter = Limiter::new(cfg());
        let start = Instant::now();
        // Bucket state lies in the future relative to `now`: saturating
        // arithmetic yields zero elapsed (no refill, no panic).
        let future = start + Duration::from_secs(10);
        assert!(limiter.check("skew", future));
        assert!(limiter.check("skew", start));
        assert!(!limiter.check("skew", start));
    }

    #[test]
    fn sec_ten_03__identities_are_independent() {
        let mut limiter = Limiter::new(cfg());
        let start = Instant::now();
        assert!(limiter.check("a", start));
        assert!(limiter.check("a", start));
        assert!(!limiter.check("a", start));
        assert!(limiter.check("b", start));
    }

    #[test]
    fn sec_code_07__full_table_denies_fail_closed() {
        let mut limiter = Limiter::new(cfg());
        let start = Instant::now();
        for i in 0..MAX_BUCKETS {
            assert!(limiter.check(&format!("k{i}"), start), "key {i}");
        }
        assert!(!limiter.check("one-too-many", start));
        // Existing identities keep working at a full table (refill path).
        assert!(limiter.check("k0", start + Duration::from_secs(10)));
    }
}
