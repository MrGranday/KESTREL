# KESTREL — Postgres-based Backend-as-a-Service

[![CI](https://github.com/MrGranday/KESTREL/actions/workflows/ci.yml/badge.svg)](https://github.com/MrGranday/KESTREL/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-stable-dea584.svg)](rust-toolchain.toml)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](CODING_STANDARDS.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

KESTREL is a Backend-as-a-Service built around one idea: **every project gets
its own Postgres database**, fronted by generated REST APIs, authentication,
storage, realtime, functions, and jobs — with spend caps, secure-by-default
policies, undo (Time Machine), and a Simple Mode for non-developers. It targets
Supabase-class capability parity plus deliberate differentiators (cost
transparency, safety score, AI-assisted building with approvals).

> Status note: this repository is in active Phase-1 (Core MVP) development.
> Each component below states what it does today. Anything listed as a next
> step is tracked by task ID in `docs/phases/PHASE-1.md` — no silent gaps.

## How it works

```
Client ──TLS──▶ Edge/CDN/WAF ──▶ Gateway ──mTLS + signed context──▶ Data-plane services
                                    │                                     │
                              verifies keys/JWT,                   data-api, auth,
                              rate limits, caps,                   storage, realtime,
                              signs internal context              functions (Phase 3)
                                    │                                     │ least-privilege roles
                                    └─────────────▶ Project Postgres ◀────┘ grants + RLS last line
```

- **Trust zones:** edge → gateway → data plane → project Postgres, with the
  control plane (orgs, billing, operations) on a separate network that never
  reads customer rows. See `docs/architecture/ARCHITECTURE.md` §6.
- **Keys are opaque and prefixed**, never JWTs: `sb_publishable_…` maps to
  `anon`/`authenticated`, `sb_secret_…` maps to `service_role` (RLS bypass only
  when no user token is present). Header: `apikey`.
- **Errors are structured** per SRS §11.4:
  `{ "error": { "code", "message", "request_id", "retryable" } }` with stable
  codes registered in `packages/schemas/errors.json`. Every response carries
  `x-request-id`.
- **Tenant isolation is a hard invariant:** context derives from trusted
  routing, every new endpoint/table ships with a cross-tenant negative test.

## Repository structure

| Path | Contents |
|---|---|
| `crates/` | Rust workspace: `common`, `gateway`, `data-api`, `cli`, `migrate` |
| `services/` | TypeScript services (`control-plane`) |
| `packages/` | Shared TypeScript packages and contracts (`schemas`, `sdk-js`, `policy-linter`, `test-kit`) |
| `apps/` | User-facing apps (`studio`) |
| `db/` | SQL migrations (`control-plane/`) and project bootstrap template (`project-template/`) |
| `infra/` | Infrastructure-as-code (`tofu/`) |
| `tests/` | Cross-service suites (`contract/`, `isolation/`) |
| `docs/agent/` | AI operating instructions (`AGENT.md`) and durable project memory (`MEMORY.md`) |
| `docs/architecture/` | Living architecture (`ARCHITECTURE.md`) |
| `docs/security/` | Security requirements (`SECURITY.md`) |
| `docs/standards/` | Coding standards, design system, testing strategy |
| `docs/spec/` | Requirements (`SRS_v2.1.md`) |
| `docs/phases/` | Phase plans (`PHASE-0`..`PHASE-4`) |
| `docs/adr/` | Architecture decision records |
| `docs/reports/` | Task reports and the build-status report |
| `.github/workflows/` | CI gates (Rust, per-package TypeScript, Postgres integration) |

Root-level files are limited to `README.md`, the workspace manifests
(`Cargo.toml`, `Cargo.lock`), toolchain/config files, and the `Makefile`.

## Components

### Gateway (`crates/gateway`, Rust)

Edge proxy: request-line validation (listed methods, HTTP/1.x — anything else
is 400 `gateway.bad_request`), opaque key classification (malformed → 400
`gateway.invalid_key`), secret-from-browser rejection (401
`auth.invalid_credentials`, defence in depth), per-IP token-bucket rate limits
(429 `gateway.rate_limited` + `Retry-After`), 10s read/write timeouts, 8 KiB
bounded reads, `x-request-id` on every response. Next: JWT verification (JWKS,
algorithm allow-list), spend-cap checks, signed internal context.

### Data API planner (`crates/data-api`, Rust)

Pure one-statement `SELECT` planner: schema allow-list + lowercase-identifier
charset gate, single-statement output, `WHERE` over six allow-listed operators
plus `LIKE`/`ILIKE` (always with explicit `ESCAPE`), `ORDER BY` over
allow-listed columns/directions, single-column keyset seeks anchored to the
sort order, positional `$n` parameters — values are never rendered into SQL.
Bounds: 63-char identifiers, 64 columns, 16 filters, 4 sort keys, 1000-row
limit. Next: DB execution via the pooler with `SET LOCAL ROLE`, statement
timeouts, HTTP wiring, RLS tests on real Postgres.

### Shared core (`crates/common`, Rust)

Cross-cutting types only: structured errors, UUIDv7 IDs, opaque key
classification (`sb_publishable_`/`sb_secret_`), the FR-API-014 role matrix,
telemetry helpers (`x-request-id`), redaction, limits. No business logic.

### CLI (`crates/cli`, Rust — binary `kestrel`)

Project CLI: `--json` machine-readable envelopes, `init` (creates a gated
project directory with `kestrel.json`, refuses to overwrite), `status` (reads
the config back, rejects foreign files instead of guessing), stable `cli.*`
error codes, exit codes 0/1/2. Next: `login`, `kestrel dev`, migrations,
typegen, deploy.

### Migrations (`crates/migrate`, Rust)

Migration planning layer: `NNNN_name.sql` filename parsing, manifest
order/duplicate/gap validation, and a lock-risk scan (`Danger` for
TRUNCATE/DROP/WHERE-less DELETE; `Caution` for ALTER, non-`CONCURRENT`
indexes, new constraints) — a review aid, not a safety proof. Next: SHA-256
checksums, apply/rollback runner with `lock_timeout`, drift diff.

### Control plane (`services/control-plane`, TypeScript/Fastify)

Platform API: orgs, projects, key metadata, audit. Strict validation
fail-closed AJV settings, paginated `GET /v1/orgs`, `GET /v1/projects/:ref`,
SDK↔API contract tests. Next: authentication, persistence, key lifecycle
HTTP wiring.

### JavaScript SDK (`packages/sdk-js`, TypeScript, zero runtime deps)

Typed errors, hardened client (origin-pinned paths, `apikey`-only key
transport, timeouts, 1 MiB default body cap, structured `KestrelSdkError`),
and a typed select builder (`client.from<Row>()`) whose bounds mirror the
server planner — unknown columns fail at compile time and at runtime. No
`execute()` until the Data API HTTP contract lands. Next: execution,
generated row types.

### Policy linter (`packages/policy-linter`, TypeScript)

Heuristic RLS checks: missing `TO`, `FOR ALL`, UPDATE-without-SELECT,
null-unsafe `auth.uid()`, `user_metadata` use, unwrapped helpers,
views without `security_invoker`, plus `missing-leading-index` (an
`auth.uid()` equality column that leads no index — needs index metadata,
silent without it). Linear-time scans only (no ReDoS shapes), pgTAP emitter
included. Next: parser-based engine.

### Studio (`apps/studio`, React + Vite + TypeScript)

Dashboard shell: health card with loading/ok/error states, typed helpers,
design-system tokens, WCAG 2.2 AA checklist per screen. Next: table/SQL
editors, auth views, trace-correlated logs, usage screens.

### Test kit (`packages/test-kit`, TypeScript)

Deterministic test fixtures: seeded RNG, fake clock, synthetic tenants —
the foundation of the tenant-isolation suite (`tests/isolation`).

### Contracts (`packages/schemas`)

Single source of truth for cross-cutting contracts: `errors.json` (stable
error-code registry), `control-plane.json` (wire field contract) and
`control-plane.openapi.json` (served OpenAPI document), plus the shared
cross-language fixtures (`api-keys.txt`, `identifiers.txt`, `filter-ops.txt`,
`like-escapes.txt`, `project-refs.txt`).

### Infrastructure (`infra/tofu`)

OpenTofu skeleton (AWS `eu-central-1` initial region): versions, variables,
provider. Applies happen in CI-gated environments only, never locally.

## Prerequisites

- Rust stable (`rust-toolchain.toml`; `rustfmt` + `clippy` components)
- Node from `.nvmrc` (currently 24.19.0) — `npm ci` per TypeScript package
- Windows: `make` is optional — every target below shows the direct command

## Build, test, gate

```sh
# Rust: format, lint, typecheck, unit tests
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo check --workspace --all-targets
cargo test --workspace          # needs a linker (runs on CI windows-latest)

# TypeScript (per package in packages/*, services/*, apps/*)
npm ci
npm run typecheck               # tsc --noEmit (strict)
npm test                        # node --test (built-in runner)
npm run lint                    # eslint, 0 errors
npm run format:check            # prettier
```

`Makefile` wraps the Rust gates (`make check`, `make ci`); see
`.github/workflows/ci.yml` for what CI enforces (Rust gates on
windows-latest plus every TypeScript package gate).

## Community and contributor tracks

KESTREL is built in the open and welcomes contributors at every level. Start
with [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/CONTRIBUTOR-GUIDE.md](docs/CONTRIBUTOR-GUIDE.md), then pick a track:

| Track | Live issues | Good for |
|---|---|---|
| Beginner | `is:issue is:open label:beginner` | Docs, tests, CLI polish, first PR |
| Good first issue | `is:issue is:open label:"good first issue"` | A curated first contribution |
| Intermediate | `is:issue is:open label:intermediate` | One crate or service with tests |
| Advanced | `is:issue is:open label:advanced` | Architecture, security, performance |
| Help wanted | `is:issue is:open label:"help wanted"` | Maintainer-requested work |

- [Code of Conduct](CODE_OF_CONDUCT.md) — expected behavior in every space.
- [Support](SUPPORT.md) — questions, bugs, features, and security reports.
- [Governance](GOVERNANCE.md) and [Maintainers](MAINTAINERS.md) — how decisions
  and responsibilities work.
- [Roadmap](ROADMAP.md) — phases and current focus.
- [Issue registry](docs/ISSUES.md) — current backlog by milestone.
- [Issue taxonomy](docs/ISSUE-TAXONOMY.md) — labels, milestones, and how to
  write a good issue.
- [Review policy](docs/REVIEW-POLICY.md) — what reviewers look for.

AI-assisted contributions are welcome, but you must understand and test every
line. Security-critical paths need qualified human review.

## Documentation map

| Document | Role |
|---|---|
| `docs/spec/SRS_v2.1.md` | WHAT to build — every requirement has a stable ID (`FR-…`, `NFR-…`) |
| `docs/phases/PHASE-0..4.md` | HOW to build, per phase — every task has an ID (`P1-E03-T02`) and status |
| `docs/agent/AGENT.md` | Operating instructions for AI developers (session checklist, task loop, stop-and-ask rules) |
| `docs/architecture/ARCHITECTURE.md` | Living architecture: what exists vs planned, ADR index, changelog |
| `docs/agent/MEMORY.md` | Durable project memory: verified facts, decisions, lessons, open questions |
| `docs/security/SECURITY.md` | Security requirements with control IDs (`SEC-…`) — applies to every line |
| `docs/standards/CODING_STANDARDS.md` | Rust / TypeScript / SQL rules, API design, definition of done |
| `docs/standards/TESTING.md` | Test pyramid, mandatory cases per endpoint, CI stages, quality bars |
| `docs/standards/DESIGN_SYSTEM.md` | Studio tokens, components, accessibility, Simple vs Developer Mode |
| `docs/adr/` | Architecture decision records (Proposed → human-Accepted before building) |
| `docs/reports/` | Task reports and the build-status report |

## Contributing

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
  [contributor guide](docs/CONTRIBUTOR-GUIDE.md) first.
- Trunk-based: branch `task/<ID>-<slug>` (e.g. `task/P1-E03-T02-keyset`), one
  task per PR, Conventional Commits (`feat:`, `fix:`, `docs:`, …) with the
  task ID. Never commit to `main` directly.
- Tests are the specification: failing tests first, positive + negative +
  abuse + cross-tenant cases; never delete or weaken a test to make CI pass.
- Security from the first line: answer the per-change questions in
  `docs/security/SECURITY.md` §3 in every PR; security-critical paths need qualified human
  review. Report vulnerabilities privately per `docs/security/SECURITY.md`.
- Boring technology: new dependency/service/store/protocol needs an ADR first;
  dependencies pin exact versions ≥ 14 days old with licences checked.
- Be kind. The [Code of Conduct](CODE_OF_CONDUCT.md) applies everywhere.

## License

Apache-2.0. See service READMEs for per-component scope notes.
