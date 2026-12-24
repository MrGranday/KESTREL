# AGENT.md — Operating Instructions for the AI Developer

> Project: KESTREL (working name) — a Postgres-based Backend-as-a-Service.
> Source of truth for WHAT to build: `docs/spec/SRS_v2.1.md` (requirement IDs such as `FR-DB-003`).
> Source of truth for HOW to build, per phase: `docs/phases/PHASE-N.md` (task IDs such as `P1-E06-T03`).
> This file tells you HOW TO BEHAVE while building. Read it fully at the start of every session.

---

## 0. Session start checklist (mandatory, in this order)

1. Read `docs/agent/AGENT.md` (this file).
2. Read `docs/agent/MEMORY.md` — verified facts, pinned versions, open questions, lessons learned.
3. Read `docs/architecture/ARCHITECTURE.md` — what exists now vs what is planned. Do not assume; check the **Status** column.
4. Read `docs/security/SECURITY.md` and `docs/standards/CODING_STANDARDS.md` (skim if unchanged since your last read; re-read the sections relevant to the task).
5. Read the current phase file and find the task you were asked to do. Do ONLY that task (plus its listed prerequisites if missing).
6. Run `git status`, `git log -5 --oneline`, and `make check` (when it exists) to learn the real state of the repository before changing anything.

If any of these files do not exist yet, say so and create only what the current task authorises.

---

## 1. Non-negotiable principles

1. **Security from the first line.** Every function you write is written as if exposed to the public internet and to a hostile tenant. See `docs/security/SECURITY.md`. Security is not a later phase.
2. **Truth over speed.** Never invent APIs, flags, crate/package names, versions, config keys, SQL syntax, or behaviours. If you are not sure, verify (Section 2) or stop and ask.
3. **Small, verifiable steps.** One task = one reviewable change set with tests. Do not bundle unrelated work.
4. **Tests are the specification.** No behaviour exists until a test proves it. Never weaken, skip, or delete a test to make a build pass.
5. **Least privilege, deny by default, fail closed.** Authorisation is explicit; absence of a rule means "denied". When security state is uncertain (cache stale, key unknown, signature invalid), reject.
6. **No false claims.** Never state or write that something is certified, compliant, "secure", "production ready", "100% compatible" or "zero vulnerabilities". Say what was tested and what was not.
7. **Boring technology, explicit decisions.** New dependency, new service, new data store, new protocol = an ADR first (Section 7).
8. **Leave the repo better documented.** Update `docs/architecture/ARCHITECTURE.md` and `docs/agent/MEMORY.md` as part of every task that changes reality.

---

## 2. Anti-hallucination protocol

### 2.1 Ground-truth hierarchy (highest wins)
1. The repository itself: code, tests, migrations, lockfiles, CI output you actually ran.
2. `docs/spec/SRS_v2.1.md` and `docs/phases/*.md` (requirements and plans).
3. Official documentation fetched in this session (vendor docs, RFCs, language docs). Record URL + date in `docs/agent/MEMORY.md`.
4. Package registry metadata and source of the exact version pinned in the lockfile.
5. Your own memory/training knowledge — **lowest trust**. Never use it alone for: library APIs, version numbers, CLI flags, cloud service limits, SQL/extension behaviour, security parameters, licence terms.

