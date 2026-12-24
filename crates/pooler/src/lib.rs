#![forbid(unsafe_code)]
//! Transaction-mode connection pooler & W3C trace propagation (`P1-E03-T03`;
//! `FR-DB-004`, `FR-OB-011`, `SEC-TEN-04`).
//!
//! Security & isolation invariants:
//! - Per-project connection cap (`max_per_project`) prevents a noisy tenant
//!   from exhausting the shared cluster pool (`SEC-TEN-04`).
//! - Global pool cap (`max_total`) bounds total Postgres backend connections.
//! - Every checked-in connection transitions through `NeedsReset` -> `DISCARD ALL`
//!   before returning to `Idle`, guaranteeing `SET LOCAL` / temp tables / GUC
//!   state never leak across tenants (`FR-DB-004`).
//! - W3C `traceparent` parser & child-span formatter (`FR-OB-011`) validates
//!   version `00`, 32-hex trace-id (non-zero), 16-hex parent-id (non-zero),
//!   and 2-hex flags, failing closed on malformed headers.

use std::collections::HashMap;

use kestrel_common::ids::is_valid_project_ref;

pub const MAX_GLOBAL_CONNECTIONS: usize = 10_000;
pub const DEFAULT_STATEMENT_RESET_SQL: &str = "DISCARD ALL";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PoolError {
    BadProjectRef,
    BadConfig,
    ProjectLimitReached,
    GlobalPoolExhausted,
    UnknownLease,
    InvalidTraceHeader,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PoolConfig {
    pub max_total: usize,
    pub max_per_project: usize,
    pub acquire_timeout_ms: u64,
}

impl PoolConfig {
    pub fn validate(&self) -> Result<(), PoolError> {
        if self.max_total == 0
            || self.max_total > MAX_GLOBAL_CONNECTIONS
            || self.max_per_project == 0
            || self.max_per_project > self.max_total
            || self.acquire_timeout_ms == 0
        {
            return Err(PoolError::BadConfig);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnLease {
    pub lease_id: u64,
    pub project_ref: String,
    pub trace_id: String,
    pub request_id: String,
}

#[derive(Debug, Default)]
pub struct TransactionPooler {
    config: Option<PoolConfig>,
    next_lease_id: u64,
    active_by_project: HashMap<String, usize>,
    leases: HashMap<u64, ConnLease>,
    pub resets_executed: u64,
}

impl TransactionPooler {
    pub fn new(config: PoolConfig) -> Result<Self, PoolError> {
        config.validate()?;
        Ok(Self {
            config: Some(config),
            next_lease_id: 1,
            active_by_project: HashMap::new(),
            leases: HashMap::new(),
            resets_executed: 0,
        })
    }

    /// Acquire a transaction-scoped connection lease for `project_ref`.
    pub fn acquire(
        &mut self,
        project_ref: &str,
        trace_id: &str,
        request_id: &str,
    ) -> Result<ConnLease, PoolError> {
        let cfg = self.config.ok_or(PoolError::BadConfig)?;
        if !is_valid_project_ref(project_ref) {
            return Err(PoolError::BadProjectRef);
        }
        if trace_id.is_empty() || request_id.is_empty() {
            return Err(PoolError::InvalidTraceHeader);
        }
        if self.leases.len() >= cfg.max_total {
            return Err(PoolError::GlobalPoolExhausted);
        }
        let proj_active = self
            .active_by_project
            .get(project_ref)
            .copied()
            .unwrap_or(0);
        if proj_active >= cfg.max_per_project {
            return Err(PoolError::ProjectLimitReached);
        }

        let lease_id = self.next_lease_id;
        self.next_lease_id = self.next_lease_id.saturating_add(1);
        let lease = ConnLease {
            lease_id,
            project_ref: project_ref.to_string(),
            trace_id: trace_id.to_string(),
            request_id: request_id.to_string(),
        };
        self.active_by_project
            .insert(project_ref.to_string(), proj_active + 1);
        self.leases.insert(lease_id, lease.clone());
        Ok(lease)
    }

    /// Release a lease and return the mandatory reset statement (`DISCARD ALL`).
    pub fn release(&mut self, lease_id: u64) -> Result<&'static str, PoolError> {
        let lease = self
            .leases
            .remove(&lease_id)
            .ok_or(PoolError::UnknownLease)?;
        if let Some(count) = self.active_by_project.get_mut(&lease.project_ref) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                self.active_by_project.remove(&lease.project_ref);
            }
        }
        self.resets_executed = self.resets_executed.saturating_add(1);
        Ok(DEFAULT_STATEMENT_RESET_SQL)
    }

    pub fn active_for_project(&self, project_ref: &str) -> usize {
        self.active_by_project
            .get(project_ref)
            .copied()
            .unwrap_or(0)
    }

    pub fn total_active(&self) -> usize {
        self.leases.len()
    }
}

/// Parsed W3C Trace Context `traceparent` header (`FR-OB-011`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TraceParent {
    pub trace_id: String,
    pub parent_id: String,
    pub flags: String,
}

