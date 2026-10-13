# PHASE-0 — Discovery (weeks 0–4)

> Source: `docs/spec/SRS_v2.1.md` §16.1, §16.2, §3, Appendix A/B.
> Exit criteria (SRS §16.1): prioritised problems; baseline frozen; scope approved; top-5 wedge features chosen.
> Status convention: PLANNED · IN-PROGRESS · IMPLEMENTED. Mark IMPLEMENTED only with evidence linked.

## E01 — User validation (SRS §16.2, §3)

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P0-E01-T01 | Interview programme (30: 10 dev, 10 builders, 10 non-technical) with fixed script | §3 personas, W01–W18 (hypotheses) | — | Notes + pain/switching/willingness-to-pay summary in `docs/research/` | PLANNED |
| P0-E01-T02 | Competitor task benchmark (protected CRUD on 2 products; time/errors/confusion) | §3.4 pillars | P0-E01-T01 | Benchmark table with raw timings | PLANNED |
| P0-E01-T03 | Issue-tracker/forum mining tagged by W01–W18 | §3.3 | — | Tagged list + counts | PLANNED |
| P0-E01-T04 | RICE scoring (Reach×Impact×Confidence÷Effort, App. B); fake-door test for Simple Mode + caps | §16.2, App. B | P0-E01-T01..T03 | Scored backlog; keep/drop decision; demand estimate | PLANNED |

## E02 — Parity baseline freeze (SRS §19, App. A, §5.4 A-01)

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P0-E02-T01 | Complete batch-2 audit reading (REST, SDK, auth flows/limits, realtime protocol, storage policy, functions limits, pricing, CLI, queues/cron, MCP) | §19.8, MEMORY Q-007 | — | Dated notes per page (URL+date) in MEMORY §2 | IN-PROGRESS (batch 1 done 2026-10-12/13) |
| P0-E02-T02 | Freeze dated parity register (App. A) + per-mode feature matrix | A-01, FR-SH-001..003 | P0-E02-T01 | `docs/spec/PARITY-REGISTER.md` with evidence + explicit gaps; no blanket compat claims | PLANNED |
| P0-E02-T03 | Confirm PA-005 GraphQL required; extension allow-list target (FR-DB-015) | FR-DB-015, PA-005 | P0-E02-T01 | Allow-list draft (no deprecated exts) | PLANNED |

## E03 — Threat model + ADRs (SRS §13, §8, §9.5)

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P0-E03-T01 | Per-service STRIDE draft (gateway, data-api, auth, control-plane, storage, realtime, functions) | §13.1, SECURITY §4 | — | Threat tables in PR + human review | PLANNED |
| P0-E03-T02 | ADR-001 (languages), ADR-002 (reuse vs rewrite), ADR-003 (Tier S), ADR-009 (cloud/region) to ACCEPTED | §9.5, §4.4 | P0-E02-T02 | 4 ADRs Accepted by human; MEMORY §3 updated | PLANNED (all PROPOSED) |
| P0-E03-T03 | ADR-006/008/011/012/013/014/016 spike decisions (object store, licence boundary, control-plane framework, platform auth, bus, KMS, observability) | §9.5 | — | Spike notes; PROPOSED ADRs, no building beyond spike | IN-PROGRESS (all 7 drafted; 009/011/012 committed 4fb1dd5; all 8 Accepted 2026-10-13, 008 counsel countersign outstanding) |

## E04 — Benchmarks + prototype (SRS §9.4, §12.2, §7.1)

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P0-E04-T01 | Benchmark bake-offs (gateway/data-api/realtime density, wake time, cold start) per §9.4 protocol | §12.2, §9.4 | P0-E03-T02 | Reproducible bench report or "not measured" | PLANNED |
| P0-E04-T02 | Describe-your-app plan-compiler prototype (throwaway branch) | FR-SM-001..012 | P0-E01-T04 | Demo + validation notes; no prod writes | PLANNED |

## Exit checklist

- [ ] Top-5 wedge features chosen and recorded
- [ ] Parity register frozen with dates/URLs
- [ ] ADR-001/002/003/009 Accepted (human)
- [ ] MEMORY §2/§3/§6 updated; ARCHITECTURE §13 statuses updated