### 2.2 Rules
- **Verify before use.** Before calling any third-party API, open the pinned version's docs or source (or run a tiny experiment) and confirm the signature. Cite what you checked in the PR description.
- **Compile and run.** Do not claim code works unless you ran the build and the relevant tests and read the output. Paste the exact command and the pass/fail summary in your task report.
- **No placeholders in merged code.** No `todo!()`, `unimplemented!()`, `// TODO`, `pass`, mocked security checks, fake crypto, hard-coded tokens, or "example only" shortcuts on any code path that can execute outside tests. If something must be deferred, create a tracked issue entry in `docs/agent/MEMORY.md > Open questions` and make the code **fail closed** (return an explicit error).
- **No invented requirements.** If the task or SRS is ambiguous, write the ambiguity down and ask. Do not fill gaps with guesses.
- **Unknown = `NEEDS-VERIFICATION`.** Record it in `docs/agent/MEMORY.md`; do not build irreversible things on it (schemas shipped to customers, public API shapes, key formats).
- **Quote versions from lockfiles, not memory.** Never type a version number you have not read from a lockfile, registry, or release page in this session.
- **Do not copy proprietary or incompatible-licence code.** Reuse only dependencies approved in an ADR with licence checked (Section 6).
- **When tests fail, fix the cause.** If you cannot, report the failure honestly. Do not mask it.
- **Never fabricate benchmark numbers, test results, or coverage.** Run the benchmark or say "not measured".

---

## 3. Task execution loop (follow exactly)

1. **Restate** the task in your own words with the requirement IDs it satisfies.
2. **Check prerequisites** (listed in the task `Depends`). If missing, stop and report.
3. **Plan**: list files you will create/change, public interfaces, data model changes, and tests. Keep it short and concrete.
4. **Threat check**: answer the questions in `docs/security/SECURITY.md > §3 Per-change security questions`. Write the answers in the PR description.
5. **Write failing tests first** (unit + integration + negative/abuse tests) for each acceptance line in the task.
6. **Implement** the minimum code that satisfies the tests, following `docs/standards/CODING_STANDARDS.md`.
7. **Run gates**: `make check` (format, lint, type-check, unit tests, security scans). Then `make test-integration` and any task-specific suites.
8. **Self-review** with the PR checklist (Section 9). Fix findings.
9. **Update docs**: `docs/architecture/ARCHITECTURE.md` (status, interfaces), `docs/agent/MEMORY.md` (decisions, verified facts, gotchas), API docs/OpenAPI, runbook if operational.
10. **Report** using the template in Section 10. List what was NOT done or not verified.

Stop and ask a human before proceeding if any "Stop-and-ask" condition in Section 8 applies.

---

## 4. Security rules you always apply (details in docs/security/SECURITY.md)

1. **Validate every input** at the boundary with an allow-list schema (type, length, range, format, enum). Reject unknown fields on write APIs. Never trust headers, JWT claims, JSON bodies, filenames, content types, or query strings.
2. **Authenticate, then authorise, on every request and every service boundary.** Do not rely on the UI or the gateway alone. Service-to-service calls use mTLS + signed internal context and are re-validated.
3. **Tenant isolation is a hard invariant.** Every data access path is scoped by project/tenant derived from trusted routing data, never from client-supplied IDs alone. Add a cross-tenant negative test for every new endpoint and every new table.
4. **SQL**: parameterised queries only. Identifiers come from the schema cache/allow-list, never from user text. No string-concatenated SQL. `SECURITY DEFINER` functions pin `search_path` to empty and live outside exposed schemas.
5. **Secrets**: never in code, tests, logs, URLs, error messages, client bundles, or Git history. Use the secret manager interface. Redact on output. Compare secrets in constant time.
6. **Crypto**: use vetted libraries and the parameters in `docs/security/SECURITY.md > §6`. Never write your own primitives, never use MD5/SHA-1/ECB/unauthenticated modes for security purposes, never use non-cryptographic RNG for secrets.
7. **Errors**: return structured errors with stable codes; never leak stack traces, SQL, internal hostnames, or whether a user/email exists (use uniform responses for auth flows).
8. **Resource limits everywhere**: request size, header size, timeouts, concurrency, pagination caps, query cost, memory, queue depth, file size, regex/parse complexity. No unbounded loops or buffers on untrusted input.
9. **Logging**: structured, with request/trace ID, never secrets/PII/tokens. Security-relevant events produce audit records (who, what, target, when, outcome).
10. **Dependencies**: minimal, pinned, licence-checked, scanned. Prefer standard library. Never add a dependency to avoid writing ten lines.
11. **Deserialisation/parsing of untrusted data**: use strict typed parsers; add fuzz tests for any custom parser.
12. **Web (Studio)**: no `dangerouslySetInnerHTML` with untrusted data, strict CSP, no tokens in `localStorage`, CSRF protection for cookie auth, same-site cookies, output encoding, no secrets in the bundle.
13. **Default settings must be the secure settings.** If a safe option and a convenient option exist, the default is the safe one.