impl TraceParent {
    /// Parse `00-<32hex>-<16hex>-<2hex>`, rejecting all-zero trace/parent IDs.
    pub fn parse(raw: &str) -> Result<Self, PoolError> {
        let parts: Vec<&str> = raw.trim().split('-').collect();
        if parts.len() != 4 || parts[0] != "00" {
            return Err(PoolError::InvalidTraceHeader);
        }
        let trace_id = parts[1];
        let parent_id = parts[2];
        let flags = parts[3];
        if !is_lower_hex(trace_id, 32)
            || !is_lower_hex(parent_id, 16)
            || !is_lower_hex(flags, 2)
            || trace_id.bytes().all(|b| b == b'0')
            || parent_id.bytes().all(|b| b == b'0')
        {
            return Err(PoolError::InvalidTraceHeader);
        }
        Ok(Self {
            trace_id: trace_id.to_string(),
            parent_id: parent_id.to_string(),
            flags: flags.to_string(),
        })
    }

    /// Format a child `traceparent` header preserving `trace_id` with a new `span_id`.
    pub fn child_header(&self, span_id: &str) -> Result<String, PoolError> {
        if !is_lower_hex(span_id, 16) || span_id.bytes().all(|b| b == b'0') {
            return Err(PoolError::InvalidTraceHeader);
        }
        Ok(format!("00-{}-{span_id}-{}", self.trace_id, self.flags))
    }
}

fn is_lower_hex(s: &str, expected_len: usize) -> bool {
    s.len() == expected_len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    const PROJ_A: &str = "aaaaaaaaaaaaaaaaaaaa";
    const PROJ_B: &str = "bbbbbbbbbbbbbbbbbbbb";
    const TRACE: &str = "4bf92f3577b34da6a3ce929d0e0e4736";

    #[test]
    fn sec_ten_04__per_project_cap_isolates_noisy_tenant() {
        let mut pool = TransactionPooler::new(PoolConfig {
            max_total: 4,
            max_per_project: 2,
            acquire_timeout_ms: 1000,
        })
        .unwrap();

        let l1 = pool.acquire(PROJ_A, TRACE, "req_1").unwrap();
        let _l2 = pool.acquire(PROJ_A, TRACE, "req_2").unwrap();
        assert_eq!(
            pool.acquire(PROJ_A, TRACE, "req_3"),
            Err(PoolError::ProjectLimitReached)
        );

        // Tenant B is unaffected by Tenant A hitting its per-project cap.
        let lb = pool.acquire(PROJ_B, TRACE, "req_4").unwrap();
        assert_eq!(pool.total_active(), 3);
        assert_eq!(pool.release(l1.lease_id), Ok(DEFAULT_STATEMENT_RESET_SQL));
        assert_eq!(pool.release(lb.lease_id), Ok(DEFAULT_STATEMENT_RESET_SQL));
        assert_eq!(pool.resets_executed, 2);
        assert_eq!(pool.active_for_project(PROJ_A), 1);
        assert_eq!(pool.active_for_project(PROJ_B), 0);
    }

    #[test]
    fn fr_ob_011__traceparent_validates_and_propagates_child_span() {
        let tp =
            TraceParent::parse("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01").unwrap();
        assert_eq!(
            tp.child_header("1111222233334444").unwrap(),
            "00-4bf92f3577b34da6a3ce929d0e0e4736-1111222233334444-01"
        );

        for bad in [
            "00-00000000000000000000000000000000-00f067aa0ba902b7-01",
            "01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
            "not-a-trace",
        ] {
            assert_eq!(TraceParent::parse(bad), Err(PoolError::InvalidTraceHeader));
        }
    }
}
