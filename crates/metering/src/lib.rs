#![forbid(unsafe_code)]
//! Usage metering, aggregation, and hard spend/quota cap enforcement
//! (`P1-E06-T01`, `P1-E06-T02`; `FR-OP-003`, `FR-OP-004`, `ER-CP-010..014`).
//!
//! Design invariants (`CODING_STANDARDS.md` §1, `ARCHITECTURE.md` §9):
//! - Integer-only units (`u64`): never floats for money or usage.
//! - Saturating arithmetic (`saturating_add`) so hostile or bursty events
//!   never wrap around to zero.
//! - Idempotent event ingestion via a bounded per-aggregator deduplication ring
//!   (`MAX_DEDUP_IDS`), so retried gateway/bus deliveries never double-count.
//! - Strict tenant isolation (`SEC-TEN-03`): counters are keyed by validated
//!   20-char `project_ref` (`kestrel_common::is_valid_project_ref`).
//! - Fail closed: invalid project refs, empty/oversized event IDs, or zero
//!   limits are rejected rather than silently defaulted.

use std::collections::{HashMap, VecDeque};

use kestrel_common::ids::is_valid_project_ref;

/// Maximum length of an idempotent usage event ID.
pub const MAX_EVENT_ID_LEN: usize = 128;
/// Maximum number of tracked project counters in an in-memory aggregator.
pub const MAX_TRACKED_PROJECTS: usize = 100_000;
/// Bounded deduplication ring size (oldest evicted when full).
pub const MAX_DEDUP_IDS: usize = 4_096;
/// Default soft-warning threshold percentage (80%).
pub const DEFAULT_WARN_PERCENT: u8 = 80;

/// Billable/metered resource dimensions (all integer base units).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UsageDimension {
    Requests,
    EgressBytes,
    DbBytes,
    ComputeMillis,
    AuthMau,
}

impl UsageDimension {
    /// Stable snake_case metric label.
    pub fn as_str(&self) -> &'static str {
        match self {
            UsageDimension::Requests => "requests",
            UsageDimension::EgressBytes => "egress_bytes",
            UsageDimension::DbBytes => "db_bytes",
            UsageDimension::ComputeMillis => "compute_millis",
            UsageDimension::AuthMau => "auth_mau",
        }
    }
}

/// Errors returned by the metering engine (static/unit variants only — SEC-LOG-01).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MeterError {
    BadProjectRef,
    BadEventId,
    BadLimit,
    CapacityExceeded,
}

impl std::fmt::Display for MeterError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MeterError::BadProjectRef => write!(f, "invalid project ref"),
            MeterError::BadEventId => write!(f, "invalid usage event id"),
            MeterError::BadLimit => write!(f, "invalid quota or cap limit"),
            MeterError::CapacityExceeded => write!(f, "metering table capacity exceeded"),
        }
    }
}

impl std::error::Error for MeterError {}

/// One validated usage event emitted by a data-plane service (e.g. gateway).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsageEvent {
    pub event_id: String,
    pub project_ref: String,
    pub dimension: UsageDimension,
    pub amount: u64,
    pub timestamp_secs: u64,
}

impl UsageEvent {
    /// Validate and construct a `UsageEvent`.
    pub fn new(
        event_id: impl Into<String>,
        project_ref: impl Into<String>,
        dimension: UsageDimension,
        amount: u64,
        timestamp_secs: u64,
    ) -> Result<Self, MeterError> {
        let event_id = event_id.into();
        let project_ref = project_ref.into();
        if !is_valid_event_id(&event_id) {
            return Err(MeterError::BadEventId);
        }
        if !is_valid_project_ref(&project_ref) {
            return Err(MeterError::BadProjectRef);
        }
        Ok(Self {
            event_id,
            project_ref,
            dimension,
            amount,
            timestamp_secs,
        })
    }
}

fn is_valid_event_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_EVENT_ID_LEN && id.bytes().all(|b| b.is_ascii_graphic())
}

/// Per-project quota and spend-cap configuration (integer limits).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProjectQuota {
    pub max_requests: u64,
    pub max_egress_bytes: u64,
    pub max_db_bytes: u64,
    pub max_compute_millis: u64,
    pub max_auth_mau: u64,
    /// Hard spend cap in integer cents (`0` = free tier / zero overage allowed).
    pub spend_cap_cents: u64,
    pub warn_percent: u8,
}

