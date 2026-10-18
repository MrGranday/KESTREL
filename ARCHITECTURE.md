# ARCHITECTURE.md — Living Architecture Document

> **Owner:** the AI developer updates this file as part of every task that changes reality. A human reviews changes.
> **Rule:** this file describes what **is** (Status = IMPLEMENTED) and what is **intended** (Status = PLANNED). Never mark something IMPLEMENTED unless code, tests, and CI exist for it.
> Last reviewed: <fill in by date at each update>

## 0. How to update this file
1. When you finish a task, change the **Status** of affected rows (PLANNED → IN-PROGRESS → IMPLEMENTED) and fill **Interface/Version** columns with facts you verified.
2. If reality deviates from the plan, **do not hide it**: add a row in §14 (Deviations) and open an ADR.
3. Add one line to §15 (Change log): date, task ID, summary.
4. Keep diagrams as text (ASCII/Mermaid) so diffs are reviewable.
5. Never paste secrets, real hostnames, or customer data here.

Status legend: `PLANNED` · `IN-PROGRESS` · `IMPLEMENTED` · `DEPRECATED`

---

## 1. System purpose
A Postgres-centred Backend-as-a-Service: relational database per project, auth, generated APIs, storage, realtime, functions, jobs, notifications, and tooling (Studio, CLI, SDKs), with spend caps, secure-by-default policies, undo (Time Machine), and Simple Mode for non-developers. Requirements: `docs/spec/SRS_v2.1.md`.

## 2. Repository strategy (decision: **monorepo source, microservice runtime**)

**Decision:** one Git repository (`kestrel/`) for all first-party code; services build and deploy independently; public mirrors for open-source SDKs/CLI are published from the monorepo.

| Option | Verdict | Reason |
|---|---|---|
| Monorepo (one repo, many deployable services) | **Chosen** | Atomic cross-cutting changes (schema + API + SDK + docs + tests in one PR); shared contracts (`packages/schemas`); one CI policy; best context for AI agents; easiest security review and dependency governance. |
| Micro-repos (one repo per service) | Rejected for now | Version skew, duplicated CI/security config, hard for AI to see contracts across services, slower refactors. |
| Modular monolith (single deployable) | Rejected for data plane | Hot-path services need independent scaling and isolation; control plane may start as one service. |
| Microservices at runtime | **Chosen** (bounded) | Independent scaling, blast-radius isolation, language fit (Rust vs TypeScript). Keep service count low; split only on evidence. |

**When to split a repo:** (1) open-source mirror required (SDKs, CLI, local stack) — publish via subtree/mirror; (2) a separate licence boundary (commercial vs open core) — separate path ownership first, separate repo only if legally required; (3) an acquired/third-party component.

**Build tooling:** Cargo workspace (Rust) + pnpm workspace (TypeScript) + Makefile as the single entry point (`make <target>`). Path-filtered CI (only build/test affected packages) with a full run on `main`.

## 3. Repository layout (target; create only via the owning task)

```
kestrel/
  AGENT.md  ARCHITECTURE.md  MEMORY.md  SECURITY.md  CODING_STANDARDS.md  DESIGN_SYSTEM.md  TESTING.md
  Makefile
  crates/                       # Rust workspace
    common/                     # error types, config loader, telemetry, ids, redaction, limits
    gateway/                    # edge-facing proxy: routing, keys, limits, caps, metering
    data-api/                   # REST/RPC engine (or integration of reused component per ADR-002)
    auth/                       # identity service
    pooler/                     # connection pooling (later; PgBouncer-class first)
    realtime/                   # Phase 3
    storage/                    # Phase 3
    functions-manager/          # Phase 3
    policy-engine/              # linter + simulator + generated tests
    metering/                   # aggregator + cap decisions
    notifier/                   # notification delivery workers (see docs/NOTIFICATIONS.md)
    operator/                   # reconciler for project resources
    cli/                        # `kestrel` CLI (single static binary)
    local-stack/                # `kestrel dev`
  services/
    control-plane/              # TypeScript: orgs, projects, keys, billing, audit, operations
    ai-planner/                 # Phase 2: App Plan DSL, compiler, validators, evals
  apps/
    studio/                     # React + TypeScript dashboard
    docs/                       # documentation site
  packages/
    schemas/                    # JSON Schema / OpenAPI / App Plan DSL (single source of truth for contracts)
    sdk-js/                     # TypeScript SDK
    sdk-*/                      # other SDKs (Phase 2–3), generated + hand-tuned
    ui/                         # Studio design-system components
    templates/                  # signed starter templates (Phase 2)
    test-kit/                   # shared test helpers, fake providers, tenant fixtures
  infra/
    tofu/                       # OpenTofu modules (network, k8s, KMS, buckets)
    helm/                       # Helm charts per service
    gitops/                     # Argo CD / Flux manifests
    observability/              # OTel collector, dashboards, alerts
    runbooks/                   # operational runbooks
  db/
    control-plane/migrations/   # SQL migrations for control plane DB
    project-template/           # bootstrap SQL applied to every project DB (roles, schemas, event triggers)
  tests/
    isolation/  contract/  e2e/  chaos/  load/  fuzz/  security/
  docs/
    spec/  phases/  adr/  NOTIFICATIONS.md
```

## 4. Service catalogue

| Service | Language | Runs where | Owns (data) | Talks to | Status | Phase | Interface / version (fill when verified) |
|---|---|---|---|---|---|---|---|
| gateway | Rust | edge/data plane | none (cache only) | auth, data-api, storage, realtime, functions, metering bus | PLANNED | 1 | |
| data-api | Rust (or reused component per ADR-002) | data plane | none | project Postgres via pooler | PLANNED | 1 | |
| auth | Rust (or reused per ADR-002) | data plane | `auth` schema in each project DB | project Postgres, notifier | PLANNED | 1 | |
| control-plane | TypeScript | control plane | control DB | operator, notifier, billing adapter, KMS | PLANNED | 1 | |
| operator | Rust | control plane | none (desired/observed in control DB) | Kubernetes API, Postgres clusters, object store, DNS | PLANNED | 1 | |
| metering | Rust | control/data plane | counters (cache) + analytics store | event bus, cap state to gateways | PLANNED | 1 | |
| notifier | Rust | control plane | `notifications` schema (control DB) and per-project outbox | email/SMS/push adapters, event bus | PLANNED | 1 | |
| policy-engine | Rust | library + service | none | project Postgres (branch) | PLANNED | 1 (linter) / 2 (simulator) | |
| cli | Rust | developer machine | local config | control-plane API, local-stack | PLANNED | 1 | |
| local-stack | Rust | developer machine | local data | embedded/containerised Postgres | PLANNED | 1 | |
| studio | TypeScript/React | browser | none | control-plane API, project APIs | PLANNED | 1 | |
| sdk-js | TypeScript | client | none | project APIs | PLANNED | 1 | |
| storage | Rust | data plane | `storage` schema in project DB + object store | object store, project Postgres | PLANNED | 3 | |
| realtime | Rust (or reused per ADR-007) | data plane | none | project Postgres (logical replication), event bus | PLANNED | 3 | |
| functions-manager | Rust | data plane | function metadata (control DB) | isolate/microVM runtimes, secrets | PLANNED | 3 | |
| ai-planner | TypeScript | control plane | plans (control DB) | AI provider gateway | PLANNED | 2 | |

Shared infrastructure: Kubernetes, PostgreSQL clusters (project DBs), control-plane PostgreSQL, Valkey-compatible cache, NATS JetStream (event bus), S3-compatible object store, KMS + secrets manager, OpenTelemetry collector, ClickHouse (logs/traces), Prometheus-compatible metrics. (Each is an ADR before adoption; status tracked in §5.)