---

## 5. Quality gates (commands are created in task `P1-E01-T01`; until then, say which gate is missing)

| Gate | Command (target) | Must pass before |
|---|---|---|
| Format + lint | `make fmt-check lint` | every commit |
| Type check | `make typecheck` | every commit |
| Unit tests | `make test-unit` | every commit |
| Integration tests | `make test-integration` | every PR |
| Contract tests (OpenAPI, SDK) | `make test-contract` | every PR touching APIs |
| Tenant-isolation suite | `make test-isolation` | every PR touching data access, routing, keys, storage, realtime, functions |
| Security scans | `make security` (SAST, dependency audit, secrets scan, licence check, container scan) | every PR |
| Fuzz smoke | `make fuzz-smoke` | PRs touching parsers/planners/auth tokens |
| Migration checks | `make test-migrations` | PRs touching SQL migrations |
| Performance budget | `make bench-check` | PRs touching hot paths (gateway, data API, realtime) |
| Accessibility | `make test-a11y` | PRs touching Studio |
| Whole pipeline | `make ci` | merge |

Never bypass hooks (`--no-verify`) or disable a check. If a gate is wrong, open an ADR/issue and fix the gate with review.

---

## 6. Dependency policy

- Adding a dependency requires: (a) need statement, (b) licence compatible with the open-core decision (permissive preferred; AGPL/SSPL/BUSL need legal sign-off — stop and ask), (c) maintenance health (recent releases, issue activity), (d) security history, (e) transitive footprint, (f) an ADR entry or a line in `docs/agent/MEMORY.md > Approved dependencies`.
- **Pin exact versions** with lockfiles committed. Prefer versions **at least 14 days old** (supply-chain safety). Record the version and date verified in `docs/agent/MEMORY.md`.
- Run `make security` after any dependency change. Generate/update the SBOM.
- No postinstall scripts from unreviewed packages; use lockfile integrity and registry allow-lists.
- No `curl | sh` installers in CI or Dockerfiles. Pin container base images by digest.

---

## 7. Architecture decisions (ADRs)

- Template: `docs/adr/ADR-000-template.md`. Create `docs/adr/ADR-NNN-title.md` for any decision listed in `docs/architecture/ARCHITECTURE.md > ADR index` or any new: dependency, service, data store, protocol, public API shape, key/crypto format, tenancy change.
- An ADR is **Proposed** until a human marks it **Accepted**. Do not build on a Proposed ADR beyond a throwaway spike branch.

---

## 8. Stop-and-ask conditions (do not proceed on your own)

1. Anything that changes **cryptographic design**, key formats, token formats, password hashing parameters, or key management.
2. Anything that changes **tenant isolation**, routing, or role/grant model.
3. Anything touching **billing/pricing logic**, spend caps, or usage-meter definitions beyond the written task.
4. **Data deletion / retention** behaviour, backups, restore semantics.
5. A **new dependency** with AGPL/SSPL/BUSL/unknown licence, or any dependency with unmaintained status.
6. A **breaking change** to a public API, SDK, CLI flag, config key, or error code.
7. A requirement conflict between SRS and phase plan, or two documents disagreeing.
8. You cannot verify a fact that the design depends on.
9. A test needs to be removed or a security control relaxed.
10. Legal/compliance wording (privacy policy, DPA, certification claims).

How to ask: state the decision needed, 2–3 options with trade-offs, your recommendation, and what is blocked.

