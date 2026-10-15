# MEMORY.md — Project Memory (read at every session start, update at every task end)

> Purpose: give the AI developer reliable, durable context across sessions so it does not re-guess, re-invent, or contradict earlier decisions.
> Rule: write only **facts you verified** (with source + date), **decisions** (with reason), **gotchas**, and **open questions**. Never write guesses as facts.
> Keep entries short, dated (YYYY-MM-DD), and append-only except to mark something SUPERSEDED. Never store secrets or customer data here.

## 0. Update protocol (end of every task)
1. Add any newly **verified fact** to §2 (source URL or command output, date).
2. Add any **decision** to §3 (with ADR link if one exists).
3. Add pinned versions you verified to §4.
4. Add **lessons/gotchas** to §5 (what failed, root cause, how to avoid).
5. Add or resolve items in §6 (open questions / NEEDS-VERIFICATION).
6. Keep the file under ~600 lines: archive old, resolved entries into `docs/memory-archive/YYYY-MM.md`.
7. If an earlier entry is wrong, mark it `SUPERSEDED by <ref>`; do not silently edit history.

Entry format:
`- [YYYY-MM-DD] [TASK-ID] <statement> — Source: <URL | command | file:line> — Confidence: verified|inferred`

## 1. Project snapshot (update when it changes)
- Current phase: 1 (Core MVP) — see `docs/phases/PHASE-1.md`
- Last completed task: pgTAP emit (escape-correct, plan-count invariant, 14 linter tests green, UNCOMMITTED on `task/P1-E05-T03-pgtap-emit`) - next: commit on approval
- [2026-10-15] [DATA-API-SCAFFOLD] On `task/P1-E03-T02-data-api-scaffold` (branched from origin/main): new `crates/data-api` lib crate (std-only, `forbid(unsafe_code)`), pure `plan_select` — allow-list + charset gate + single-statement + bounds; 7 tests written (happy-path SQL, unknown table/column, injection matrix, column/limit bounds, error value-freedom, charset matrix). `cargo fmt/clippy -D warnings/check` green; `cargo test` execution pending CI (no local linker). P1-E03-T01 remainder (JWT/caps/signed-context) NOT touched — blocked on human crypto decisions per AGENT.md §8. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [DATA-API-FILTERS] On `task/P1-E03-T02-planner-filters`: `plan_select_where` + `FilterOp` enum (render from enum only) + `parse_filter_op` text allow-list + `$n` params + `MAX_FILTERS` 16; `plan_select` now delegates with empty filters (existing tests untouched). 7 new tests. `cargo fmt/clippy -D warnings/check` green; execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [DATA-API-ORDER-BY] On `task/P1-E03-T02-order-by`: `plan_select_full` + `SortDir`/`SortKey` (render from enum only) + `parse_sort_dir` allow-list + `MAX_SORT_KEYS` 4; `plan_select_where` delegates with empty order (prior tests untouched). 5 new tests (exact SQL, equivalence, allow-list/charset, dir matrix, count bound). Gates green; execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [DATA-API-KEYSET] On `task/P1-E03-T02-keyset`: `KeysetBound` seek (`ASC`→`>`, `DESC`→`<`, `KeysetOrderMismatch` on unanchored/unknown seek col) + `Schema{tables,columns}` snapshot struct after clippy `too_many_arguments` rejected the 8-arg builder (restructured, no allow); 5 new tests, 23 total in crate. Gates green; execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [LINTER-LEADING-INDEX] On `task/P1-E05-T03-leading-index`: `missing-leading-index` rule + `IndexDef` metadata (validated bounds) + `uidEqualityColumns` scan (wrapped/qualified/reversed forms; first extractor draft only matched bare calls — tests caught it, fixed by parsing the uid expr as a unit per `=`). 7 corpus tests, 21/21 green LOCALLY (node --test runs here — unlike Rust). Lint 0 errors (13 new bounded-index warnings reviewed, disposition note added). — Source: `npm test` output 2026-10-15 — Confidence: verified
- [2026-10-15] [CLI-SCAFFOLD] On `task/P1-E05-T01-cli-scaffold`: `crates/cli` `kestrel` binary (pure `args::parse` + `init`/`status` + `--json`); restructured tests to absolute-path `_at` cores after spotting `set_current_dir` races by re-read (parallel-unsound); clippy dead-code on `Io(String)`/`Usage` fixed by DELETING (unit `Io`, no `Usage` — binary-crate rule). 11 tests, gates green, execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [SDK-TYPED-RESOURCES] On `task/P1-E05-T04-typed-resources`: `SelectBuilder` + `client.from<Row>()` (keyof-typed, planner-mirror bounds, opaque values, no `execute()` — no wire format invented). Tests caught 3 real issues, all fixed in code not tests: (1) camelCase test schema rejected by the mirrored lowercase gate (contract, kept); (2) `Record<string,unknown>` rejects readonly interfaces → `object` constraint (keys-only use); (3) generic spread flagged by lint → plain-string detach. 10 tests, 25/25 green locally. — Source: `npm test` output 2026-10-15 — Confidence: verified
- [2026-10-15] [DATA-API-LIKE] On `task/P1-E03-T02-like-ops`: `FilterOp::Like/Ilike` + `suffix()` (`ESCAPE '\'` pinned, never DB-default) + SDK parity (`like/ilike` in `FILTER_OPERATORS` + error text + 1 test). Rust render/parse tests green (compile-verified, execution pending CI); SDK 26/26 green locally. — Source: `cargo check/clippy` + `npm test` 2026-10-15 — Confidence: verified (SDK executed; Rust compile only)
- [2026-10-15] [MIGRATE-MANIFEST] On `task/P1-E05-T02-manifest`: `crates/migrate` lib (filename parse + manifest order/dup/gap + `assess_risk` word-bounded scan); clippy `collapsible_if` fixed by restructuring (no allow). 10 tests, gates green, execution pending CI. Checksums need a hash dep (ADR + 14-day rule) — none invented. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [GATEWAY-METHOD-GATE] On `task/P1-E03-T01-method-gate`: `parse_request_line` (7 listed methods + HTTP/1.0/1.1, else 400 `gateway.bad_request` before routing/keys/limits) + `gateway.bad_request` registry code (additive). 3 tests incl. loopback `FOO /health` smuggling case. Gates green, execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [GATEWAY-413] On `task/P1-E03-T01-payload-too-large` (stacked on method-gate): full-buffer-no-terminator → 413 `gateway.payload_too_large` (registry code added) via byte-level `is_headers_complete` pre-decoding; replaces the old truncate-and-parse behavior. 3 tests incl. 8 KiB loopback flood. Gates green, execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [MIGRATE-PLAN] On `task/P1-E05-T02-migrate-plan`: `kestrel migrate plan [dir]` wiring `kestrel-migrate` (path dep) into CLI with `PlanReport` + `--json`; fixed own bug (zero-padded filename reconstruction breaks 1-digit versions — original names used); hardened `/abs` Windows hole in dir gate. 1 args test + 5 plan tests. Gates green, execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [LINTER-PARSER-ASSIST] On `task/P1-E05-T03-parser-assist`: `src/parse.ts` (tokenizer + focused policy/view parser, offsets intact, `parseSource` only — deleted a broken dual-entry draft during writing); view tail (`AS SELECT…`) accepted after `AS` (test caught strictness); fallback wiring attributes quoted tables. 11 tests, 32/32 green locally. — Source: `npm test` output 2026-10-15 — Confidence: verified
- [2026-10-15] [ERROR-CODE-CONSISTENCY] On `task/P1-E05-T04-error-code-consistency`: audit found 9 emitted-but-unregistered codes (`control.*`, `cli.*`) + 4-code SDK drift; registered all (22 unique, JSON-validated) + synced SDK list + `contract-errors.test.ts` (SDK⊆registry, shape, dupes). 29/29 green locally; lint 0 errors (fixed own `no-unnecessary-type-assertion` by using `in`-narrowing). — Source: `npm test` output 2026-10-15 — Confidence: verified
- [2026-10-15] [PROJECT-LIFECYCLE] On `task/P1-E02-T01-project-lifecycle`: pure 6-state machine + `AuditEvent` descriptors (null on idempotent replays — no audit spam); widened `createProject` input to `| null` after tsc rejected the null test. 6 tests, 39/39 green locally. — Source: `npm test` output 2026-10-15 — Confidence: verified
- [2026-10-15] [DATA-API-IN] On `task/P1-E03-T02-in-operator`: `In(usize)` enum payload avoided struct churn across 12 call sites; keyset-after-IN numbering follows values not conjuncts (test pins `$3`); SDK `in` array rule + parity. Rust compile-green (execution pending CI); SDK 30/30 green locally. — Source: `cargo check/clippy` + `npm test` 2026-10-15 — Confidence: verified (SDK executed; Rust compile only)
- [2026-10-15] [DATA-API-IN-FIX] Second RED CI on the same branch: renderer emitted `IN ( $2` (space after paren) while tests asserted canonical `IN ($2` — fixed the renderer (2 lines), not the tests; hand-traced all 3 IN tests char-by-char since local execution is impossible. Lesson: exact-string SQL assertions demand a manual render trace on this machine; never trust eyeballing spacing. — Source: code re-read 2026-10-15 + pending CI re-run — Confidence: inferred (CI decides)
- Last completed task: pgTAP emit merged to main (PR #2); gateway rate-limits + browser-guard merged to main (PR #1) — see ARCHITECTURE.md §15
- [2026-10-15] [READ-TIMEOUT] On `task/P1-E03-T01-read-timeout`: fixed broken `handle_stream` extraction (bad indent + missing `Ok` return), added WRITE_TIMEOUT 10s + MAX_REQUEST_BYTES 8k + empty-read early-Ok; 3 loopback tests added (health 200, gone-away Ok, 100ms timeout errs). `cargo fmt/check/clippy` green; `cargo test` still blocked locally (no link.exe), execution pending CI. — Source: `cargo check/clippy` output 2026-10-15 — Confidence: verified (compile only)
- [2026-10-15] [READ-TIMEOUT-PUSH] Committed b5aaf59 + pushed `task/P1-E03-T01-read-timeout` to origin (PR: https://github.com/MrGranday/KESTREL/pull/new/task/P1-E03-T01-read-timeout). No `gh` CLI here — CI result must be relayed from GitHub Actions web UI. — Confidence: verified
- [2026-10-15] [MERGE-MAIN] Merged origin/main (PR #1 rate-limits + PR #2 pgtap-emit) into `task/P1-E03-T01-read-timeout`: conflicts in ARCHITECTURE.md/MEMORY.md only (both sides appended changelog lines); kept all rows, marked merged rows as merged. Auto-merged: PHASE-1.md status updates + policy-linter pgtap files from main. — Confidence: verified
- Repo state: remote `origin` = https://github.com/MrGranday/KESTREL.git; Cargo.lock tracked; target/node_modules/.env ignored
- Primary languages: Rust, TypeScript, SQL (ADR-001 proposed)
- Source documents: `docs/spec/SRS_v2.1.md` (requirements); `docs/phases/*` (plans)
- [2026-10-13] Session note: `docs/phases/` is EMPTY and repo is NOT a git repo — no task ID could be selected per AGENT.md §0 step 5. Did minimal unblocking fix only (fmt + clippy allow). Next needs human: choose (a) create PHASE-0/1 plans, (b) git init + CI, or (c) next feature task ID.
- [2026-10-13] [PHASE-PLAN] Created `docs/phases/PHASE-0.md` (E01–E04, 12 tasks) from SRS §16.1/16.2 and `docs/phases/PHASE-1.md` (E01–E08, 20 tasks) from SRS §16.3 week table; P1-E01-T01 marked IN-PROGRESS with real state; P1-E03-T01 noted as stub (`/health`+404 only). Task ID scheme: P{phase}-E{epic:02d}-T{task:02d}. — Source: docs/phases/PHASE-0.md, docs/phases/PHASE-1.md — Confidence: verified
- [2026-10-13] [PHASE-PLAN] Added PHASE-2/3/4 stubs from SRS §16.1 (all PLANNED, expand later); `git init` done (empty repo, nothing committed); `Cargo.lock` generated by cargo runs, untracked — needs commit decision by human. P1-E01-T02 K8s/secrets/observability BLOCKED on ADR-009/Q-003 (no cloud/region chosen); P1-E02 control-plane BLOCKED on ADR-011/012 (framework + platform-auth). — Source: `git status`, SRS §16.1 — Confidence: verified
- [2026-10-13] [SDK] npm registry reachable (`npm ping` PONG). Node v24.19.0 runs `.ts` tests directly via `node --test` (type stripping, erasable syntax only) — verified by 15 passing tests. `npm install` in packages/sdk-js: 0 vulnerabilities. — Source: registry + test output — Confidence: verified

## 2. Verified facts (with sources)

### 2.1 Reference product (Supabase) — documentation read on 2026-10-12/13 (batch 1)
- Architecture: each project has Postgres + gateway (Envoy) + Auth (GoTrue, Go, MIT) + PostgREST (Haskell, MIT) + Realtime (Elixir, Apache-2.0) + Storage API (Node/TS, Apache-2.0) + Edge Runtime (Deno) + postgres-meta + Supavisor (Elixir, Apache-2.0) + pg_graphql. — Source: https://supabase.com/docs/guides/getting-started/architecture — verified
- API keys: publishable (`sb_publishable_…`) and secret (`sb_secret_…`) keys are opaque (not JWT), sent in the `apikey` header; legacy `anon`/`service_role` JWT keys are being deprecated by end of 2026. Publishable+no user → role `anon`; publishable+user → `authenticated`; secret → `service_role` (BYPASSRLS), and bypass applies only when no user token is sent. — Source: https://supabase.com/docs/guides/getting-started/api-keys — verified
- RLS: grants are checked before policies; missing grant → error 42501, policy filtering → zero rows, WITH CHECK violation → 42501; views bypass RLS unless `security_invoker = true` (Postgres 15+); wrap helper calls as `(select auth.uid())`; index policy columns (leading column of composite index only); `auth.uid()` is null when unauthenticated; `user_metadata` is user-editable (unsafe for authz); `SECURITY DEFINER` functions need `search_path = ''`; mutually recursive policies raise 42P17. — Source: https://supabase.com/docs/guides/database/postgres/row-level-security — verified
- Auth surface (feature names): password, magic link/OTP, phone (Twilio/MessageBird/Vonage), social providers, custom OAuth/OIDC, anonymous, Web3, passkeys, SAML SSO, MFA, OAuth 2.1 server, third-party auth, hooks, JWT signing keys, email templates, custom SMTP, CAPTCHA, rate limits, audit logs. — Source: https://supabase.com/docs/guides/auth — verified (names only)
- Storage: file buckets (S3-compatible, REST, TUS), image transforms, CDN; analytics buckets (Iceberg); vector buckets. — Source: https://supabase.com/docs/guides/storage — verified (names only)
- Branching: separate instance per branch, data-less by default, preview vs persistent, deploy workflow DAG (clone → pull → health → configure → migrate → seed → deploy). — Source: https://supabase.com/docs/guides/deployment/branching — verified
- Self-hosting: Docker Compose recommended; single project; managed-only features include branching, PITR/backups, analytics/vector buckets, Management API. — Source: https://supabase.com/docs/guides/self-hosting — verified
- **Not yet read (batch 2):** REST reference, SDK reference, auth flow details/limits, realtime protocol/limits, storage policy schema, functions limits, platform pricing/add-ons, CLI reference, queues/cron details, MCP server. Do not assume their behaviour.

### 2.2 Environment facts (fill as verified)
- [2026-10-13] [GATES-FIX] Toolchain: cargo 1.88.0, rustc 1.88.0, node v24.19.0, npm 11.17.0; pnpm NOT installed; rust toolchains installed are all `x86_64-pc-windows-msvc`, no `link.exe` present — Source: `cargo --version; rustup toolchain list` — Confidence: verified
- [2026-10-13] [GATES-FIX] Gates after fix: `cargo fmt --check` PASS, `cargo clippy --workspace --all-targets -- -D warnings` PASS, `cargo check --workspace --all-targets` PASS; `cargo test --workspace` BLOCKED (linker `link.exe` not found, needs VS Build Tools C++ or gnu toolchain) — Source: commands run in session — Confidence: verified
- [2026-10-13] [GATES-FIX] Repo has NO git history (`fatal: not a git repository`); `docs/phases/` EMPTY (no PHASE-N.md task files); empty dirs: services/control-plane/src, apps/studio, db/control-plane/migrations, infra/tofu, packages/test-kit, tests/contract, tests/isolation — Source: `git status`, directory listing — Confidence: verified

## 3. Decisions log
- [2026-10-13] Monorepo source, microservice runtime — see ARCHITECTURE.md §2 — Accepted by: pending human confirmation
- [2026-10-13] Languages: Rust (data plane, CLI, operator), TypeScript (control plane, Studio, SDKs), SQL — ADR-001 (PROPOSED)
- [2026-10-13] Keys are opaque and prefixed (publishable/secret), not JWTs — SRS FR-API-013
- [2026-10-13] Phase-plan task ID scheme P{E}-E{epic}-T{task} (e.g. P1-E06-T03); PHASE-0 (12 tasks) + PHASE-1 (20 tasks, E01–E08) created from SRS §16 — human to approve scope
- [2026-10-13] Drafted ADR-011 (PROPOSED, recommends Fastify per SRS §10.1 narrowing + OpenAPI-first fit), ADR-009 (PROPOSED, documents constraints, provider+region left to human), ADR-012 (PROPOSED, IdP-vs-dogfood framed, no invented recommendation) — none Accepted, no building on them per AGENT §7
- [2026-10-13] Drafted ADR-006/008/013/014/016 (all PROPOSED, all from SRS §9.3/§4.5 + SECURITY §6): 006 S3+CDN behind adapter (concretised by ADR-009); 008 needs counsel sign-off; 013 NATS JetStream + Postgres queues; 014 AWS KMS envelope, store TBD; 016 OTel + Prometheus + ClickHouse + Grafana. — Source: docs/adr/ — Confidence: verified
- [2026-10-13] Human accepted all 8 drafted ADRs (006/008/009/011/012/013/014/016); ADR-008 accepted in principle with counsel countersign still required (permissive-only rule stays until countersigned). Unblocks P1-E01-T02 + P1-E02. — Source: human direction 2026-10-13 — Confidence: verified
- [2026-10-13] Registry check (no adoption): fastify 5.12.5 (2026-09-16, MIT, ~300 releases); hono 4.13.10 (2026-09-28, MIT, ~412 releases); latest majors of both rejected (<14d). — Source: `npm view` 2026-10-13 — Confidence: verified
- [2026-10-13] New tables: RLS on, no default grants to client roles — SRS FR-SD-001
- [2026-10-13] Security-critical code requires qualified human review regardless of author — AGENT.md §3, SECURITY.md §2

## 4. Pinned versions and approved dependencies
> Fill only from lockfiles/registries. Format: `name — version — licence — verified-on — release-age-days — ADR/approval`
- fastify — 5.12.5 — MIT — 2026-10-13 — 27d (released 2026-09-16; 5.12.6 released that day, rejected) — ADR-011 Accepted; runtime dep of services/control-plane
- typescript — 5.9.3 — Apache-2.0 — 2026-10-13 — ~378d (released 2025-09-30) — dev-only typecheck (control-plane, sdk-js); no runtime footprint
- @types/node — 24.19.0 — MIT — 2026-10-13 — ~18d (released 2026-09-25, matches .nvmrc 24.19.0) — dev-only types
- eslint — 10.11.0 — MIT — 2026-10-13 — 25d (released 2026-09-18; latest 10.12.0 was 11d, rejected) — dev-only lint (sdk-js, control-plane)
- @eslint/js — 10.0.1 — MIT — 2026-10-13 — ~8mo (released 2026-02-06) — dev-only core rules
- typescript-eslint — 8.71.0 — MIT — 2026-10-13 — 15d (released 2026-09-28; 8.71.2 was 1d, rejected) — dev-only TS rules
- globals — 17.12.0 — MIT — 2026-10-13 — 42d (released 2026-09-01; 17.13.0 was 12d, rejected) — dev-only env globals
- prettier — 3.9.9 — MIT — 2026-10-13 — 20d (released 2026-09-23; 3.9.10 was 3d, rejected) — dev-only formatter
- eslint-plugin-security — 4.1.0 — Apache-2.0 — 2026-10-13 — 16d (released 2026-09-27; 4.2.0 was 12d, rejected; line revived 2026 after 3.0.1/2024) — dev-only security rules
- react — 19.3.0 — MIT — 2026-10-13 — 34d (released 2026-09-09) — runtime dep of apps/studio
- react-dom — 19.3.0 — MIT — 2026-10-13 — 34d — runtime dep of apps/studio
- vite — 8.3.1 — MIT — 2026-10-13 — 19d (released 2026-09-24; 8.3.2–8.3.4 too fresh, rejected) — dev-only bundler for apps/studio
- @vitejs/plugin-react — 6.0.0 — MIT — 2026-10-13 — ~7mo (released 2026-03-12; 6.1.2 is 8d, rejected; peer vite ^8 satisfied) — dev-only JSX transform
- @types/react / @types/react-dom — 19.3.0 — MIT — 2026-10-13 — 34d — dev-only types matching react 19.3.0
- eslint-plugin-react-hooks — 7.1.1 — MIT — 2026-10-13 — ~6mo (released 2026-04-17) — dev-only hooks rules (flat config key is `flat.recommended` in v7)

## 5. Lessons and gotchas
- [2026-10-13] [GATES-FIX] TESTING.md §2 requires test names like `fr_db_003__...` (double underscore) but `cargo clippy -- -D warnings` denies `non_snake_case`. Fix: `#[allow(non_snake_case)]` on each `#[cfg(test)] mod tests` with traceability comment — preserves requirement IDs, keeps gate green. — Source: clippy output + fix verified
- [2026-10-13] [GATES-FIX] `cargo fmt --all` reformatted long lines in common/error/ids/limits (no logic change). Always run `cargo fmt` before `make check` on Windows (same rustfmt 1.8.0). — Source: `cargo fmt --check` diff
- [2026-10-13] [SDK] `Array.from(bytes, f).join()` defaults to comma separators — produced `req_8e,a1,…` IDs; tests caught it, fixed with `.join("")`. — Source: node --test failure output
- [2026-10-13] [SDK] `new URL()` normalizes dot-segments, so `..` checks must run on the RAW path string before parsing, not on `url.pathname`. — Source: node --test failure output
- [2026-10-13] [SDK-GATES] typescript-eslint `allowForKnownSafePromises` does NOT match node:test (describe/it return native Promise, not package-typed) — converted tests to `await describe/it` (async suites) instead; `before/after` return void per @types/node and must NOT be awaited (`await-thenable`). No rule was disabled. — Source: eslint output, @types/node 24.19.0
- [2026-10-13] [SDK-GATES] 2 remaining `security/detect-object-injection` warnings are test-stub header reads with constant keys — reviewed known-safe, rule stays ON. Never disable a security rule to silence lint (AGENT.md §8). — Source: eslint output
- [2026-10-13] [CONTROL-PLANE] Fastify v5 AJV defaults are NOT fail-closed: `removeAdditional:true` silently strips unknown fields (kills `additionalProperties:false` enforcement) and `coerceTypes:'array'` silently retypes scalars (`42`→`"42"`). Overridden in `src/app.ts` (`removeAdditional:false, coerceTypes:false`) — verified in installed `default-ajv-options.js`, tests prove rejection. Never trust framework validation defaults. — Source: node_modules/@fastify/ajv-compiler + node --test
- [2026-10-13] [CONTROL-PLANE] Wire-shape bug caught by contract test: internal `requestId` serialized as `requestId` instead of SRS §11.4 `request_id`. Fixed in `errorBody()` mapper. Contract tests earn their keep. — Source: node --test failure output

- [2026-10-13] [CONTROL-PLANE] Query strings arrive as text and strict coercion is off, so schemas stay string-typed while handlers parse via clampPageSize/decodeCursor (unknown query keys still rejected by schema). — Source: src/app.ts + node --test
- [2026-10-13] [STUDIO] eslint-plugin-react-hooks v7 moved the flat config to `configs.flat.recommended` (`configs["flat/recommended"]` is undefined) and flags sync setState-in-effect (fixed via useState initializers) + `any` from import.meta.env (fixed with unknown narrowing). — Source: eslint output
- [2026-10-13] [LINTER] `security/detect-unsafe-regex` caught two real ReDoS shapes (`\s*=\s*` around a call; nested `(or\s+replace\s+)?` group) — fixed with an explicit linear scan + flat alternatives, not disables. Remaining index warnings are bounded numerics with an in-code disposition note. — Source: eslint output + node --test
- [2026-10-13] [RUST] In binary crates every unused `pub` item fails `-D warnings` (dead_code), so shared logic belongs in the `kestrel-common` LIB (pub API exempt) - key classification moved from gateway to common for this reason, not taste. Rust tests still cannot execute locally (no link.exe); `cargo check/clippy` prove compilation only - execution happens on CI. - Source: clippy output

- [2026-10-13] [CI] First green Actions run on `task/P1-E03-T01-gateway-keys`: rust fmt/clippy/check/test + node control-plane gates all pass on windows-latest (relayed, not directly observed). Rust tests are now executable via CI - the local linker gap is closed by pushing. - Source: human-relayed CI result 2026-10-13 - Confidence: reported


- [2026-10-13] [CI] Second green run on `task/P1-E03-T01-browser-guard`: 401 matrix + all prior suites pass (relayed). Push-to-verify loop holding for Rust. - Source: human-relayed CI result 2026-10-13 - Confidence: reported
- [2026-10-15] [READ-TIMEOUT-FIX] First RED CI on `task/P1-E03-T01-read-timeout` (`cargo test --workspace` on windows-latest): (1) health loopback test deadlocked — `handle_stream` writes but never closes, so client `read_to_end` waited for EOF until its 5s timeout and `.expect` panicked; fix mirrors production (`connection: close` → accept-loop drops `stream`): `drop(server)` before client read. (2) Bare `drop(client)` can surface as RST/EconnReset on Windows instead of a 0-byte FIN read; fix: `shutdown(Write)` first, then drop. Rule re-learned the hard way (AGENT.md §2.2, TESTING.md §7): `cargo check/clippy` prove compilation ONLY — never claim tests pass without executing them; socket tests must own connection teardown explicitly and be deterministic on Windows. — Source: code re-read 2026-10-15 + pending CI re-run — Confidence: inferred (no local linker; CI decides)

## 6. Open questions / NEEDS-VERIFICATION
| ID | Question | Blocks | Owner | Status |
|---|---|---|---|---|
| Q-001 | Final product name, trademark and domain | public docs, package names | human | open |
| Q-002 | Legal review of reuse candidates (PostgREST-class, auth server, realtime) and open-core boundary (ADR-002, ADR-008) | P1 service choices | human + counsel | open |
| Q-003 | First cloud provider, region, object store, startup credits (ADR-006, ADR-009) | infra tasks | human | ACCEPTED 2026-10-13: AWS eu-central-1 (credits still open) |
| Q-004 | Platform-user authentication approach (ADR-012) | control-plane auth | human | ACCEPTED 2026-10-13: IdP first, selective dogfood (IdP product still open) |
| Q-005 | Payments provider and PCI scope (ADR-010) | billing tasks | human | open |
| Q-006 | Email/SMS provider choices (ADR-015) | notifier | human | open |
| Q-007 | Supabase batch-2 audit reading (SRS §19.8) | compatibility claims | AI + human | open |

## 7. Glossary additions
- (add terms when first used)

## 8. Prompt hygiene for future sessions
- Start every session by pasting: "Read AGENT.md, MEMORY.md, ARCHITECTURE.md, then do task <ID>. Follow the task loop. Stop-and-ask rules apply."
- If you notice memory entries conflicting with the repository, trust the repository and fix MEMORY.md.
