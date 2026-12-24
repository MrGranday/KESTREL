# CODING_STANDARDS.md — How Code Is Written Here

> Read with `docs/agent/AGENT.md` and `docs/security/SECURITY.md`. When this file and docs/security/SECURITY.md conflict, the stricter rule wins.
> Anything marked **VERIFY** is a candidate choice: confirm the current state of the tool/library (maintenance, licence, API) before adopting, and record it in `docs/agent/MEMORY.md`.

## 1. Universal rules
1. **Readability over cleverness.** Small functions, explicit names, no hidden side effects. A reviewer must understand a function in one reading.
2. **Make illegal states unrepresentable.** Use types (enums, newtypes, branded types) for IDs, roles, states, money, durations, `Secret<T>`.
3. **Parse, don't validate.** Convert untrusted input into typed domain values at the boundary; internal code receives only validated types.
4. **Explicit errors.** No silent catch/ignore. Errors carry a stable code, a safe message, and internal context (not exposed).
5. **Pure core, impure shell.** Business rules are pure functions; I/O at the edges; easy to test and fuzz.
6. **No global mutable state.** Dependency injection via constructors/parameters; config is a typed immutable struct.
7. **Idempotent and retry-safe operations** for anything triggered by queues, webhooks, reconcilers, or clients that may retry.
8. **Backward compatibility is a feature.** Public APIs, SDKs, config keys, and error codes change only through versioned, documented, tested migrations.
9. **Everything bounded.** Timeouts, retries (with jitter), queue sizes, payload sizes, pagination, concurrency.
10. **Observability by default.** Every request/job has a trace span, structured logs, and metrics (rate, errors, duration).

## 2. Rust
- Edition and toolchain pinned in `rust-toolchain.toml`. `cargo fmt`, `cargo clippy -- -D warnings` (add `clippy::pedantic` selectively), `cargo deny` (licences, advisories, bans), `cargo audit` equivalent, `cargo nextest` for tests.
- `#![forbid(unsafe_code)]` in every crate unless an ADR approves otherwise (documented invariants + tests + sanitizer/miri run).
- Errors: library crates use typed errors (`thiserror`-style, **VERIFY**); binaries use top-level reporting; **no `unwrap()`/`expect()` on any path reachable from untrusted input**. Allowed only in tests and startup config validation with a clear message.
- Async: Tokio runtime (**VERIFY** current best practice); never block the async executor (use dedicated threads/`spawn_blocking` for CPU-bound hashing); every `await` on external I/O has a timeout; cancellation-safe design for shared state.
- HTTP stack candidates: hyper/axum/tower, rustls (**VERIFY**; choose via ADR). Database: `tokio-postgres` or `sqlx` (**VERIFY**; choose via ADR). Telemetry: `tracing` + OpenTelemetry. Serialisation: `serde` with `deny_unknown_fields` on inbound write types.
- Secrets: `Secret<T>` newtype (no `Debug`/`Display`, zeroize on drop, constant-time equality).
- Memory/perf: avoid per-request allocations on the hot path; use bounded channels; benchmark with `criterion`-style harness (**VERIFY**) and track in CI (`make bench-check`).
- Fuzzing: `cargo-fuzz`/libFuzzer targets for each parser; property tests with `proptest`-style (**VERIFY**).
- Modules: `crates/common` holds cross-cutting code only (errors, config, telemetry, ids, redaction, limits). No business logic in `common`.