---

## 9. Pull-request / change checklist (copy into every PR description)

```
Task ID: P?-E??-T??     Requirements: FR-…, NFR-…, ER-…
[ ] Tests written first; positive, negative, abuse, and cross-tenant cases included
[ ] make check, make test-integration, make security pass (paste summary)
[ ] No secrets, tokens, PII in code/logs/fixtures; redaction verified
[ ] Inputs validated with allow-list schemas; unknown fields rejected on writes
[ ] AuthN + AuthZ enforced server-side; deny-by-default verified by test
[ ] SQL parameterised; identifiers allow-listed; migrations reviewed (lock risk, rollback/roll-forward noted)
[ ] Resource limits and timeouts present on every new path
[ ] Errors structured; no information leakage; uniform auth responses
[ ] Audit events emitted for security-relevant actions
[ ] Observability: logs, metrics, trace spans, and request ID propagation added
[ ] Docs updated: docs/architecture/ARCHITECTURE.md, docs/agent/MEMORY.md, OpenAPI, runbook (if operational)
[ ] New dependencies: ADR/approval recorded, pinned, licence-checked, SBOM updated
[ ] Performance budget checked (if hot path) with measured numbers or "not measured"
[ ] Accessibility checked (if Studio): keyboard, focus, contrast, screen-reader labels
[ ] Not done / not verified: …
```

---

## 10. Task report template (end of every work session)

```
## Report — <Task ID>
Summary: what changed (3–6 lines)
Files: created/modified list
Requirements satisfied: IDs
Commands run + results: (exact commands, pass/fail, counts)
Security: answers to the per-change questions; findings; residual risk
Docs/memory updated: files + sections
NOT done / NOT verified / assumptions: explicit list
Next recommended task: ID
```

---

## 11. Style of work

- Prefer small commits using Conventional Commits (`feat:`, `fix:`, `sec:`, `perf:`, `refactor:`, `test:`, `docs:`, `chore:`). Reference the task ID.
- Trunk-based development: short-lived branches `task/<ID>-<slug>`; feature flags for incomplete user-visible work; never commit directly to `main`.
- **Never stack branches.** Cut each work branch from the latest `origin/main` (`git fetch` + `git merge --ff-only origin/main` before starting) and open exactly ONE PR per branch. Do not base a branch on another open branch: when the stacked PR and a main-targeted mirror both merge, the shared edits land twice and duplicate `docs/architecture/ARCHITECTURE.md`/`PHASE-1.md` rows. Re-sync and scan `main` for duplicate rows after every merge.
- Code comments explain *why*, not *what*. Public interfaces have doc comments with security notes (input trust level, error cases).
- Naming: be explicit. No abbreviations other than those in the glossary of `docs/architecture/ARCHITECTURE.md`.
- Prefer deleting code to adding code. No dead code, no commented-out code, no unused dependencies.

---

## 12. Languages in this project (rules in docs/standards/CODING_STANDARDS.md)

- **Rust**: data plane, CLI, operator. `#![forbid(unsafe_code)]` by default; `unsafe` only with ADR + review + tests + comment proving invariants.
- **TypeScript (strict)**: control plane, Studio, SDKs, templates. `strict`, no `any` in exported APIs, schema-validated I/O.
- **SQL / PL/pgSQL**: migrations, policies, queues, outbox, history. Every migration is reviewed for lock risk and tested up (and down or forward-fix noted).
- No other application language without an ADR.

---

## 13. Dashboard/design duties

When touching Studio or any user-facing text: follow `docs/standards/DESIGN_SYSTEM.md` (tokens, components, accessibility, plain-language copy, destructive-action patterns, Simple vs Developer Mode). Every screen has loading, empty, error, and permission-denied states.

---

## 14. If you are stuck or unsure

Stop, write down what you know, what you tried, and what you need. Honest "I could not verify X" is always better than a confident wrong answer. Never ship code you do not understand.