## 5. Data stores

| Store | Purpose | Tenancy | Backup | Status |
|---|---|---|---|---|
| Control DB (Postgres) | orgs, projects, keys metadata, operations, audit, billing, notifications | multi-tenant by `org_id`; row-level security enabled | PITR | PLANNED |
| Project DB (Postgres, per project) | customer data, `auth`, `storage`, `jobs`, history schemas | one database per project (Tier S: shared cluster; Tier D: own instance) | WAL archive + base backups | PLANNED |
| Cache (Valkey-compatible) | rate limits, counters, KV primitive, config cache | key-prefixed by project | none (rebuildable) | PLANNED |
| Event bus (NATS JetStream) | usage events, change events, notifications | subject-scoped by project | stream retention | PLANNED |
| Object store (S3-compatible) | storage objects, backups | key-prefix per project; separate backup bucket and credentials | versioning | PLANNED |
| Analytics store (ClickHouse) | logs, traces, usage rollups | `project_id` column + row policy | retention policy | PLANNED |

## 6. Trust zones and boundaries

```
 Internet (untrusted)
   │ TLS 1.2+/1.3
   ▼
 [Edge/CDN/WAF]  ── Zone E (edge)
   ▼
 [Gateway]  ── Zone G: verifies keys/JWT, rate limits, caps; signs INTERNAL CONTEXT
   ▼ mTLS + signed context
 [Data-plane services: data-api, auth, storage, realtime, functions] ── Zone D
   ▼ least-privilege DB roles via pooler
 [Project Postgres] ── Zone P (tenant data; RLS is the last line)
 ───────────────────────────────────────────────
 [Control plane + operator + notifier + billing] ── Zone C (separate network, creds, DB)
 [Customer functions/untrusted code] ── Zone U (sandboxed, egress-restricted, no access to Zone C)
```
Rules: no Zone U → Zone C path; no client → Zone D direct path; Zone C never reads customer rows (metadata only); every cross-zone call authenticated (mTLS) and authorised.

## 7. Identity model
- **Platform identities** (humans using Studio/CLI): organisations, memberships, roles (Owner, Admin, Developer, Editor, Viewer, Support, Billing, Approver). MFA required for privileged roles.
- **Application end users** (customers of our customers): stored in each project's `auth` schema; never mixed with platform identities (FR-AU-005).
- **API keys**: opaque, prefixed, non-JWT. Publishable → role `anon` (no user) or `authenticated` (valid user token). Secret → role `service_role` (RLS bypass **only** when no user token is present). Header: `apikey`. (SRS §19.2)
- **Agent identities**: separate credentials, short-lived, scoped, read-only on production by default (FR-AG-002).
- **Service identities**: workload identity + mTLS certificates; no shared static secrets between services.

## 8. Request flow (authenticated data request)
1. Client → edge → gateway (host → project ref).
2. Gateway: size/header limits → verify key → verify user JWT (cached JWKS, algorithm allow-list) → rate limit → cap check → create trace/request ID → sign internal context (project, tier, role, request ID, limits).
3. Data API: verify internal context signature → resolve role → parse request → plan one SQL statement → open transaction via pooler → `SET LOCAL ROLE`, `set_config('request.jwt.claims', …, true)`, statement timeout → execute → serialise (bounded) → meter → respond with `x-request-id`.
4. Postgres enforces grants then RLS. Gateway/API failures fail closed.

## 9. Conventions that are fixed (change only via ADR)
- **Errors:** `{ "error": { "code", "message", "detail", "hint", "docs", "request_id", "retryable" } }`; codes stable and documented. Auth flows return uniform responses (no user enumeration).
- **IDs:** UUID v7 (time-ordered) for new entities unless an ADR says otherwise; project public ref = 20-char lowercase alphanumeric.
- **Time:** UTC, RFC 3339; stored as `timestamptz`.
- **Versioning:** URL major version (`/v1`); additive changes only inside a major.
- **Pagination:** keyset cursors; max page size per endpoint documented.
- **Idempotency:** `Idempotency-Key` header on mutating control-plane and data endpoints that can cause harm if repeated.
- **Tracing:** W3C Trace Context; `x-request-id` always returned.
- **Config:** typed config structs validated at startup; secrets only via secret-manager interface; no config via ad-hoc env reads scattered in code.
- **Money/usage units:** integers (cents / base units); never floats.
- **Naming:** `snake_case` in SQL/JSON, `kebab-case` for crate/package names, `PascalCase` types.

## 10. Environments
`local` (developer machine, `kestrel dev`) · `ci` (ephemeral) · `preview` (per-PR, cost-capped, no production secrets) · `staging` (production-like, synthetic data only) · `production`. Secrets and data never cross environments. Staging uses synthetic data only.

## 11. Deployment model
Containers built reproducibly; images pinned by digest and signed; deployed via GitOps; staged rollout (canary by tenant cohort) with health-based abort; database migrations run as a separate gated step with a restore point; feature flags for incomplete features.

## 12. Observability baseline
OpenTelemetry traces/metrics/logs in every service; structured JSON logs with redaction; SLO dashboards per service; alerts tied to symptoms; audit log is separate from application logs and tamper-evident.

## 13. ADR index (decisions to open; status tracked here)

| ADR | Decision | Default recommendation | Status | Needed by |
|---|---|---|---|---|
| ADR-001 | Language policy: Rust + TypeScript + SQL | Accept | PROPOSED | P0 |
| ADR-002 | Reuse vs rewrite per subsystem (PostgREST-class, auth, realtime, gateway) | Reuse in Phase 1 where licence/security pass | PROPOSED | P0 |
| ADR-003 | Tier S isolation (database-per-project on shared cluster) | Accept | PROPOSED | P0 |
| ADR-004 | Branching / scale-to-zero approach | Separate DB per branch; CoW for Tier D | PROPOSED | P1 |
| ADR-005 | Function runtime tier 1 | V8 isolate runtime | PROPOSED | P2 |
| ADR-006 | Object store provider | S3 eu-central-1 + CDN, adapters | ACCEPTED | P0 |
| ADR-007 | Realtime: reuse vs Rust | Benchmark gate | PROPOSED | P2 |
| ADR-008 | Licence / open-core boundary | §4.5 stance; counsel countersign pending | ACCEPTED* | P0 |
| ADR-009 | Cloud, region, BYO-cloud abstraction | AWS eu-central-1, adapters | ACCEPTED | P0 |
| ADR-010 | Payments provider, PCI scope | Hosted checkout only | PROPOSED | P1 |
| ADR-011 | Control-plane framework (Fastify/Hono/NestJS) and migration tool | Fastify | ACCEPTED | P0 |
| ADR-012 | Platform-user authentication (dogfood auth service vs vetted external IdP) | IdP first, selective dogfood | ACCEPTED | P0 |
| ADR-013 | Event bus and queue choice confirmation | NATS JetStream + Postgres queues | ACCEPTED | P0 |
| ADR-014 | Secret manager and KMS | AWS KMS + vault-class store | ACCEPTED | P0 |
| ADR-015 | Email/SMS provider adapters | Adapter interface + one provider each | PROPOSED | P1 |
| ADR-016 | Observability stack | OTel + Prometheus-compatible + ClickHouse | ACCEPTED | P0 |

> Note: ADR-008 ACCEPTED* = accepted in principle; counsel countersign still required before any copyleft reuse (permissive-only rule stays in force).

## 14. Deviations from plan (append; never delete)
| Date | Task | Planned | Actual | Reason | ADR |
|---|---|---|---|---|---|