impl ProjectQuota {
    /// Validate quota invariants (all dimension limits must be >= 1; warn_percent in 1..=99).
    pub fn validate(&self) -> Result<(), MeterError> {
        if self.max_requests == 0
            || self.max_egress_bytes == 0
            || self.max_db_bytes == 0
            || self.max_compute_millis == 0
            || self.max_auth_mau == 0
            || self.warn_percent == 0
            || self.warn_percent >= 100
        {
            return Err(MeterError::BadLimit);
        }
        Ok(())
    }

    /// Return the configured limit for a given dimension.
    pub fn limit_for(&self, dimension: UsageDimension) -> u64 {
        match dimension {
            UsageDimension::Requests => self.max_requests,
            UsageDimension::EgressBytes => self.max_egress_bytes,
            UsageDimension::DbBytes => self.max_db_bytes,
            UsageDimension::ComputeMillis => self.max_compute_millis,
            UsageDimension::AuthMau => self.max_auth_mau,
        }
    }
}

/// Per-project aggregated counters.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ProjectUsage {
    pub requests: u64,
    pub egress_bytes: u64,
    pub db_bytes: u64,
    pub compute_millis: u64,
    pub auth_mau: u64,
    pub estimated_spend_cents: u64,
}

impl ProjectUsage {
    /// Read the counter for one dimension.
    pub fn get(&self, dimension: UsageDimension) -> u64 {
        match dimension {
            UsageDimension::Requests => self.requests,
            UsageDimension::EgressBytes => self.egress_bytes,
            UsageDimension::DbBytes => self.db_bytes,
            UsageDimension::ComputeMillis => self.compute_millis,
            UsageDimension::AuthMau => self.auth_mau,
        }
    }

    fn add(&mut self, dimension: UsageDimension, amount: u64) {
        let slot = match dimension {
            UsageDimension::Requests => &mut self.requests,
            UsageDimension::EgressBytes => &mut self.egress_bytes,
            UsageDimension::DbBytes => &mut self.db_bytes,
            UsageDimension::ComputeMillis => &mut self.compute_millis,
            UsageDimension::AuthMau => &mut self.auth_mau,
        };
        *slot = slot.saturating_add(amount);
    }
}

/// Quota enforcement decision returned for a project request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuotaDecision {
    Allow {
        remaining: u64,
        limit: u64,
        warn: bool,
    },
    DenyCapReached {
        dimension: UsageDimension,
        used: u64,
        limit: u64,
        retry_after_secs: u64,
    },
}

/// Standard quota response headers (`CODING_STANDARDS.md` §5, `FR-OP-004`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuotaHeaders {
    pub limit: u64,
    pub remaining: u64,
    pub reset_secs: u64,
    pub retry_after_secs: Option<u64>,
}

impl QuotaDecision {
    /// Build HTTP quota headers from an enforcement decision.
    pub fn headers(&self, window_reset_secs: u64) -> QuotaHeaders {
        match self {
            QuotaDecision::Allow {
                remaining, limit, ..
            } => QuotaHeaders {
                limit: *limit,
                remaining: *remaining,
                reset_secs: window_reset_secs,
                retry_after_secs: None,
            },
            QuotaDecision::DenyCapReached {
                limit,
                retry_after_secs,
                ..
            } => QuotaHeaders {
                limit: *limit,
                remaining: 0,
                reset_secs: window_reset_secs,
                retry_after_secs: Some(*retry_after_secs),
            },
        }
    }
}

/// Ingestion result distinguishing fresh events from idempotent replays.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IngestOutcome {
    Recorded,
    DuplicateIgnored,
}

/// Pure, bounded, idempotent usage aggregator and cap enforcer.
#[derive(Debug)]
pub struct MeterAggregator {
    usage: HashMap<String, ProjectUsage>,
    dedup_ring: VecDeque<String>,
    max_projects: usize,
    max_dedup: usize,
}

impl Default for MeterAggregator {
    fn default() -> Self {
        Self::new(MAX_TRACKED_PROJECTS, MAX_DEDUP_IDS)
    }
}

impl MeterAggregator {
    /// Create a bounded aggregator.
    pub fn new(max_projects: usize, max_dedup: usize) -> Self {
        Self {
            usage: HashMap::new(),
            dedup_ring: VecDeque::new(),
            max_projects: max_projects.max(1),
            max_dedup: max_dedup.max(1),
        }
    }

