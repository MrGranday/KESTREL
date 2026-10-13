# PHASE-3 — Full backend (weeks 28–46)

> Source: `docs/spec/SRS_v2.1.md` §16.1 row 3, §§6.5–6.8, §7.4.
> Exit criteria: feature acceptance + operational readiness pass; independent pen test; GA of Tier S/D.
> Depends: Phase 2 exit (public beta).
> Status: all PLANNED stub — expand when Phase 2 E07 is near done. Do NOT build in Phase 1/2.

## Planned epics (from SRS scope line)

| Epic | Scope | Requirement families | Depends |
|---|---|---|---|
| P3-E01 Storage | Buckets, signed/resumable uploads, lifecycle, transforms, CDN, versioning/soft-delete, S3-compat | FR-ST-001..013 | P1-E08 |
| P3-E02 Realtime | Changes/broadcast/presence, policy-authorised channels, resume window, SSE fallback, lifetime caps | FR-RT-001..012 | P1-E03 |
| P3-E03 Functions (isolate tier) | TS/JS + WASM, HTTP/DB/queue/cron/webhook triggers, per-function auth config, recursion guard, streaming | FR-FN-001..014 | P1-E08 |
| P3-E04 Jobs/cron/workflows | Durable jobs, retry/DLQ, schedules, outbox, inbound webhook templates, priority queues | FR-JB-001..008 | P1-E06 |
| P3-E05 Search/payments/flags | Hybrid search, payments/entitlements, feature flags, analytics, KV, workflows | §7.4 families | P1-E06 |
| P3-E06 Billing + backup drills | Plan limits, invoice/card, scheduled restore drills with RPO/RTO reports | FR-OP-004, §14.2 | P1-E06 |
| P3-E07 SDKs + API surface | Python/Swift/Kotlin/Dart SDKs, OpenAPI per project, GraphQL (PA-005 required) | FR-DX-008, FR-API-008, PA-005 | P1-E05-T04 |

## Notes

- Storage/Realtime/Functions each need threat model + isolation suite before GA (SECURITY §4, §13.2). Pen test gates GA.
