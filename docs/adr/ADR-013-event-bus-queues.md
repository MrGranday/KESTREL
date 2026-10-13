# ADR-013 — Event bus and queue choice

- **Status:** PROPOSED (human acceptance required; no bus is provisioned until Accepted)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** SRS §9.3 prescribes NATS JetStream (or equivalent) for the event bus — small footprint, simple ops, subject-based routing for tenants — with Kafka only if volume demands; and Postgres-native queues (SKIP LOCKED, leases) per project, transactional with data. ARCHITECTURE.md §4/§5 record NATS JetStream as the planned bus. Metering/caps (P1-E06) and notifications ride this bus.
- **Options:**
  1. **Documented stance (recommended): NATS JetStream + Postgres-native per-project queues.** Matches §9.3 and the tenancy model (subject-scoped by project, SEC-TEN-03); fewest moving parts for a seed team.
  2. **Kafka-class bus now.** Rejected for MVP: operational weight contradicts A-08 (4–8 engineers); revisit only on measured volume (per §9.3).
- **Decision:** Option 1, pending human acceptance. Client library choice (Rust NATS client) verified from the registry at implementation time per the 14-day rule.
- **Consequences:** Easier: tenant-scoped subjects, stream retention, one bus to operate. Harder: NATS becomes critical path for metering/caps — needs the chaos/failure-injection treatment (SRS §15) before caps are trusted.
- **Verification:** Usage-event delivery + cap-enforcement tests (P1-E06-T01/T02); bus-outage fault injection fails closed; subject-namespace isolation test (SEC-TEN-03/05).