    /// Record a validated [`UsageEvent`]. Duplicate `event_id`s within the
    /// deduplication window are ignored without mutating counters.
    pub fn ingest(&mut self, event: &UsageEvent) -> Result<IngestOutcome, MeterError> {
        if !is_valid_project_ref(&event.project_ref) {
            return Err(MeterError::BadProjectRef);
        }
        if !is_valid_event_id(&event.event_id) {
            return Err(MeterError::BadEventId);
        }
        if self.dedup_ring.iter().any(|id| id == &event.event_id) {
            return Ok(IngestOutcome::DuplicateIgnored);
        }
        if !self.usage.contains_key(&event.project_ref) && self.usage.len() >= self.max_projects {
            return Err(MeterError::CapacityExceeded);
        }
        if self.dedup_ring.len() >= self.max_dedup {
            self.dedup_ring.pop_front();
        }
        self.dedup_ring.push_back(event.event_id.clone());

        let entry = self.usage.entry(event.project_ref.clone()).or_default();
        entry.add(event.dimension, event.amount);
        Ok(IngestOutcome::Recorded)
    }

    /// Record integer spend in cents for a project.
    pub fn record_spend_cents(&mut self, project_ref: &str, cents: u64) -> Result<(), MeterError> {
        if !is_valid_project_ref(project_ref) {
            return Err(MeterError::BadProjectRef);
        }
        if !self.usage.contains_key(project_ref) && self.usage.len() >= self.max_projects {
            return Err(MeterError::CapacityExceeded);
        }
        let entry = self.usage.entry(project_ref.to_string()).or_default();
        entry.estimated_spend_cents = entry.estimated_spend_cents.saturating_add(cents);
        Ok(())
    }

    /// Snapshot current usage for a project (zeroed if unseen).
    pub fn snapshot(&self, project_ref: &str) -> Result<ProjectUsage, MeterError> {
        if !is_valid_project_ref(project_ref) {
            return Err(MeterError::BadProjectRef);
        }
        Ok(self.usage.get(project_ref).copied().unwrap_or_default())
    }

    /// Evaluate whether `additional` units of `dimension` are allowed under `quota`.
    /// Enforces both the dimension limit and the hard `spend_cap_cents` ceiling
    /// (zero uncapped overage — `P1-E06-T02`).
    pub fn check_quota(
        &self,
        project_ref: &str,
        dimension: UsageDimension,
        additional: u64,
        quota: &ProjectQuota,
        window_reset_secs: u64,
    ) -> Result<QuotaDecision, MeterError> {
        quota.validate()?;
        let current = self.snapshot(project_ref)?;
        if quota.spend_cap_cents > 0 && current.estimated_spend_cents >= quota.spend_cap_cents {
            return Ok(QuotaDecision::DenyCapReached {
                dimension,
                used: current.get(dimension),
                limit: quota.limit_for(dimension),
                retry_after_secs: window_reset_secs.max(1),
            });
        }
        let used = current.get(dimension);
        let limit = quota.limit_for(dimension);
        let projected = used.saturating_add(additional);
        if projected > limit {
            return Ok(QuotaDecision::DenyCapReached {
                dimension,
                used,
                limit,
                retry_after_secs: window_reset_secs.max(1),
            });
        }
        let remaining = limit.saturating_sub(projected);
        let warn_threshold = (limit as u128 * quota.warn_percent as u128) / 100;
        let warn = (projected as u128) >= warn_threshold;
        Ok(QuotaDecision::Allow {
            remaining,
            limit,
            warn,
        })
    }

