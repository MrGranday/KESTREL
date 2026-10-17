# PHASE-1 — Core MVP (weeks 4–16, single region)

> Source: `docs/spec/SRS_v2.1.md` §16.3 (week-by-week), §6, §15.1.
> Exit criteria: protected CRUD works locally + in one managed region; isolation suite passes; p95 budget met; first 20 design partners.
> Rule (AGENT.md): do ONLY the listed task + its Depends. One task = one PR with tests.

## E01 — Repo, CI, IaC baseline (weeks 4–5)

Done when: hello-world service deploys through pipeline with traces.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E01-T01 | Repo + CI gates skeleton (Makefile, fmt/lint/typecheck/unit, security scan stubs) | §16.5 | — | `make check` green on CI; `make ci` runs | IN-PROGRESS (Rust fmt/clippy/check PASS locally, test blocked by link.exe; TS gates green in both packages; `.github/workflows/ci.yml` added with SHA-pinned actions incl. `cargo test` on windows-latest; UNVALIDATED until first Actions run; merged to main) |
| P1-E01-T02 | IaC baseline + one K8s cluster + secrets + observability skeleton (OTel traces) | §14.1, NFR-OBS | P1-E01-T01 | Hello-world deploy with trace + `x-request-id` | IN-PROGRESS (skeleton only: versions/variables/provider + README; UNVALIDATED — no tofu binary/AWS here; merged to main) |
| P1-E01-T03 | ADRs Accepted (P0-E03-T02 carry-over if open) | §9.5 | P0-E03-T02 | Human Accepted marks | PLANNED |

## E02 — Control plane + Tier S provisioning (weeks 5–7)

