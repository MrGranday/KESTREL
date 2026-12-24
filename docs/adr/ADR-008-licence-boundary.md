# ADR-008 — Licence model / open-core boundary

- **Status:** ACCEPTED IN PRINCIPLE 2026-10-13 — counsel countersign still required before any copyleft (AGPL/SSPL/BUSL) reuse; permissive-only rule stays in force until countersigned
- **Date:** 2026-10-13
- **Deciders:** (human owners + counsel)
- **Context:** SRS §4.5 proposes: permissive-or-AGPL core (data plane, CLI, SDKs, local stack), commercial/source-available Studio/Simple-Mode/governance/SSO/FinOps, open template registry with revenue share. SRS §4.4 adds a licence gate for every reused component (MIT/Apache-2.0/BSD fine; AGPL/SSPL/BUSL need legal sign-off). No AI agent can make this decision — it is recorded here for counsel review.
- **Options:**
  1. **Documented stance (for counsel review, not a decision): permissive-or-AGPL core + commercial governance layer, per §4.5.** Rationale in SRS: trust/adoption plus deterrence of cloud resellers (AGPL limbs) and a sustainable managed service.
  2. **All-permissive.** Simpler reuse, weaker deterrence against resellers.
  3. **Deferral.** No reuse of copyleft-licensed components and no licence headers beyond the current Apache-2.0 files until counsel decides.
- **Decision:** None — awaiting counsel. Until decided: default to permissive-only dependencies (docs/agent/AGENT.md §6); any AGPL/SSPL/BUSL/unknown-licence dependency is a stop-and-ask event.
- **Consequences:** Until Accepted: reuse candidates (ADR-002) are limited to MIT/Apache-2.0/BSD; SBOM + licence check in CI must exist before first reuse PR (SECURITY SEC-SC-03).
- **Verification:** Counsel sign-off recorded here with date; licence policy enforced in CI; third-party notices file maintained.
