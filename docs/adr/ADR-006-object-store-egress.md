# ADR-006 — Object-store provider and egress strategy

- **Status:** ACCEPTED 2026-10-13 (CDN confirmation against §14.4 math at implementation time)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** SRS §9.3 prescribes S3-compatible object storage with a low-egress provider where possible, plus CDN, because egress dominates storage cost (§14.4). SRS A-09 and §4.4 require provider adapters and a documented exit path. Storage accounting/quotas are P1 requirements (FR-ST-006).
- **Options:**
  1. **Documented stance (recommended): S3-compatible store with low egress cost + CDN, behind a storage adapter interface, with self-host adapters for portability.** Matches §9.3 and §14.4 exactly; keeps provider choice coupled to ADR-009.
  2. **Hyperscaler-native store without egress controls.** Rejected as default: contradicts the FinOps analysis; free-tier math (§14.4) fails on egress-heavy workloads.
- **Decision (proposed, pending acceptance):** Option 1, concretised by ADR-009 (AWS, eu-central-1): S3 in eu-central-1 behind the storage adapter, CDN in front (CloudFront as default candidate, confirmed at implementation time against the §14.4 egress math); self-host adapters retained for portability.
- **Consequences:** Easier: portable storage layer, predictable egress bills, self-host path. Harder: adapter interface must be designed before first use (P1-E08 export/backup drills depend on it).
- **Verification:** S3-compatibility test with a standard client (FR-ST-010); egress accounting reconciles to provider metrics (FR-ST-006); exit (export + re-import) demonstrated in CI.