    /// Reset counters for a project at billing-period rollover.
    pub fn reset_project(&mut self, project_ref: &str) -> Result<(), MeterError> {
        if !is_valid_project_ref(project_ref) {
            return Err(MeterError::BadProjectRef);
        }
        self.usage.remove(project_ref);
        Ok(())
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: requirement IDs in test names
mod tests {
    use super::*;

    const PROJ_A: &str = "aaaaaaaaaaaaaaaaaaaa";
    const PROJ_B: &str = "bbbbbbbbbbbbbbbbbbbb";

    fn sample_quota() -> ProjectQuota {
        ProjectQuota {
            max_requests: 100,
            max_egress_bytes: 10_000,
            max_db_bytes: 100_000,
            max_compute_millis: 50_000,
            max_auth_mau: 1_000,
            spend_cap_cents: 500,
            warn_percent: DEFAULT_WARN_PERCENT,
        }
    }

    #[test]
    fn fr_op_003__ingest_accumulates_and_deduplicates_idempotently() {
        let mut meter = MeterAggregator::default();
        let ev1 = UsageEvent::new("evt_1", PROJ_A, UsageDimension::Requests, 10, 1000).unwrap();
        let ev_dup = UsageEvent::new("evt_1", PROJ_A, UsageDimension::Requests, 10, 1001).unwrap();
        let ev2 = UsageEvent::new("evt_2", PROJ_A, UsageDimension::EgressBytes, 512, 1002).unwrap();

        assert_eq!(meter.ingest(&ev1), Ok(IngestOutcome::Recorded));
        assert_eq!(meter.ingest(&ev_dup), Ok(IngestOutcome::DuplicateIgnored));
        assert_eq!(meter.ingest(&ev2), Ok(IngestOutcome::Recorded));

        let snap = meter.snapshot(PROJ_A).unwrap();
        assert_eq!(snap.requests, 10);
        assert_eq!(snap.egress_bytes, 512);
    }

    #[test]
    fn sec_ten_03__project_counters_are_strictly_isolated() {
        let mut meter = MeterAggregator::default();
        let ev_a = UsageEvent::new("evt_a", PROJ_A, UsageDimension::Requests, 90, 1000).unwrap();
        meter.ingest(&ev_a).unwrap();

        let quota = sample_quota();
        let dec_a = meter
            .check_quota(PROJ_A, UsageDimension::Requests, 20, &quota, 60)
            .unwrap();
        assert!(matches!(dec_a, QuotaDecision::DenyCapReached { .. }));

        let dec_b = meter
            .check_quota(PROJ_B, UsageDimension::Requests, 20, &quota, 60)
            .unwrap();
        assert_eq!(
            dec_b,
            QuotaDecision::Allow {
                remaining: 80,
                limit: 100,
                warn: false
            }
        );
    }

    #[test]
    fn fr_op_004__hard_cap_and_spend_cap_enforce_zero_overage() {
        let mut meter = MeterAggregator::default();
        let quota = sample_quota();
        let ev = UsageEvent::new("evt_warn", PROJ_A, UsageDimension::Requests, 85, 1000).unwrap();
        meter.ingest(&ev).unwrap();

        let warn_dec = meter
            .check_quota(PROJ_A, UsageDimension::Requests, 5, &quota, 120)
            .unwrap();
        assert_eq!(
            warn_dec,
            QuotaDecision::Allow {
                remaining: 10,
                limit: 100,
                warn: true
            }
        );

        meter.record_spend_cents(PROJ_A, 500).unwrap();
        let cap_dec = meter
            .check_quota(PROJ_A, UsageDimension::Requests, 1, &quota, 120)
            .unwrap();
        assert_eq!(
            cap_dec.headers(120),
            QuotaHeaders {
                limit: 100,
                remaining: 0,
                reset_secs: 120,
                retry_after_secs: Some(120),
            }
        );
    }

    #[test]
    fn sec_code_07__rejects_bad_inputs_and_overflow_saturates() {
        assert_eq!(
            UsageEvent::new("", PROJ_A, UsageDimension::Requests, 1, 0),
            Err(MeterError::BadEventId)
        );
        assert_eq!(
            UsageEvent::new("ok", "BAD_REF", UsageDimension::Requests, 1, 0),
            Err(MeterError::BadProjectRef)
        );

        let mut meter = MeterAggregator::new(1, 2);
        let ev1 = UsageEvent::new("e1", PROJ_A, UsageDimension::DbBytes, u64::MAX - 5, 0).unwrap();
        let ev2 = UsageEvent::new("e2", PROJ_A, UsageDimension::DbBytes, 100, 0).unwrap();
        meter.ingest(&ev1).unwrap();
        meter.ingest(&ev2).unwrap();
        assert_eq!(meter.snapshot(PROJ_A).unwrap().db_bytes, u64::MAX);

        let ev_b = UsageEvent::new("e3", PROJ_B, UsageDimension::Requests, 1, 0).unwrap();
        assert_eq!(meter.ingest(&ev_b), Err(MeterError::CapacityExceeded));
    }
}
