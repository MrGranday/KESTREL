# KESTREL — Build Status Report

> Generated: 2026-10-19 · Branch base: `main` @ `4762bc9` · Source of truth for scope: `docs/spec/SRS_v2.1.md`
> Companion docs: `docs/architecture/ARCHITECTURE.md` (what exists), `docs/agent/MEMORY.md` (decisions/state), `docs/phases/PHASE-*.md` (roadmap).

---

## 1. Purpose and method

This report inventories **what has actually been built** in the repository and estimates **how far the project is against the SRS v2.1**.

Percentages are **estimates**, computed by weighting the *roadmap tasks* the SRS itself defines (§16.1 phases, §16.3 MVP build order → expanded into `docs/phases/PHASE-*.md`), using the status evidence recorded in `docs/architecture/ARCHITECTURE.md` §15 and `docs/agent/MEMORY.md`. A **task** counts as:

- **DONE = 100%** (acceptance met, tests green),
- **IN-PROGRESS = partial** (scored from the evidence notes, listed below),
- **PLANNED = 0%**.

Two overall figures are given because "overall" is ambiguous:

| View | Weighting | Result |
|---|---|---|
| **Roadmap, time-weighted** (Phase 0=4 w, 1=12 w, 2=12 w, 3=18 w, 4=22 w) | proportional to planned weeks | **≈ 7 %** |
| **Roadmap, equal phase weight** (5 phases) | each phase 20 % | **≈ 10 %** |
| **Phase 1 Core MVP only** | 24 tasks / 8 epics | **≈ 33 %** |
| **Phase 0 Discovery only** | 12 tasks / 4 epics | **≈ 15 %** |

> Bottom line: the **engineering foundation and the Phase-1 control plane are substantially built**, but Phase-1 is about **one-third done** and Phases 2–4 (differentiation, full backend, scale) are **not started**. Overall whole-product completion against the full SRS is therefore in the **high single digits to ~10 %**.

---

## 2. What has been built (inventory)

### 2.1 Services and crates

| Component | Language | Purpose | Source LOC¹ | Status |
|---|---|---|---|---|
| `services/control-plane` | TypeScript (Fastify, Node 24) | Orgs/projects/keys API, idempotency, provisioning, Tier S warm pool, key material, OpenAPI | 4 467 src + 3 823 test | Working |
| `crates/common` | Rust | Shared config, error codes, ids, key/ref contracts, limits, redaction, telemetry | (in 6 543 crate total) | Working |
| `crates/gateway` | Rust | Reuse proxy: key check, rate limits, timeouts, body/8k bound, method+version gate, 413 | (in 6 543) | Partial |
| `crates/data-api` | Rust | One-statement planner: select/where/order/keyset/like/in/null/mutations/upsert | (in 6 543) | Partial |
| `crates/cli` | Rust | `kestrel` single binary: init/status/completions/login device-flow | (in 6 543) | Partial |
| `crates/migrate` | Rust | Migration manifest, plan, rollout-order risk, rollback notes, drift diff, risk report | (in 6 543) | Partial |
| `packages/sdk-js` | TypeScript | Typed client: from/select/insert/update/delete/upsert/bulkInsert/keyset, structured errors | 2 300 src | Partial |
| `packages/policy-linter` | TypeScript | RLS policy linter v1: structural rules + parser engine + pgTAP emit | — | Partial |
| `packages/schemas` | Data | Shared cross-language contract fixtures (keys, refs, like-escapes, filter-ops…) | — | Working |
| `packages/test-kit` | TypeScript | Seeded RNG/clock + synthetic fixtures | — | Working |
| `apps/studio` | TypeScript (Vite/React) | Studio shell (health card: loading/ok/error) | — | Scaffold |

¹ Total hand-written source across the repo ≈ **20 000+ lines** (crates ≈ 6 500, control-plane ≈ 4 500, sdk-js ≈ 2 300, plus linter/studio/schemas).

### 2.2 Control-plane HTTP surface (14 endpoints)

`GET /health` · `GET /v1/openapi.json` · `GET|POST /v1/orgs` · `GET /v1/orgs/:id` · `GET|POST /v1/projects` · `GET /v1/projects/:ref` · `POST /v1/projects/:ref/transition` · `GET|POST /v1/projects/:ref/keys` · `GET /v1/keys/:id` · `POST /v1/keys/:id/rotate` · `POST /v1/keys/:id/revoke` · `GET /v1/audit`.

### 2.3 Data layer

- **7 control-plane migrations** (`db/control-plane/migrations/0001..0007`): orgs, projects, project keys, key material (hash-only), audit, idempotency.
- **1 project template** (`db/project-template/001_secure_defaults.sql`): schema/roles (`anon`/`authenticated`/`service_role`), RLS auto-enable trigger, least-privilege grants.
- Proven against real Postgres `16` in CI (`node-integration` job).

### 2.4 Delivery, CI and infra

- **GitHub Actions** (`ci.yml`): `rust` (windows), `node` (windows matrix), `node-integration` (ubuntu + `postgres:16`); SHA-pinned actions. **Green on all 62 merged PRs.**
- **OpenTofu skeleton** (`infra/tofu`): versions/variables/provider + README (unvalidated — no cloud credentials here).
- Trunk-based flow: **62 merged PRs**, **176 commits**, **84 ARCHITECTURE §15 changelog slices**.

### 2.5 Tests

