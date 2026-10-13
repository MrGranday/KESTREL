# ADR-009 — First cloud, region, and BYO-cloud abstraction

- **Status:** PROPOSED (human review before Accepted; decision input recorded 2026-10-13)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** SRS A-09 and §9.5/§16.1 require one major cloud + Kubernetes + low-egress object store, with cloud-specific code behind adapters and a documented exit path from day one. SRS §14.4 (illustrative FinOps model) shows egress/CDN strategy and idle-project density dominate cost. Human decision (2026-10-13): **AWS, region eu-central-1 (Frankfurt)** as the initial managed deployment region.
- **Options:**
  1. **AWS eu-central-1, single region first (human-chosen).** Broadest managed services + Kubernetes + KMS; Frankfurt for EU residency posture. Trade-off: egress costs — must be offset by CDN + hard spend caps (§14.4) or free-tier math fails; adapters + exit path still mandatory.
  2. **Low-cost EU cloud + low-egress store (considered).** Better egress economics but narrower managed ecosystem; not chosen.
- **Decision (proposed, pending acceptance):** Option 1 — AWS, eu-central-1, single region; provider-specific code behind adapters from day one; exit path documented before first customer data.
- **Consequences:** On acceptance: P1-E01-T02 (IaC/K8s/secrets/observability on AWS eu-central-1) unblocks; ADR-006/ADR-014 concrete products resolve to AWS services behind adapters. No cloud credentials may enter the repo or CI (SEC-SEC-01).
- **Verification:** IaC plan/apply idempotency test (FR-DX-010) once built; adapter boundary reviewed (no direct AWS SDK calls outside adapters).
