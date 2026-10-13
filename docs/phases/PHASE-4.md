# PHASE-4 — Scale / enterprise (weeks 46–68)

> Source: `docs/spec/SRS_v2.1.md` §16.1 row 4, §§7.7–7.9, §8.3, §13.4.
> Exit criteria: capacity, DR, security review + support processes validated; first enterprise contracts.
> Depends: Phase 3 exit (GA Tier S/D + pen test).
> Status: all PLANNED stub — expand when Phase 3 E06 is near done. Do NOT build earlier.

## Planned epics (from SRS scope line)

| Epic | Scope | Requirement families | Depends |
|---|---|---|---|
| P4-E01 Tier E + BYO-cloud | Single-tenant isolation, BYO-cloud adapters, regional pinning/strategy | §8.3, §8.4, FR-SH-001/002 | P3 exit |
| P4-E02 SSO + governance | SAML/SCIM, org policy templates, audit export, customer-managed keys, JIT access | FR-AU-008/015, FR-PL-010/011 | P3 exit |
| P4-E03 Data scaling | Read replicas + lag routing, partitioning automation, major-version upgrade rehearsal | FR-DB-012/013/018 | P3 exit |
| P4-E04 Compliance programme | DSR tooling, PII discovery, retention jobs, evidence collection (`docs/compliance/`) | §7.9, §13.3/13.4 | P3 exit |
| P4-E05 Offline sync + runtimes | Offline-first sync with conflicts; microVM + WASM function tiers | §7.8, FR-FN-007/008 | P3-E03 |
| P4-E06 Marketplace + support | Template registry + revenue share; enterprise SLA + support processes | §17 | P3 exit |

## Notes

- No certification claims until audits complete (SRS §5.2, SECURITY §14). Tier E/BYO-cloud needs ADR-009 accepted + legal review (ADR-008).