| Suite | Approx. |
|---|---|
| control-plane unit | 188 |
| control-plane integration (needs Postgres) | ~30 |
| `crates/common` | 24 |
| `crates/cli` | 34 |
| `crates/gateway` | 24 |
| `crates/data-api` | ~40 |
| `crates/migrate` | 24 |
| `packages/policy-linter` | 53 |
| `packages/sdk-js` | ~75 |
| `apps/studio` + `packages/test-kit` | 12 |
| **Total** | **≈ 500** |

---

## 3. Phase-by-phase progress

### Phase 0 — Discovery (`docs/phases/PHASE-0.md`) — ≈ 15 %

| Epic | Estimate | Evidence |
|---|---|---|
| E01 User validation (interviews, benchmark, RICE) | 0 % | Not started |
| E02 Parity baseline freeze | ~13 % | Batch-1 Supabase audit done; register not frozen |
| E03 Threat model + ADRs | ~47 % | 8 ADR documents (`docs/adr/`) drafted/accepted; STRIDE per-service not done |
| E04 Benchmarks + prototype | 0 % | Not started |

### Phase 1 — Core MVP (`docs/phases/PHASE-1.md`) — ≈ 33 %

| Epic | Estimate | Notes |
|---|---|---|
| E01 Repo/CI/IaC | **~63 %** | CI gates green; IaC skeleton only; ADRs effectively accepted |
| E02 Control plane + Tier S provisioning | **~87 %** | Lifecycle, keys, audit, idempotency, per-project DB, warm pool, measured latency — **pool not yet wired into create flow** |
| E03 Gateway + Data API + pooler | **~33 %** | Planner + gateway limits done; JWT/caps/signed-context, RLS execution, pooler, tracing deferred |
| E04 Auth service | **0 %** | Not started (Argon2id, sessions, OAuth) |
| E05 CLI + migrations + linter + SDK | **~64 %** | CLI (init/status/completions/login), migrate plan/risks/drift, linter v1, SDK builders — no HTTP execute/checksums |
| E06 Metering, caps, billing | **0 %** | Not started |
| E07 Studio v1 | **~10 %** | Shell only |
| E08 Launch gate (isolation, load, DR, review) | **~3 %** | Only test fixtures |

**Task roll-up:** 1 DONE (`P1-E02-T03`), 11 IN-PROGRESS, 12 PLANNED (24 total).

### Phases 2–4 — 0 %

`PHASE-2` (branches, Time Machine, hibernation, Simple Mode, MCP), `PHASE-3` (storage, realtime, functions, jobs, search/payments), `PHASE-4` (enterprise/scale) are **planned stubs only** — explicitly out of scope for now.

---

## 4. Phase-1 requirement-family coverage (estimated)

SRS v2.1 contains ≈ **249 unique FR ids**, **36 NFR**, **27 ER** (≈ **300 requirement ids**). Phase-1 touches a subset; coverage of that subset:

| Family | Phase-1 scope | Est. coverage |
|---|---|---|
| FR-PL (orgs/projects/keys lifecycle) | Control plane | ~80 % |
| FR-SD (secure defaults) | Template RLS/roles | 100 % |
| FR-DB (provisioning, migrations, RLS) | Prov + migrate tooling | ~45 % |
| FR-API (gateway + data API) | Proxy/planner | ~40 % |
| FR-RL (rate limits) | Gateway | ~60 % |
| FR-DX (CLI, SDK, typegen, Studio) | CLI/SDK/Studio | ~45 % |
| FR-PS (policy linter) | Linter v1 | ~60 % |
| FR-OB (observability) | Tracing skeleton | ~15 % |
| FR-AU (auth) | Not built | ~0 % |
| FR-OP (metering/caps/billing) | Not built | ~10 % |
| ER-CP (control-plane error codes) | Shared registry | ~50 % |
| **Weighted Phase-1 families** | | **≈ 35 %** |

---

## 5. Explicitly NOT built (top gaps for Phase-1 exit)

1. **Auth service** (FR-AU-*): password/Argon2id, magic link/OTP, OAuth/OIDC, sessions, refresh rotation, JWKS.
2. **Gateway security completion**: JWT verify (JWKS cache + alg allow-list), spend caps, signed internal context — blocked on human crypto decisions (AGENT §8).
3. **Data API execution**: `SET LOCAL ROLE`, statement timeout, RLS allow/deny execution over real Postgres, HTTP surface.
4. **Metering → caps → billing** pipeline (FR-OP-*, ER-CP-010..014).
5. **Studio v1** editors (table/SQL/auth/logs/usage).
6. **Tenant-isolation suite**, load/p95 budgets, backup/PITR + restore drill, export.
7. **Warm pool wiring** into the project-create flow (code exists, not connected).
8. **Migrations checksums + runner/apply** (blocked on hash-algorithm ADR).
9. **`kestrel types gen`** (needs schema-snapshot format + DB introspection).

---

## 6. Evidence sources

- `docs/architecture/ARCHITECTURE.md` §15 — 84 changelog slice rows.
- `docs/agent/MEMORY.md` — task state, decisions, open questions.
- `docs/phases/PHASE-0..4.md` — task tables and statuses.
- `docs/spec/SRS_v2.1.md` §16.1/§16.3 — phase definitions and build order.
- `git log` — 176 commits / 62 merged PRs; CI green on every merge.

> **Caveat:** "IN-PROGRESS" percentages are judgement calls from the recorded evidence, not line-coverage metrics. Treat the whole-product figure (~7–10 %) as the headline and the Phase-1 figure (~33 %) as the current engineering milestone.