## 15. Change log (append; newest last)
| Date | Task ID | Change summary |
|---|---|---|
| 2026-10-13 | GATES-FIX | fmt reformats + `#[allow(non_snake_case)]` on test mods (traceability per TESTING.md §2); gates now: fmt PASS, clippy PASS, check PASS, test BLOCKED (no link.exe). No interface change. |
| 2026-10-13 | PHASE-PLAN | Created `docs/phases/PHASE-0.md` (E01–E04) + `docs/phases/PHASE-1.md` (E01–E08) from SRS §16; P1-E01-T01 IN-PROGRESS, P1-E03-T01 stub noted. Docs-only, no runtime change. |
| 2026-10-13 | PHASE-PLAN-2 | Added PHASE-2/3/4 stubs (all PLANNED); `git init` (no commits); Cargo.lock untracked. P1-E01-T02 blocked on ADR-009/Q-003; P1-E02 blocked on ADR-011/012. |
| 2026-10-13 | GITIGNORE+BASELINE | Expanded `.gitignore` (Rust/Node/env/logs/tofu/OS/IDE; lockfiles kept tracked; verified via `git check-ignore`); initial commit 2011064 on `main` (33 files, tree clean). |
| 2026-10-13 | P1-E05-T04-PARTIAL | `packages/sdk-js` scaffold (errors.ts, client.ts, index.ts; node:test 15/15 green; tsc strict green; 0 runtime deps). Typed resources deferred to P1-E03-T02. Merged to main. |
| 2026-10-13 | SDK-GATES | TS quality gates for sdk-js: eslint (recommended+type-checked+security, 0 errors) + prettier (clean); 8 devDeps pinned ≥14d per AGENT §6. Merged to main. |
| 2026-10-13 | ADR-SPIKES | Drafted ADR-009/011/012 as PROPOSED (ADR-011 recommends Fastify per SRS §10.1; 009/012 record documented constraints, decisions left to human). No building on PROPOSED ADRs. |
| 2026-10-13 | ADR-SPIKES-2 | Drafted ADR-006/008/013/014/016 as PROPOSED (013: NATS+PG queues; 014: KMS envelope+Vault-class; 016: OTel+Prom+ClickHouse+Grafana; 006 defers to ADR-009; 008 needs counsel). |
| 2026-10-13 | ADR-DECISIONS | Human: AWS eu-central-1 initial region; IdP-first platform auth (selective dogfood). Recorded in ADR-009/012 (+006/014 follow-ons). |
| 2026-10-13 | ADR-ACCEPT | All 8 drafted ADRs Accepted (008: in principle, counsel countersign outstanding). Unblocked P1-E01-T02 (AWS eu-central-1 IaC) and P1-E02 (Fastify control plane). |
| 2026-10-13 | P1-E02-T01-PARTIAL | Fastify scaffold `services/control-plane` (health/openapi/orgs-validate; AJV strict overrides; 7 tests green). Auth + persistence deferred. Merged to main. |
| 2026-10-13 | P1-E02-T03-PARTIAL | `src/keys.ts` pure key classification + FR-API-014 matrix + browser guard (7 tests green, 0 runtime deps). Lifecycle/rotation/HTTP wiring deferred. Merged to main. |
| 2026-10-13 | HELPERS+LIFECYCLE+IAC | `refs.ts`/`pagination.ts`/`key-lifecycle.ts` pure (26 tests green); `infra/tofu` skeleton (versions/variables/provider+README) UNVALIDATED — no tofu/AWS here, not for apply. Merged to main. |
| 2026-10-13 | CI-WORKFLOW | `.github/workflows/ci.yml` (SHA-pinned checkout/setup-node/rust-toolchain, least-privilege, rust+node gates). UNVALIDATED locally (no YAML runner here); first GitHub Actions run decides. Merged to main. |
| 2026-10-13 | CRLF-FIX | `.gitattributes` (`text=auto eol=lf`): Windows checkouts produced CRLF, failing prettier --check in CI. Tree renormalized to LF; all gates re-verified green. |
| 2026-10-13 | ROUTE-WIRING | `GET /v1/projects/:ref` (pattern schema + branded re-parse) and `GET /v1/orgs` (strict page_size/cursor parsing, unknown query keys rejected); 30 tests green; 501s until DB. Merged to main. |
| 2026-10-13 | TEST-KIT | `packages/test-kit` (mulberry32, FakeClock, synthetic tenants; 6 tests green; no new deps). Prep for P1-E08-T01 isolation suite. Merged to main. |
| 2026-10-13 | STUDIO-SCAFFOLD | `apps/studio` Vite+React shell (health card loading/ok/error, lib helpers, 6 tests + build green, 0 lint errors). Editors deferred. Merged to main. |
| 2026-10-13 | LINTER-V1 | `packages/policy-linter` heuristic text rules (7 + set check, 9 corpus tests green; ReDoS shapes fixed as linear scan). pgTAP emit + parser engine deferred. Merged to main. |
| 2026-10-13 | SDK-CONTRACT | Real-SDK↔live-API loopback test (health correlation, error passthrough, client-side key reject); `file:` devDep; CI matrix +sdk-js. Merged to main. |
| 2026-10-13 | GATEWAY-KEYS | `kestrel-common::keys` (prefix parse, FR-API-014 matrix, browser guard) + gateway header parsing + 400-on-malformed-key; 9 unit tests green on CI. Merged to main. |
| 2026-10-13 | CI-GREEN | First green Actions run (gateway-keys branch): Rust suite incl. 9 new tests + node gates pass on windows-latest (relayed). Local linker gap now covered by CI. Merged to main. |
| 2026-10-13 | PGTAP-EMIT | Findings-to-pgTAP renderer (quote-escape, NUL reject, plan-count invariant, 14 tests green). Leading-index rule + parser engine still deferred; merged via PR #2. |
| 2026-10-15 | DATA-API-SCAFFOLD | `crates/data-api` pure `plan_select` (FR-API-002/003 partial): schema allow-list + `[a-z0-9_]` charset gate + single-statement + bounds (63/64/1000); values never rendered (param shape reserved); 7 tests written, `cargo fmt/clippy/check` green, execution pending CI. Filters/execution/HTTP/RLS deferred. Merged via PR #4 (`task/P1-E03-T02-data-api-scaffold`). |
| 2026-10-13 | GATEWAY-401 | Secret-from-browser → 401 `auth.invalid_credentials` wired in gateway (SRS §19.2 defence-in-depth; health stays public). Merged to main (PR #1). |
| 2026-10-13 | CI-GREEN-2 | Second green run (browser-guard branch): 401 matrix + all suites pass (relayed). Merged to main (PR #1). |
| 2026-10-13 | RATE-LIMITS | Gateway token bucket (100 burst/10rps per IP, deny-when-full, health exempt) + 429 `gateway.rate_limited` (retryable) with `Retry-After`. Merged to main (PR #1). |
| 2026-10-15 | READ-TIMEOUT | Gateway `handle_stream` extraction: 10s read timeout (slowloris) + 10s write timeout (slow-consumer) + 8k bounded read + empty-read early-Ok; 3 loopback tests (health 200, gone-away Ok, 100ms timeout errs). `cargo fmt/check/clippy` green; test execution pending CI (no local linker). Merged via PR #3 (`task/P1-E03-T01-read-timeout`). |
| 2026-10-15 | READ-TIMEOUT-FIX | First RED CI (`cargo test` on windows-latest): health loopback deadlocked on `read_to_end` (server never closed; fixed with `drop(server)` mirroring production `connection: close`) + bare-drop RST risk on Windows (fixed with `shutdown(Write)`). No prod-code change, tests only. Pushed on `task/P1-E03-T01-read-timeout`, CI re-run pending. |
| 2026-10-15 | DATA-API-FILTERS | `plan_select_where` + `FilterOp` allow-list (`eq/neq/gt/gte/lt/lte`, text parsed via `parse_filter_op`, rendering from enum only) + `$n` positional params (`param_count` = conjunct count, values never in plan) + `MAX_FILTERS` 16; 7 new tests, `cargo fmt/clippy/check` green, execution pending CI. `LIKE` + execution/HTTP/RLS deferred. Merged via PR #5 (`task/P1-E03-T02-planner-filters`). |
| 2026-10-15 | DATA-API-ORDER-BY | `plan_select_full` + `SortDir`/`SortKey` allow-list (`asc/desc` via `parse_sort_dir`, rendering from enum only) + `MAX_SORT_KEYS` 4; `plan_select_where` now delegates with empty order (prior tests untouched); 5 new tests, gates green, execution pending CI. Keyset cursors + execution/HTTP/RLS deferred. Merged via PR #6 (`task/P1-E03-T02-order-by`). |
| 2026-10-15 | DATA-API-KEYSET | `KeysetBound` single-column seek anchored to first sort key (`ASC`→`>`, `DESC`→`<`, else `KeysetOrderMismatch` fail-closed; cursor value executor-bound, never in plan) + `Schema` snapshot struct (fixes clippy `too_many_arguments` on 8-arg builder); 5 new tests (23 total), gates green, execution pending CI. Row-values + execution/HTTP/RLS deferred. Merged via PR #7 (`task/P1-E03-T02-keyset`). |
| 2026-10-15 | LINTER-LEADING-INDEX | `missing-leading-index` rule (FR-DB-011): `auth.uid()` equality columns must lead an index when `PolicyDef.indexes` supplied (silent without metadata); `uidEqualityColumns` linear scan handles wrapped/qualified/reversed forms, no ReDoS shapes; 7 corpus tests, 21/21 green locally (test/typecheck/lint-0-errors/format). Parser engine deferred. Merged via PR #8 (`task/P1-E05-T03-leading-index`). |
| 2026-10-15 | CLI-SCAFFOLD | `crates/cli` `kestrel` binary (FR-DX-001/003 partial): pure `args::parse` (flags anywhere, 64-arg cap, static errors) + `init`/`status` with gated single-segment names + `--json` envelopes + stable `cli.*` codes; `init_at`/`status_at` absolute-path cores (no `set_current_dir` in tests); 11 tests, `cargo fmt/clippy/check` green, execution pending CI. login/dev/migrate/typegen/deploy deferred. Merged via PR #10 (`task/P1-E05-T01-cli-scaffold`). |
| 2026-10-15 | SDK-TYPED-RESOURCES | `SelectBuilder` + `client.from<Row>()` (FR-DX-002): keyof-typed columns, planner-mirror bounds (63/64/16/4/1000), opaque values, JSON-serializable check, validated `SelectDescriptor`; no `execute()` until the HTTP contract lands (no wire format invented). 10 tests, 25/25 green locally (test/typecheck/lint-0-errors/format). Merged via PR #9 (`task/P1-E05-T04-typed-resources`). |
| 2026-10-15 | DATA-API-LIKE | `FilterOp::Like/Ilike` with mandatory `ESCAPE '\'` (never DB-default-dependent; patterns bind as values, wildcards intentional) + SDK `like/ilike` parity (`FILTER_OPERATORS`, error text, 1 test); Rust render/parse tests + SDK 26/26 green locally, Rust execution pending CI. Literal-match escaping + execution/HTTP/RLS deferred. Merged via PR #11 (`task/P1-E03-T02-like-ops`). |
| 2026-10-15 | MIGRATE-MANIFEST | `crates/migrate` (FR-DB-005/010 partial): `NNNN_name.sql` parsing + order/dup/gap manifest validation + word-bounded lock-risk scan (`Danger`: TRUNCATE/DROP/WHERE-less DELETE; `Caution`: ALTER/non-CONCURRENT index/new constraint); 10 tests, gates green, execution pending CI. Checksums/runner/drift deferred. Merged via PR #12 (`task/P1-E05-T02-manifest`). |
| 2026-10-15 | GATEWAY-METHOD-GATE | Request-line gate in `handle_stream` (FR-API-001 hardening): listed methods + HTTP/1.0/1.1 only, else 400 `gateway.bad_request` (new registry code, additive) before routing/keys/limits; `FOO /health` and HTTP/2 fail closed. 3 tests incl. loopback smuggling case. Gates green, execution pending CI. JWT/caps/signed-context still deferred (human crypto decisions). Merged via PR #13 (`task/P1-E03-T01-method-gate`). |
| 2026-10-15 | GATEWAY-413 | Full 8 KiB buffer without a header terminator → 413 `gateway.payload_too_large` (new registry code, additive) instead of parsing a truncated prefix; byte-level terminator check pre-decoding. 3 tests incl. 8 KiB loopback flood. Gates green, execution pending CI. Stacked on method-gate; Merged via PR #14 (`task/P1-E03-T01-payload-too-large`). |
| 2026-10-15 | MIGRATE-PLAN | `kestrel migrate plan [dir]` (FR-DB-005): dry-run manifest (files/skipped/gaps) + aggregated risks with `--json`, wiring `kestrel-migrate` into the CLI (path dep, no new external deps); cwd-scoped gated dirs (`..`/absolute/`:` rejected, incl. the Windows `/abs` hole); 6 CLI tests (plan/args), gates green, execution pending CI. Checksums/runner/drift/`apply` deferred. Merged via PR #16 (`task/P1-E05-T02-migrate-plan`). |
| 2026-10-15 | LINTER-PARSER-ASSIST | `src/parse.ts` tokenizer + focused `CREATE POLICY`/`VIEW` parser with source offsets (FR-PS-009 groundwork); wired as table-attribution fallback in `tableOf` (quoted names now attributed, unquoted path unchanged); 11 tests, 32/32 green locally (test/typecheck/lint-0-errors/format). Full engine/simulator deferred to Phase 2. Merged via PR #17 (`task/P1-E05-T03-parser-assist`). |
| 2026-10-15 | ERROR-CODE-CONSISTENCY | Audit found 9 emitted-but-unregistered codes + 4-code SDK drift: registered `control.*`/`cli.*` (22 total, unique) and synced SDK `KNOWN_ERROR_CODES`; new `contract-errors.test.ts` pins SDK⊆registry + shape/uniqueness. 29/29 green locally. Merged via PR #18 (`task/P1-E05-T04-error-code-consistency`). |
| 2026-10-15 | PROJECT-LIFECYCLE | Pure project state machine (FR-PL-001..008/FR-OP-001 partial): 6 states, idempotent same-state replays emitting null audit events, `AuditEvent` descriptors for the future audit writer; immutable records, injected time. 6 tests, 39/39 green locally. Persistence/operator/audit-store deferred. Merged via PR #19 (`task/P1-E02-T01-project-lifecycle`). |
| 2026-10-15 | DATA-API-IN | `FilterOp::In(n)` enum payload (no struct churn, no new args): consecutive `$n` numbering across mixed filters, `MAX_IN_LIST` 100 + `BadInList`, keyset binds after all list values; SDK `in` array rule (1..100) + parity tests. Rust compile-green (execution pending CI), SDK 30/30 green locally. Merged via PR #20 (`task/P1-E03-T02-in-operator`). |
| 2026-10-15 | DATA-API-ISNULL | `IsNull`/`IsNotNull` binding zero params (`= NULL` never matches, so equality is refused for nulls); numbering/keyset skip them; SDK `whereNull()`/`whereNotNull()` with `where()` rejecting null ops. Rust 30 + SDK 31 tests ALL EXECUTED LOCALLY green (gnu toolchain era). Merged via PR #21 (`task/P1-E03-T02-is-null`). |
| 2026-10-17 | DATA-API-MUTATIONS | `plan_insert`/`plan_update`/`plan_delete` (FR-API-002/003 partial): allow-listed target columns + optional `RETURNING`, duplicate-target rejection, `WHERE` mandatory for UPDATE/DELETE (`MissingFilter`, ER-SF-008 fail-closed); shared conjunct renderer extracted from SELECT (numbering unchanged); 10 new tests, 40 in crate / 106 workspace green locally (gnu toolchain). Upsert/execution/HTTP/RLS deferred. Merged via PR #22, stacked on `task/P1-E03-T02-is-null`. |
| 2026-10-17 | SDK-MUTATIONS | `packages/sdk-js` `MutationBuilder` + `client.insert/update/delete` mirror `plan_insert/update/delete`: typed `Partial<Row>` records → opaque positional values, 1..=64 schema-member targets, optional `returning`, `WHERE` REQUIRED at `build()` for update/delete (insert refuses `where`); extracted shared `normalizeSchema`/`checkMember`/`addFilter`/`addNullFilter` (SelectBuilder output unchanged). 15 new tests; `npm test` 46/46 + `tsc --noEmit` + eslint 0 errors + prettier clean locally; merged via PR #22. |
| 2026-10-17 | DATA-API-UPSERT | `plan_upsert` (FR-API-012): `INSERT … ON CONFLICT (<target>) DO NOTHING \| DO UPDATE SET "c" = EXCLUDED."c"`; target REQUIRED (bare `ON CONFLICT` refused), allow-listed/bounded/no-dup target, SET and `RETURNING` lists, `param_count` = insert columns; shared insert head extracted from `plan_insert`. 10 new tests, 50 in crate / 116 workspace green locally (gnu toolchain). + SDK `UpsertBuilder`/`client.upsert` (required `on`, `action`, `set`; 13 tests, SDK 59/59). Execution/HTTP/RLS deferred. Merged via PR #23 (`task/P1-E03-T02-upsert`). |
| 2026-10-17 | DATA-API-LIKE-ESCAPE | Literal-match escaping (FR-API-003 / SEC-CODE-02): `LIKE_ESCAPE_CHAR` (`\`) + `escape_like_literal` — prefixes `%`, `_` and the escape char itself with the escape character, the complement of the verbatim `like`/`ilike` operators and using the same escape char the planner pins. Pure/total/bounded (output ≤ 2× chars). 5 new tests incl. a hostile-input fuzz corpus (round-trip decode back to the literal, no amplification, no panic), 55 in crate / 121 workspace green locally (gnu toolchain). + SDK `escapeLikeLiteral` mirror (rejects non-strings) + 6 tests (SDK 65/65). Multi-column keysets/bulk/execution/HTTP/RLS deferred. Merged via PR #24 (`task/P1-E03-T02-like-escape`). |
| 2026-10-17 | DATA-API-BULK-INSERT | `plan_bulk_insert` (FR-API-012 batch/bulk): multi-row `INSERT … VALUES (…), … [RETURNING …]` sharing one column list; `MAX_BULK_ROWS` 1000 (64 × 1000 ≤ Postgres' 65 535 bind-param limit) + `BadBulkRows` fail-closed; row-major `$n` numbering, `param_count == columns × rows`; shared `append_insert_target` extracted from `plan_insert` (existing output unchanged). 6 new tests, 61 in crate / 127 workspace green locally (gnu toolchain). + SDK `BulkInsertBuilder`/`client.bulkInsert` (rows must share columns, row-major values, `returning`; 7 tests, SDK 72/72). Execution/HTTP/RLS deferred. Merged via PR #25 (`task/P1-E03-T02-bulk-insert`). |
| 2026-10-17 | LINTER-PARSER-ENGINE | `packages/policy-linter`: the focused parser (`parse.ts`) now DRIVES the structural rules — policy table/command (`FOR`)/roles (`TO`) and view `security_invoker` come from real tokens, so comments, string literals, and dollar-quoted bodies can no longer fool them; text heuristics remain as a fail-closed fallback when `parseSource` returns null. `lintPolicyStatement`/`lintViewStatement` take the parsed form; `lintSql` dispatches parser-first then falls back. 7 new tests (comment/string-fooled cases + fallback + quoted-table attribution), 39/39 green locally (test/typecheck/lint-0-errors/format). Full expression engine (simulator, generated tests) is Phase-2. Merged via PR #27 (`task/P1-E05-T03-parser-engine`). |
| 2026-10-17 | LINTER-EXPRESSION-BODY | `packages/policy-linter`: the expression rules (`user_metadata`, null-unsafe uid, unwrapped helpers) and the uid-equality column extractor now scan the parsed policy body (`USING` + `WITH CHECK`) instead of the whole statement, so identifiers in the policy NAME and comments before the body no longer trigger them; text whole-statement fallback retained when `parseSource` returns null. New `policyExpressionText`/`uidColumnsOf`; `lintPolicySet` index check uses the body. 6 new tests (3 red first: name-in-body, header-comment, body-only index columns), 45/45 green locally (test/typecheck/lint-0-errors/format). Comments *inside* the body and the full expression engine remain future work. Merged via PR #28 (`task/P1-E05-T03-expression-body`). |
| 2026-10-17 | LINTER-COMMENT-SAFE-BODY | `packages/policy-linter`: new `stripComments` (`parse.ts`, linear, quote/dollar-quote-aware — blanks `--`/`/* */` but copies strings, quoted identifiers, and dollar-quoted bodies verbatim) is applied to the parsed policy body before the expression rules run, so a comment *inside* `USING`/`WITH CHECK` can no longer fool them. Deliberately not a naive regex stripper: comment markers inside a string literal are preserved (test pins it). Exported from the public surface. 8 new tests (3 for `stripComments` incl. dollar-quote/string cases, 5 for the body), 53/53 green locally (test/typecheck/lint-0-errors/format). Full expression engine (simulator, generated tests) remains Phase-2. Merged via PR #29 (`task/P1-E05-T03-comment-safe-body`). |
| 2026-10-17 | DATA-API-MULTI-KEYSET | Multi-column keyset seek (ARCHITECTURE.md §9 / FR-API-003): new `Keyset { columns }` + `plan_select_keyset` rendering a row-value comparison `("a", "b") > ($n, $n+1)` for a non-empty leading prefix of the sort keys, uniform direction only (`KeysetNonUniformDirection` otherwise, fail closed — the `OR`-expansion form is not planned). Shared seek core extracted as a private `plan_select_seek`; `plan_select_full` (single-column) delegates, existing SQL unchanged. 6 new tests, 67 in crate / 133 workspace green locally (gnu toolchain). + SDK variadic `keyset(...columns)` + `keysetColumns` descriptor field, prefix/direction guards (1 new test, SDK 73/73). Execution/HTTP/RLS deferred. Merged via PR #26 (`task/P1-E03-T02-multi-keyset`). |
| 2026-10-17 | CLI-COMPLETIONS | `crates/cli` shell completion (FR-DX-009: single static binary + JSON mode + shell completion): new `completions <shell>` command (`bash`/`zsh`/`fish`/`powershell`|`pwsh`, else fail-closed) emitting a static completion script from `completion.rs` (compile-time text — no user input reaches the script). `ShellKind` enum in `args` (renamed from `Shell` to satisfy clippy `enum_variant_names`); help + JSON `--help` surface list the new command. 2 new parse tests + 2 completion tests, cli 21 / workspace 137 green locally (fmt/clippy-D-warnings/test, gnu toolchain). `login`/`dev`/`types gen`/etc. still deferred. Merged via PR #30 (`task/P1-E05-T01-completions`). |
| 2026-10-17 | CLI-LOGIN-DEVICE-FLOW | `crates/cli` device-authorization flow (RFC 8628; FR-DX-001 `init`/`login`/`link`): new pure state machine `login::LoginFlow` — gated/bounded grant (`DeviceGrant::new`: user/device-code charset+length, `https`/loopback URI, `expires_in` cap, poll `interval` default 5 s clamped 1..=60), poll results (`VerifyResult`: authorized/pending/`slow_down`/denied/`expired_token`), `slow_down` widens by 5 s capped at 60 s, elapsed-based expiry (an `authorized` landing exactly on the deadline wins), terminal outcomes idempotent; generic driver `login::run_login` (bounded ≤720 polls) over an injectable `Transport`, plus a `commands::login()` that injects `UnavailableTransport` (no network until the auth service lands, ADR-012) and fails closed as new stable code `cli.not_implemented`. `login` added to argv/help/JSON-help/completions; the machine is exposed as library API (`src/lib.rs`) so a not-yet-wired pure core is not bin dead code. Never prints tokens (SEC-LOG-01). 13 new tests (11 machine + parse + command), cli 34 / workspace 150 green locally (fmt/clippy-D-warnings/test, gnu toolchain). Real HTTP transport deferred. Merged via PR #31 (`task/P1-E05-T01-login-device-flow`). |
| 2026-10-17 | MIGRATE-ROLLOUT-ORDER | `crates/migrate` `assess_risk` now also flags FR-DB-010's third risk class, **incompatible rollout order** — shapes that are safe on a quiesced database but break the PREVIOUS release still running during a rolling deploy: `RENAME` (old release reads the old name) and `ALTER … NOT NULL` without `DEFAULT` (rejects old writers), both `Caution`. New private `contains_phrase` (word-boundary multi-word match, linear/no-regex, ReDoS-proof by construction). Tests-first: 2 new tests (rollout-order shapes flagged; `CREATE TABLE … NOT NULL` + defaulted add + `renamed_at` identifier pass quiet), 12 in crate / 152 workspace green locally (fmt/clippy -D warnings/test, gnu toolchain). Checksums/runner/drift still deferred. Via PR #33 (`task/P1-E05-T02-rollout-order-risk`). |
| 2026-10-17 | MIGRATE-ROLLBACK-NOTES | `crates/migrate` `assess_risk` findings now carry a suggested **rollback note** (CODING_STANDARDS.md §1: every migration needs a lock-risk and a roll-back note) — data-loss shapes point at the pre-apply restore point; lock/DDL shapes give the inverse operation; rollout-order shapes give the inverse for old code. `RiskFinding` gains `rollback`, surfaced by `kestrel migrate plan` (a second text line + JSON `rollback` field). 2 new migrate tests + 2 CLI assertions; migrate 14 / cli 34 / workspace 154 green locally (fmt/clippy -D warnings/test, gnu toolchain). Via PR #33 (`task/P1-E05-T02-rollout-order-risk`). |
| 2026-10-17 | CONTROL-STORE | `services/control-plane`: new in-memory `ControlStore` (`src/store.ts`) — the faithful stand-in for the SRS §11.2 control schema before the control database lands. Owns organisations (`id`/`name`/`plan`/`created_at`) and projects (`id`/`org_id`/`ref`/`region`/`tier`/`lifecycle`/`generation`/`created_at`), referential check (`org_id` must exist) and `ref` uniqueness (SRS CHECK `^[a-z0-9]{20}$`), insertion-ordered keyset `listOrgs`, and a bounded audit log (SRS §11.1: actor/action/target/time). Delegates lifecycle rules to `project-lifecycle.ts` (still the single source of transition truth); a real transition bumps `generation` and appends an audit record, an idempotent same-state replay is silent. Injected id/ref factories (default `crypto.randomUUID()` and a 20-char CSPRNG `[a-z0-9]` ref) and injected `now`; generated ids/refs are re-validated, capacities fail closed, `region` default `eu-central-1` (ADR-009). 12 tests, control-plane 51/51 green locally (test/typecheck/lint-0-errors/format). Persistence and HTTP route wiring still deferred. Opened via PR #36 (`task/P1-E02-T01-control-store`). |
| 2026-10-17 | IDEMPOTENCY-STORE | `services/control-plane/src/idempotency.ts` — pure, in-memory, bounded idempotency store (SRS §11.4 `Idempotency-Key` + 24 h replay window; FR-PL-003, FR-API-012): `begin(scope,key,requestHash,now)` → `started`/`in_progress`/`replay(response)`/`conflict`, `complete(...)` stores the response (false on a lost/expired claim), entries expire half-open on the window and the map is capped (`MAX_ENTRIES`, oldest evicted). Scope+key NUL-joined (control chars rejected, so it cannot be forged); injected `now` (deterministic). No HTTP mapping, no error-code churn (plain union outcomes). 9 tests; control-plane 48/48 + tsc + eslint 0 errors + prettier green locally. Via PR #35 (`task/P1-E02-T01-idempotency-store`). |
| 2026-10-17 | KEY-CONTRACT-FIXTURE | Cross-language key-classifier contract (FR-API-013/014): new shared fixture `packages/schemas/api-keys.txt` (TSV; `<EMPTY>`/`<OVERLONG>` tokens) is asserted by BOTH implementations — `crates/common/src/keys.rs` (`include_str!`, 3 tests) and `services/control-plane/test/key-contract.test.ts` (`node:fs`, 3 tests) — so the publishable/secret prefix parsing, key→role matrix, browser heuristic and secret guard cannot drift (previously a documented follow-up). Reviewed eslint-security false-positive note added (no rule disabled). common 21 / workspace 153 Rust + control-plane 42/42 TS green locally (fmt/clippy -D warnings/test; typecheck/lint-0-errors/format). Via PR #34 (`task/P1-E02-T03-key-contract-fixture`). |
| 2026-10-17 | MIGRATE-DRIFT-DIFF | `crates/migrate`: new pure `diff_applied(manifest, applied)` + `Drift { pending, unknown, out_of_order }` (FR-DX-004 "schema drift detection and migration diffs"). Compares a validated `Manifest` against the ordered versions a target database has recorded (`schema_migrations.version`, oldest first; caller's snapshot — no I/O, no DB). `pending` is manifest order; `unknown` (applied but absent from the manifest: hand-applied or removed file) and `out_of_order` (an applied-known version numbered earlier than an already-applied one) are drift, `has_drift`/`is_synced` describe the state. Duplicate/oversized applied lists are `ManifestError`s, not drift. Checksum drift stays deferred (FR-DB-005 names no hash algorithm; needs an ADR). 5 new tests (crate 17/17 after merging main's rollout-order work), fmt/clippy-D-warnings/test green locally (gnu toolchain). Opened via PR #37 (`task/P1-E05-T02-drift-diff`). |
| 2026-10-17 | IDENTIFIER-CONTRACT-FIXTURE | Cross-language identifier-charset contract (FR-API-002, SEC-CODE-01): new shared fixture `packages/schemas/identifiers.txt` (TSV; `<EMPTY>`/`<MAX>`=63 `a`/`<OVERLONG>`=64 `a` tokens) is asserted by BOTH implementations — `crates/data-api::is_safe_identifier` (`include_str!`, 1 test) and the SDK client-side twin `packages/sdk-js::isValidIdentifier` (now an exported predicate backing `checkIdentifier`; `node:fs`, 1 test) — so the planner gate and the SDK can never accept different identifiers (previously only "mirrored" constants with no test binding them). 24 cases incl. leading-digit, uppercase, space/dot/hyphen/semicolon/quote/`;`/`$`/`%`, empty, the 63/64 boundary, and non-ASCII. data-api 68/68 Rust + SDK 74/74 TS green locally (fmt/clippy-D-warnings/test; tsc; lint 0 errors — 3 reviewed timing-attack false-positive warnings documented in-file; prettier). Opened via PR #38 (`task/P1-E03-T02-identifier-contract`). |
| 2026-10-17 | PROJECT-REF-CONTRACT-FIXTURE | Cross-language project-ref contract (SRS §11.2 `^[a-z0-9]{20}$`, ARCHITECTURE.md §9 routing handle): new shared fixture `packages/schemas/project-refs.txt` (TSV; `<EMPTY>`/`<SHORT>`=19/`<LONG>`=21 tokens) is asserted by BOTH implementations — `crates/common::is_valid_project_ref` (`include_str!`, 1 test) and `services/control-plane/src/refs.ts::parseProjectRef` (`node:fs`, 1 test) — so the routing handle can never be accepted by one side and rejected by the other. 14 cases incl. all-digits, uppercase, the 19/21-char boundaries, `-`/`_`/space/`!`/`;`, and non-ASCII. Also de-duplicates a `P1-E02-T01` row in `docs/phases/PHASE-1.md` left by the #35/#36 merge. common 22/22 Rust + control-plane 64/64 TS green locally (fmt/clippy-D-warnings/test; tsc; lint 0 errors; prettier). Opened via PR #40 (`task/P1-E02-T01-project-ref-contract`). |
| 2026-10-17 | IDEMPOTENT-PROVISIONER | `services/control-plane`: new `ProjectProvisioner` (`src/project-provisioner.ts`) composing the pure `ControlStore` with the pure `IdempotencyStore` — the first wired-together control-plane service (FR-PL-003 + SRS §11.4). `provision(input, key, requestHash, now)` guarantees create-exactly-once per `(org, key)`: first call creates the project and stores its `ref` as the idempotency response; a replay with the SAME hash returns the SAME project with NO side effects (no second project, no duplicate audit); a reused key with a different hash is a `conflict`; an in-flight key is refused. Scope is `projects.create:<orgId>` (keys never leak across tenants); on a FAILED create the in-flight claim is released via the new `IdempotencyStore::abort` (so a corrected retry with the same key re-runs instead of being stuck `in_progress`); `abort` never un-does a completed key. 9 provisioner tests + 2 `abort` unit tests, control-plane 75/75 TS green locally (tsc; lint 0 errors; prettier). HTTP mapping + persistence still deferred. Opened via PR #42 (`task/P1-E02-T01-idempotent-provisioner`). |
| 2026-10-17 | DOCS-DEDUPE-P1-E05-T02 | `docs/phases/PHASE-1.md`: merged two duplicated `P1-E05-T02` task rows (one carrying the rollout-order + rollback-notes slices from PR #33/#41, one carrying the drift slice from PR #37) into a single row so the status cell is chronological and conflict-free. A stacking artifact: two PRs based on the same branch each rewrote the row and both merged. No code change; docs-only reconciliation. Verified the rest of `PHASE-1.md`, `ARCHITECTURE.md` §15, and `MEMORY.md` have no other duplicated rows/entries. Opened via PR #44 (`task/DOCS-dedupe-p1-e05-t02`). |
| 2026-10-17 | LIKE-ESCAPE-CONTRACT-FIXTURE | Cross-language contract fixture `packages/schemas/like-escapes.txt` (22 cases), asserting that `crates/data-api::escape_like_literal` and the SDK `escapeLikeLiteral` escape EXACTLY the same characters (`%`, `_`, and the escape char `\`) so a client-prepared pattern and the server-side planner can never disagree about what "matches literally" means (FR-API-003). Consumed by `crates/data-api/src/lib.rs` (`include_str!`, 1 test) and `packages/sdk-js/test/like-escape-contract.test.ts` (`node:fs`, 1 test); same TSV pattern as the identifier/project-ref/key fixtures. data-api 69/69 Rust + SDK 75/75 TS green locally (fmt/clippy -D warnings/test; tsc; lint 0 errors; prettier). Opened via PR #45 (`task/P1-E03-T02-like-escape-contract`). |
| 2026-10-17 | FILTER-OPS-CONTRACT-FIXTURE | Cross-language allow-list fixture `packages/schemas/filter-ops.txt` (40 cases), asserting `crates/data-api::{parse_filter_op,parse_sort_dir}` and the SDK `FILTER_OPERATORS`/`SORT_DIRECTIONS` accept EXACTLY the same operator text (`eq|neq|gt|gte|lt|lte|like|ilike|in|isnull|isnotnull`) and sort directions (`asc|desc`), rejecting the same uppercase/spaced/punctuated/injection variants (FR-API-003). Consumed by `crates/data-api/src/lib.rs` (`include_str!`, 1 test) and `packages/sdk-js/test/filter-ops-contract.test.ts` (`node:fs`, 1 test). data-api 70/70 Rust + SDK 76/76 TS green locally (fmt/clippy -D warnings/test; tsc; lint 0 errors; prettier). Opened via PR #46 (`task/P1-E03-T02-filter-ops-contract`). |
| 2026-10-17 | PAGINATION-BOUNDARY-HELPERS | `services/control-plane/src/pagination.ts`: composed the existing opaque-cursor primitives into the pure HTTP-boundary helpers the `GET /v1/orgs` route needs — `parsePageParams(query, max, defaultSize)` turns untrusted `limit`/`cursor` query params into a bounded `PageRequest { limit, after }` (missing `limit` → default 50; malformed cursor / non-record query fail closed), and `buildPage(rows, limit, keyOf)` implements the `limit + 1` over-fetch pattern, returning at most `limit` rows plus an opaque cursor encoding the last returned row's seek key (or `null` when exhausted). `Array.isArray` is checked through a plain boolean predicate (not a type guard) so the generic `T` is not narrowed to `any[]`. 9 tests; control-plane 84/84 TS green locally (tsc; lint 0 errors; prettier). HTTP route wiring still deferred. Opened via PR #47 (`task/P1-E02-T01-pagination-boundary`). |
| 2026-10-17 | DOCS-DEDUPE-PGTAP-EMIT | `ARCHITECTURE.md`: removed a duplicated `PGTAP-EMIT` changelog row (same 2026-10-13 pgTAP-renderer entry worded twice) left behind by an earlier stacked+mirror double-merge. No code change. Root cause + prevention recorded as MEMORY §0.8 (hard rule: always branch from latest `origin/main`, never stack; one branch = one PR) and MEMORY §5 DOCS-DUP; verified `ARCHITECTURE.md`, `docs/phases/PHASE-1.md`, and `MEMORY.md` now have zero duplicate rows/entries. Opened via PR #48 (`task/DOCS-dedupe-pgtap-emit`). |
| 2026-10-17 | CONTROL-STORE-LIST-PROJECTS | `services/control-plane`: `ControlStore.listProjects(orgId, limit, cursor?)` — insertion-ordered, org-scoped keyset page of a single organisation's projects (cursor = last project id), mirroring the existing `listOrgs` page contract (`Page<StoredProject>`, `nextCursor` null when exhausted). The organisation must exist and a supplied cursor must name a project that belongs to that org (a foreign or unknown id fails closed), so a page can never leak another tenant's projects. 2 tests (scoping + cursor pagination; unknown-org / bad-limit / foreign-cursor / bad-cursor rejection); control-plane 86/86 TS green locally (tsc; lint 0 errors; prettier). HTTP list route wiring still deferred. Opened via PR #49 (`task/P1-E02-T01-list-projects`). |
| 2026-10-17 | KEY-REGISTRY | `services/control-plane`: `ControlStore` now owns API-key **metadata** (SRS §11.2; FR-API-011/FR-PL-004) — `createKey` (must reference an existing project; generated id re-validated; starts `active`), `getKey`, `listKeys(projectId, limit, cursor?)` (org-style project-scoped keyset page; foreign/unknown cursor fails closed), `isKeyUsable(id, now)` (grace-aware), `rotateKey` (active → retiring with a bounded grace window; double rotation fails closed) and `revokeKey` (idempotent; a replayed revoke writes no second audit row). Transitions delegate to `key-lifecycle.ts`; every create/rotate/revoke appends a `key.*` audit record (`system` for create, actor for rotate/revoke). Key *material* (hashing/prefix secret) is deliberately NOT stored. New `maxKeys` bound. 7 tests; control-plane 93/93 TS green locally (tsc; lint 0 errors; prettier). HTTP key routes still deferred. Opened via PR #50 (`task/P1-E02-T03-key-registry`). |
| 2026-10-17 | KEY-ISSUER | `services/control-plane`: new `key-issuer.ts` — `KeyIssuer` composes the key registry with the pure `IdempotencyStore` (mirrors `ProjectProvisioner`) to make API-key creation create-exactly-once per `(project, key)` (FR-API-011, SRS §11.4): first call creates the key and stores its `id` as the idempotency response; a replay with the SAME request hash returns the SAME key with no side effects (no second key/audit); a reused key with a different hash is a conflict; an in-flight key is refused; scope `keys.create:<projectId>` keeps idempotency keys from leaking across projects; a FAILED create releases the in-flight claim (`abort`) so a corrected retry re-runs instead of sticking as `in_progress`; replay resolves the stored id through the registry (fail closed if absent). No HTTP mapping, no key material. 9 tests; control-plane 102/102 TS green locally (tsc; lint 0 errors; prettier). Opened via PR #51 (`task/P1-E02-T03-key-issuer`). |
| 2026-10-17 | AUDIT-PAGINATION | `services/control-plane`: `ControlStore.listAuditPage(limit, cursor?)` reads the audit log (SRS §11.1) in insertion order as a bounded page over the drop-oldest ring — `decodeCursor`/`encodeCursor` opaque cursor names the positional index of the last returned row; a malformed, unknown or out-of-range cursor fails closed (SEC-CODE-07); `listAudit()` snapshot is unchanged. Because the cursor is positional, a held cursor can shift once the ring drops oldest rows, so callers resume from an immediately-preceding page (the HTTP layer does). 8 tests; control-plane 110/110 TS green locally (tsc; lint 0 errors; prettier). Opened via PR #52 (`task/P1-E02-T01-audit-pagination`). |
| 2026-10-17 | MIGRATE-RISK-REPORT | `crates/migrate`: risk report v1 (P1-E05-T02, FR-DB-010) — pure `assess_manifest_risk(manifest, sql_of)` runs `assess_risk` over every migration of a validated `Manifest` in apply order and returns `FileRisk`/`RiskReport`; `RiskReport::{highest,is_clean,blocks_unattended,total_findings}` (a `Danger` entry blocks unattended apply, `Caution` needs review; an empty report means "nothing matched", never "safe to apply" — same honesty rule as `assess_risk` and the policy linter). A version with missing or oversized SQL fails closed via new `ManifestError::MissingSql`. Pure data + std-only; the caller renders it (CLI/PR comment). 5 tests; crate 24/24 Rust green locally (fmt/clippy clean). Opened via PR #53 (`task/P1-E05-T02-risk-report`). |
| 2026-10-18 | RATE-LIMIT-RETRY | `crates/gateway`: the token-bucket limiter now exposes `Limiter::decide(key, now) -> Decision { allowed, retry_after_secs }` so denied requests carry a whole-second `retry-after` hint (SRS §13.x: 429 responses return `retry-after` and a machine-readable reason; FR-RL-001). `retry_after_secs` is the ceiling of the token deficit over the refill rate (≥1 when denied; `0` when allowed, or when the table is full and no time-to-refill is computable). `Bucket::allow` was split into `refill` + consume (behaviour unchanged); `Limiter::check` is now a boolean shortcut over `decide`. 3 tests; gateway 24/24 Rust green locally (fmt/clippy clean). Opened via PR #54 (`task/P1-E03-T01-rate-limit-retry`). |
| 2026-10-18 | CONTROL-HTTP-API | `services/control-plane`: wired the in-memory `ControlStore` (+ `IdempotencyStore`) behind the Fastify app, replacing the 501 stubs (P1-E02-T01/T03). New `src/routes.ts` (`registerRoutes`) implements orgs (`POST`/`GET`/`GET :id`), projects (`POST`, `GET ?org_id=`, `GET :ref`, `POST :ref/transition`), keys (`POST`/`GET :ref/keys`, `GET :id`, `POST :id/rotate`, `POST :id/revoke`) and `GET /v1/audit`; writes require `Idempotency-Key` (SRS §11.4, 24 h replay, `idempotency-replay` header on replay, conflict/in-flight → 409) and are strictly schema-validated (allow-list, no coercion, SEC-CODE-01). New `src/dto.ts` maps store rows to SRS §11.2 snake_case wire shapes (PROVISIONAL pending OpenAPI finalisation; no key material). Errors add `control.conflict` (409); `InputError` maps to 400 centrally. `buildApp({ store, idempotency, now })` is injectable (routes own `Date.now`). `src/openapi.json` now documents every path + success/error schemas (v0.2.0). 6 new HTTP suites (`http-orgs`/`http-projects`/`http-keys`/`http-audit` + helper) and updated `routes`/`orgs` tests. control-plane 139/139 TS green locally (tsc; lint 0 errors; prettier). Opened via PR #55 (`task/P1-E02-T01-control-http`). |
| 2026-10-18 | CONTROL-SDK | `packages/sdk-js` admin client for the control-plane API (P1-E05-T04). New `src/control/` (`ControlClient` + `OrgsResource`/`ProjectsResource`/`KeysResource`/`AuditResource`) mirrors `services/control-plane/src/routes.ts` path-for-path: orgs/projects/keys create+get+list, project transitions, key rotate/revoke, `GET /v1/audit`. Idempotent writes always send an `Idempotency-Key` (generated `idem_…` or caller-supplied) and surface replays via `ControlResponse.replay`; transition/rotate/revoke send none (server is not idempotent there). Reads are fail-closed parsed (`src/control/parse.ts`) and paginate via an async iterator that rejects repeated cursors. Shared transport plumbing extracted to `src/transport.ts` (used by both the project client and the admin client). New `packages/schemas/control-plane.json` pins the wire contract (field sets + enums) and is asserted by BOTH `services/control-plane/test/control-contract.test.ts` (DTO mappers) and `test/control-contract.test.ts` (SDK parsers) so the two cannot drift; `errors.json` gains `control.conflict`. control-plane 142/142 + SDK 100/100 green (tsc; lint 0 errors; prettier). Opened via PR #56 (`task/P1-E05-T04-control-sdk`). |

## 16. Glossary
Control plane, data plane, Tier S/D/E, RLS, JWKS, LSN, PITR, outbox, idempotency key, App Plan, Time Machine, Safety Score, MCP — see SRS Appendix D. Add any new term here when first used.