## 3. TypeScript
- `strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, ESLint with security plugins, Prettier, `tsc --noEmit` in CI. ES modules. Node LTS pinned (`.nvmrc`/engines).
- Runtime validation with a schema library (**VERIFY**; choose via ADR) at every I/O boundary; types are inferred from schemas; schemas live in `packages/schemas` and generate OpenAPI/JSON Schema.
- No `any` in exported APIs; no non-null assertions on external data; no `eval`, `new Function`, or dynamic `require` of user input.
- Async: no floating promises; timeouts via `AbortSignal`; structured concurrency patterns; centralised error handler returning the standard error shape.
- HTTP framework for control plane per ADR-011. Database access via parameterised queries or a typed query builder (**VERIFY**); no ORM magic that hides SQL for security-critical paths.
- Frontend: React + TypeScript; state via query cache for server state; forms with schema validation; routing guards are UX only (server enforces); no tokens in `localStorage`/`sessionStorage`; CSP-compatible code (no inline scripts); sanitise any rich text with a vetted sanitiser.
- Package hygiene: per-package npm with `npm ci` in CI (one committed `package-lock.json` per package); `ignore-scripts` by default with an explicit allow-list; package boundaries enforced (no deep imports across packages except the shared `packages/schemas` contract fixtures).

## 4. SQL and migrations
- Migrations are **immutable, ordered, checksummed** SQL files; never edit an applied migration. Each has: purpose, lock-risk note, roll-back or roll-forward note, test.
- Safe patterns: add nullable column → backfill in batches → add constraint `NOT VALID` then `VALIDATE`; create indexes `CONCURRENTLY`; avoid long `ACCESS EXCLUSIVE` locks; set `lock_timeout`/`statement_timeout` in migrations; no `DROP`/`TRUNCATE`/`DELETE` without approval path and restore point.
- Naming: `snake_case`; tables plural; primary keys `id uuid`; timestamps `created_at`/`updated_at timestamptz`; foreign keys indexed; constraints named explicitly.
- Security: RLS enabled on every table in exposed schemas; no default grants; policies per operation with `TO` clause; wrap helper calls (`(select auth.uid())`); index policy columns; `SECURITY DEFINER` functions pin `search_path = ''`; views use `security_invoker`.
- Every migration PR includes pgTAP-compatible tests (**VERIFY** tooling) for structure and for allow/deny behaviour.
- Never store secrets in plaintext columns; sensitive fields use envelope encryption helpers.

## 5. API design
- OpenAPI-first for control plane; project APIs documented from schema. Contract tests are generated from the spec.
- Resource-oriented, versioned (`/v1`), consistent verbs, keyset pagination, filtering with allow-listed fields/operators, sorting with allow-listed columns, `Idempotency-Key` on risky POSTs.
- Responses never include more than the caller may see (explicit response DTOs; never serialise database rows directly).
- Rate-limit and quota headers; `429` with `Retry-After` and a machine-readable reason.
- Webhooks: signed, versioned payloads, replay window, delivery log.
- Deprecation: announce, header (`Deprecation`/`Sunset`), docs, SDK warnings, minimum 12 months for GA APIs (confirm policy).

## 6. Error and logging conventions
- Error codes: `domain.reason` (e.g. `auth.invalid_credentials`, `policy.denied`, `quota.cap_reached`). Registry in `packages/schemas/errors.json`; each code has message, hint, docs link, retryable flag.
- Log levels: `error` (action required), `warn` (degraded), `info` (lifecycle/audit-relevant), `debug` (off in prod by default). No PII at any level.
- Metrics names: `service_operation_{requests_total,errors_total,duration_seconds}`; labels low-cardinality (never user IDs or raw paths).

## 7. Testing standards (summary; details in docs/standards/TESTING.md)
- Test pyramid: many unit/property tests, focused integration tests with real Postgres (ephemeral), few end-to-end tests. No mocking of the database for data-access logic.
- Each requirement acceptance line maps to ≥ 1 test with the requirement ID in the test name.
- Required for every endpoint/feature: happy path, validation failures, authz failures (anon, wrong role, wrong tenant), limits exceeded, idempotent retry, concurrency/race, failure injection (dependency down), and audit/log assertions.
- Deterministic tests: fixed clocks, seeded randomness, no sleeps (use polling with timeouts), isolated data per test.
- Flaky tests are bugs: quarantine requires an issue with an owner and a deadline.

## 8. Performance and efficiency
- Budgets live in SRS §12.2 and in `tests/load`. Hot paths: gateway, data-api, auth token verify, realtime fan-out.
- Measure before optimising; record numbers in the PR. Do not trade security checks for speed.
- Prefer streaming and bounded buffers; avoid N+1 queries; batch writes; use prepared statements; index according to policy and query patterns.

## 9. Git, branching, reviews
- Trunk-based; branch `task/<ID>-<slug>`; PRs ≤ ~400 changed lines where possible; one task per PR; squash merge with Conventional Commit title and task ID.
- `CODEOWNERS` assigns security-critical paths (auth, crates/gateway, db/project-template, crates/policy-engine, infra) to named reviewers; branch protection requires owners' approval and green CI.
- Commits are signed for release tags; no force-push to protected branches.

## 10. Documentation standards
- Every service has `README.md` (purpose, run, test, config, security notes), `RUNBOOK.md` (alerts, failure modes, recovery), and OpenAPI/`docs` as applicable.
- Public interfaces have doc comments with: purpose, inputs and trust level, errors, security notes, examples.
- ADRs for decisions; `docs/architecture/ARCHITECTURE.md` and `docs/agent/MEMORY.md` updated per task.

## 11. Definition of Done (code)
Tests written and passing (incl. negative/abuse/cross-tenant); all gates green; no new warnings; security questions answered; docs updated; observability added; performance budget respected or noted "not measured"; rollback/roll-forward noted; reviewer(s) approved (human for security-critical paths).
