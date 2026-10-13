# ADR-009 — First cloud, region, and BYO-cloud abstraction

- **Status:** PROPOSED (human must name provider + region; no infra built until Accepted)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** SRS A-09 and §9.5/§16.1 require one major cloud + Kubernetes + low-egress object store, with cloud-specific code behind adapters and a documented exit path from day one. SRS §14.4 (illustrative FinOps model) shows egress/CDN strategy and idle-project density dominate cost. This ADR records the documented constraints; it does NOT name a provider — that is a human business decision (credits, team experience, data-residency targets).
- **Options:**
  1. **Low-cost EU cloud + low-egress object store + CDN (nearest to documented stance).** Best match to §14.4 cost levers (idle density, egress) and A-09 "low egress cost". Trade-off: narrower managed-service ecosystem; verify KMS/Postgres-operator support.
  2. **Major hyperscaler, single region.** Broadest managed services and startup credits; higher egress — must be offset by CDN + caps (§14.4) or the free-tier math fails.
  3. **Deferral (current state).** No cluster, no IaC state, no provisioning. P1-E01-T02 and everything downstream stay blocked.
- **Decision:** None yet — awaiting human provider + region choice. Whichever is chosen: single region first (§5.2 non-goals exclude multi-region writes), provider adapters from day one, exit path documented.
- **Consequences:** Until Accepted: P1-E01-T02 (IaC/K8s/secrets/observability), P1-E02-T02 (provisioning), and all managed-region acceptance stay blocked. No cloud credentials may enter the repo or CI (SEC-SEC-01).
- **Verification:** Signed provider + region + object-store choice recorded here with date; IaC plan/apply idempotency test (FR-DX-010) once built.