Done when: create project via API; DB reachable; keys issued.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E02-T01 | Control-plane API + schema (orgs, projects, keys metadata, audit) | FR-PL-001..008, FR-OP-001 | P1-E01-T02 | Lifecycle transitions audited + idempotent | IN-PROGRESS (partial: scaffold + keys/refs/pagination wired (`GET /v1/projects/:ref`, `GET /v1/orgs` paginated, 30 tests green); project-lifecycle slice 2026-10-15: pure machine (6 states, idempotent replays with null audit events, `AuditEvent` descriptors), 6 tests, 39/39 green; idempotency-store slice 2026-10-17: pure bounded `IdempotencyStore` (`begin`→started/in_progress/replay/conflict, `complete`, 24 h window, NUL-forge-proof scope+key), 9 tests, control-plane 48/48 green, PR #35 branch `task/P1-E02-T01-idempotency-store`; control-store slice 2026-10-17: in-memory `ControlStore` (SRS §11.2 orgs/projects rows, referential + `ref` uniqueness, keyset `listOrgs`, bounded audit log; delegates transitions to `project-lifecycle`), 12 tests, control-plane 51/51 green, PR #36 branch `task/P1-E02-T01-control-store`; project-ref contract slice 2026-10-17: shared charset fixture `packages/schemas/project-refs.txt` asserted by BOTH `crates/common::is_valid_project_ref` and `services/control-plane/src/refs.ts::parseProjectRef`, common 22 / control-plane 64 green, PR #40 branch `task/P1-E02-T01-project-ref-contract`; idempotent-provisioner slice 2026-10-17: `ProjectProvisioner` composing `ControlStore` + `IdempotencyStore` (create-exactly-once per `(org,key)`, replay returns the same project, conflict/in-flight refused, failed create releases the claim via new `IdempotencyStore::abort`), 11 tests, control-plane 75/75 green, PR #42 branch `task/P1-E02-T01-idempotent-provisioner`; auth + persistence deferred; merged via PR #19, branch `task/P1-E02-T01-project-lifecycle`) |
| P1-E02-T02 | Tier S provisioning (pre-warmed pool, per-project DB, `db/project-template/001_secure_defaults.sql` applied) | FR-DB-001, FR-PL-009, FR-SD-001 | P1-E02-T01 | Cross-tenant isolation test; p95 provision ≤ 60 s report | PLANNED (bootstrap SQL exists, operator wiring missing) |
| P1-E02-T03 | Opaque prefixed keys (publishable/secret), `apikey` header, rotation grace | FR-API-013, FR-API-011, FR-PL-004 | P1-E02-T01 | Key-lifecycle + revocation tests | IN-PROGRESS (partial: `src/keys.ts` classification + matrix + guard; `src/refs.ts`/`pagination.ts`/`key-lifecycle.ts` pure helpers (26 tests green); HTTP wiring + DB-backed lifecycle/rotation deferred; merged, branch `task/P1-E02-T03-lifecycle-helpers`; key-contract slice 2026-10-17: shared fixture `packages/schemas/api-keys.txt` asserted by BOTH `crates/common/src/keys.rs` and `services/control-plane/test/key-contract.test.ts` (prefix/role/browser/guard cannot drift), common 21 / control-plane 42/42 green, PR #34 branch `task/P1-E02-T03-key-contract-fixture`) |

## E03 — Gateway + Data API + pooler (weeks 6–9)

Done when: REST CRUD under RLS with traces and meters.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E03-T01 | Gateway: key verify, JWT verify (JWKS cache, alg allow-list), rate limits, caps check, signed internal context, `x-request-id` | FR-API-001/004/007, FR-API-014, ER-CP-010..014 | P1-E02-T03 | Direct-bypass tests fail closed; wrong-tenant rejected | IN-PROGRESS (partial: keys + 400/401 + token-bucket limits with 429+Retry-After + read/write timeouts + 8k bound + method/version gate with 400 `gateway.bad_request` + full-buffer 413 `gateway.payload_too_large`; Rust tests
written, compile-verified, execution pending CI; JWT/caps/signed-context deferred (human crypto decisions);
merged via PR #14, branch `task/P1-E03-T01-payload-too-large` (stacked on method-gate) |
| P1-E03-T02 | Data API: one-statement planner, parameterised SQL only, allow-listed identifiers, `SET LOCAL ROLE`, statement timeout, bounded serialise | FR-API-002/003, FR-DB-002/003 | P1-E03-T01 | Schema-to-API + RLS allow/deny tests | IN-PROGRESS (scaffold 2026-10-15: `crates/data-api` pure `plan_select` — allow-list + charset gate + single-statement + bounds, 7 tests written, compile-verified, execution pending CI; filters slice 2026-10-15: `plan_select_where` + `FilterOp` allow-list (`eq/neq/gt/gte/lt/lte`) + `$n` positional
params + `MAX_FILTERS` 16, 7 more tests, `cargo fmt/clippy/check` green, execution pending CI; order-by slice 2026-10-15: `plan_select_full` + `SortDir`/`SortKey` allow-list (`asc/desc`, rendering from enum only) + `MAX_SORT_KEYS` 4, 5 more tests, gates green, execution pending CI; keyset slice 2026-10-15: `KeysetBound` single-column seek anchored to first sort key (`ASC`→`>`, `DESC`→`<`, `KeysetOrderMismatch` otherwise) + `Schema` snapshot struct (clippy arg-count), 5 more tests, gates green, execution pending CI; like slice 2026-10-15: `FilterOp::Like/Ilike` with mandatory `ESCAPE '\'` + SDK `like/ilike` parity, tests green both sides, execution pending CI (Rust) / green locally (SDK); in-list slice 2026-10-15: `FilterOp::In(n)` with consecutive `$n` numbering + `MAX_IN_LIST` 100 + `BadInList` + SDK array rule, tests green both sides; null-test slice 2026-10-15: `IsNull`/`IsNotNull` binding zero params (numbering skips them) + SDK `whereNull()`/`whereNotNull()` with `where()` refusing null ops, all suites green LOCALLY incl. Rust (gnu toolchain); mutation slice 2026-10-17: `plan_insert`/`plan_update`/`plan_delete` (allow-listed target + optional `RETURNING`, duplicate-target rejection, `WHERE` REQUIRED for UPDATE/DELETE via `MissingFilter` fail-closed, shared conjunct renderer with SELECT), 10 tests, `cargo fmt/clippy -D warnings/check/test` green LOCALLY (40 in crate, 106 workspace); upsert/execution/HTTP/RLS deferred; SDK mutation parity 2026-10-17: `MutationBuilder` + `client.insert/update/delete` (typed records, opaque positional values, 1..=64 targets, optional `returning`, `WHERE` REQUIRED for update/delete), 15 tests, SDK `npm test` 46/46 + `tsc` + eslint 0 errors + prettier clean LOCALLY; upsert slice 2026-10-17: `plan_upsert` (`ON CONFLICT` target REQUIRED, `DO NOTHING`/`DO UPDATE SET "c" = EXCLUDED."c"`, shared insert head, `param_count` = insert columns), 10 tests, + SDK `UpsertBuilder`/`client.upsert` (required `on`, `action`, `set` for update), 13 tests; rust workspace 116 + SDK 59/59 green LOCALLY; merged via PR #23, branch `task/P1-E03-T02-upsert`; like-escape slice 2026-10-17: `LIKE_ESCAPE_CHAR` + `escape_like_literal` (escapes `%`/`_`/the escape char — the complement of the verbatim pattern operators, same escape char the planner pins) + hostile-input fuzz corpus (round-trip decode to the literal + bounded, no panic), 5 tests; rust workspace 121 + SDK 65/65 green LOCALLY; merged via PR #24, branch `task/P1-E03-T02-like-escape`; bulk-insert slice 2026-10-17: `plan_bulk_insert` (multi-row `VALUES` sharing one column list, `MAX_BULK_ROWS` 1000 + `BadBulkRows` fail-closed, row-major `$n` numbering, `param_count` = columns × rows), 6 tests; rust workspace 127 green LOCALLY; merged via PR #25, branch `task/P1-E03-T02-bulk-insert`; multi-keyset slice 2026-10-17: `Keyset { columns }` + `plan_select_keyset` (row-value `("a","b") > ($n,$n+1)` for a leading prefix of the sort keys; uniform direction only, `KeysetNonUniformDirection` fail-closed), shared seek core `plan_select_seek` with `plan_select_full` delegating (single-column SQL unchanged), 6 tests; rust workspace 133 green LOCALLY; merged via PR #26, branch `task/P1-E03-T02-multi-keyset`; identifier-contract slice 2026-10-17: new shared charset fixture `packages/schemas/identifiers.txt` asserted by BOTH `crates/data-api::is_safe_identifier` (`include_str!`, 1 test) and the SDK twin `isValidIdentifier` (`packages/sdk-js/test/identifier-contract.test.ts`, 1 test), data-api 68/68 + SDK 74/74 green, PR #38 branch `task/P1-E03-T02-identifier-contract`) |
| P1-E03-T03 | Pooler + request tracing (gateway→data-api→DB) | FR-DB-004, FR-OB-011 | P1-E03-T02 | Trace propagation test; connection-limit test | PLANNED |

## E04 — Auth service (weeks 7–10)

Done when: auth conformance + abuse tests pass.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E04-T01 | Password + recovery (Argon2id, breached-check), sessions, refresh rotation + reuse revoke, JWKS (ES256/EdDSA) | FR-AU-001/002/007/010/011/012 | P1-E02-T02 | Expired/revoked/invalid rejected; replay revokes family | PLANNED |
| P1-E04-T02 | Magic link/OTP + OAuth/OIDC (PKCE, state/nonce, exact redirect allow-list) + email adapter + fake inbox | FR-AU-003/009, FR-AU-020 | P1-E04-T01 | Provider conformance; rate-limit/brute-force sims | PLANNED |
| P1-E04-T03 | Rate limits, lockout/backoff, CAPTCHA hook, audit log | FR-AU-006 | P1-E04-T01 | Abuse tests; uniform auth responses (no enumeration) | PLANNED |

## E05 — CLI + local + migrations + linter (weeks 8–11)

Done when: new developer reaches protected CRUD ≤ 15 min.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E05-T01 | CLI single static binary (login, init, local dev, migration, typegen, deploy; JSON mode) + `kestrel dev` | FR-DX-001/003/009 | P1-E03-T02 | Cold-install test on 3 OSes | IN-PROGRESS (scaffold 2026-10-15: `crates/cli` `kestrel` binary — pure arg parser + `init`/`status` with gated names + `--json` envelopes + stable `cli.*` codes, 11 tests written, `cargo fmt/clippy/check` green, execution pending CI; login/dev/migrate/typegen/deploy deferred; merged via PR #10, branch `task/P1-E05-T01-cli-scaffold`; completions slice 2026-10-17: `completions <shell>` (bash/zsh/fish/powershell) emits static scripts (FR-DX-009), 4 tests, cli 21 / workspace 137 green; merged via PR #30, branch `task/P1-E05-T01-completions`; login slice 2026-10-17: pure RFC 8628 device-flow state machine (`login.rs`, exposed via `src/lib.rs`) + `login` command failing closed as `cli.not_implemented` (real HTTP transport deferred, ADR-012), 13 tests, cli 34 / workspace 150 green; merged via PR #31, branch `task/P1-E05-T01-login-device-flow`) |
| P1-E05-T02 | Migrations (ordered, checksummed, lock-risk + rollback notes) + risk report v1 + drift diff | FR-DB-005/010, FR-DX-004 | P1-E05-T01 | Repeat-apply safe; drift fixtures detected | IN-PROGRESS (manifest slice 2026-10-15: `crates/migrate` validation + risk scan; plan slice 2026-10-15: `kestrel migrate plan [dir]` wiring manifest+gaps+risks with `--json`, cwd-scoped gated dirs, 6 CLI tests, gates green, execution pending CI; drift slice 2026-10-17: pure `diff_applied(manifest, applied)` + `Drift` (pending/unknown/out-of-order, `has_drift`/`is_synced`), 5 new tests (crate 17/17 after merging main), PR #37 branch `task/P1-E05-T02-drift-diff`; checksums/runner/apply deferred; merged via PR #16, branch `task/P1-E05-T02-migrate-plan`) |
| P1-E05-T03 | Policy linter v1 (TO clause, FOR ALL, UPDATE-without-SELECT, null-unsafe uid, user_metadata, unwrapped helpers, leading-index) + pgTAP emit | FR-PS-009/010, FR-SD-002, FR-DB-011 | P1-E02-T02 | Lint corpus true/false positives | IN-PROGRESS (heuristic v1 + pgTAP emit done, 14 tests green; leading-index slice 2026-10-15: `missing-leading-index` rule + `IndexDef` metadata + uid-column linear scan, 7 corpus tests, 21/21 green; parser engine deferred; merged via PR #8, branch `task/P1-E05-T03-leading-index`; parser-assist slice 2026-10-15: `src/parse.ts` tokenizer + focused `CREATE POLICY`/`VIEW` parser with offsets + table-fallback wiring, 11 tests, 32/32 green; merged via PR #17, branch `task/P1-E05-T03-parser-assist`; parser-engine slice 2026-10-17: parser now DRIVES the structural rules (policy table/command/roles + view `security_invoker`), text heuristics fall back when unparseable, 7 tests, 39/39 green; merged via PR #27, branch `task/P1-E05-T03-parser-engine`; expression-body slice 2026-10-17: expression rules (`user_metadata`/null-unsafe uid/unwrapped helpers) + uid-equality column extractor scan the parsed policy body (`USING`/`WITH CHECK`) only (name/header comments no longer trigger), whole-statement fallback kept, 6 tests, 45/45 green; merged via PR #28, branch `task/P1-E05-T03-expression-body`; comment-safe-body slice 2026-10-17: quote-aware `stripComments` blanks comments inside `USING`/`WITH CHECK` before the expression rules run (string/dollar-quote contents preserved), 8 tests, 53/53 green; merged via PR #29, branch `task/P1-E05-T03-comment-safe-body`) |
| P1-E05-T04 | TypeScript SDK (typed, structured errors) + generated types | FR-DX-002 | P1-E03-T02 | SDK contract tests | IN-PROGRESS (partial 2026-10-13: `packages/sdk-js` errors + core client, 15 tests green; typed-resources slice 2026-10-15: `SelectBuilder` + `client.from()` (keyof-typed columns, planner-mirror bounds, opaque values, validated descriptors, no `execute()` until HTTP contract), 10 tests, 25/25 green; merged via PR #9, branch `task/P1-E05-T04-typed-resources`; error-code consistency slice 2026-10-15: 9 codes registered (`control.*`, `cli.*`), SDK list synced, registry-subset contract test, 29/29 green; merged via PR #18, branch `task/P1-E05-T04-error-code-consistency`; mutation-builder slice 2026-10-17: `MutationBuilder` + `client.insert/update/delete` mirroring `plan_insert/update/delete` (opaque values, `WHERE` required for update/delete, 1..=64 targets, optional `returning`), 15 tests, 46/46 green LOCALLY; upsert slice 2026-10-17: `UpsertBuilder` + `client.upsert` mirroring `plan_upsert` (required `on` conflict target, `action` "nothing"/"update", `set` list for update), 13 tests, 59/59 green LOCALLY; like-escape slice 2026-10-17: `escapeLikeLiteral` mirrors `escape_like_literal` (escapes `%`/`_`/the escape char, rejects non-strings), 6 tests, 65/65 green LOCALLY; bulk-insert slice 2026-10-17: `BulkInsertBuilder` + `client.bulkInsert` (rows must share columns, row-major values, `returning`), 7 tests, 72/72 green LOCALLY; multi-keyset slice 2026-10-17: `keyset(...columns)` variadic (order prefix, uniform direction) + `keysetColumns` descriptor field, 1 test, 73/73 green LOCALLY) |

## E06 — Metering, caps, billing (weeks 9–13)

Done when: cap-hit test throttles within overshoot bound.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E06-T01 | Metering bus (gateway→bus→aggregator→enforcement) + per-project usage | FR-OP-003, ER-CP-010..014 | P1-E03-T01 | Meter reconciles within tolerance | PLANNED |
| P1-E06-T02 | Hard spend caps + plan limits + quota headers (`429` + `Retry-After`) | ER-CP-010..014, FR-OP-004 | P1-E06-T01 | Cap-hit load test; 0 uncapped overage | PLANNED |
| P1-E06-T03 | Billing integration (invoice/card sandbox) + usage UI | FR-OP-004/005 | P1-E06-T02 | Sandbox billing tests; dashboard matches metering | PLANNED |

## E07 — Studio v1 (weeks 10–14)

Done when: usability test passes.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E07-T01 | Table editor + SQL editor (read-only default on prod, row-count guard) + API docs | §6.10, DESIGN_SYSTEM §4/6 | P1-E03-T02 | Keyboard/a11y checks; loading/empty/error/denied states | IN-PROGRESS (scaffold only: Vite+React shell, health card with loading/ok/error states, lib helpers, 6 tests + build green; editors deferred; merged, branch `task/P1-E07-T01-studio-scaffold`) |
| P1-E07-T02 | Auth users + logs/traces + usage views + onboarding sandbox | FR-OP-001/002, FR-OB-010/011 | P1-E07-T01 | Trace clickable from failed request | PLANNED |

## E08 — Launch gate (weeks 12–16)

Done when: §15.1 checklist satisfied; private beta.

| Task | Title | Requirements | Depends | Acceptance | Status |
|---|---|---|---|---|---|
| P1-E08-T01 | Tenant-isolation suite (`tests/isolation`: every endpoint/table/key × wrong tenant × anon × expired) | §13.2, §15 | P1-E03..E06 | Zero known failures (blocking) | IN-PROGRESS (prep only: `packages/test-kit` seeded RNG/clock/synthetic fixtures, 6 tests green; suite itself needs services + DB; merged, branch `task/P1-E08-T01-test-fixtures`) |
| P1-E08-T02 | Load (p95 budgets §12.2) + backup/PITR + restore drill + export | §12.2, FR-DB-008, FR-OP-006 | P1-E02-T02 | RTO/RPO measured; round-trip export passes | PLANNED |
| P1-E08-T03 | Security review + status page + docs + private beta (20 design partners) | §15.1, §13.2 | P1-E08-T01/T02 | Pen-test scheduled; §15.1 boxes ticked | PLANNED |

## Deferred to Phase 2/3 (do NOT build in Phase 1)

Branches (FR-BR-*), Time Machine (FR-TM-*), hibernation (FR-HB-*), Simple Mode (FR-SM-*), MCP/agents (FR-AG-*), storage/realtime/functions/jobs/search/payments — see SRS §16.1 rows 2–3.
