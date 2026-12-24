# Issue Registry

The GitHub issue tracker is the source of truth:
<https://github.com/MrGranday/KESTREL/issues>

Every issue carries an experience level, type, area, priority, and
milestone. Labels and how to write a good issue are documented in
[ISSUE-TAXONOMY.md](ISSUE-TAXONOMY.md).

## Contributor Experience

| Issue | Title | Level |
|---|---|---|
| #64 | Add crate-level READMEs for every Rust crate | beginner |
| #65 | Add service README and RUNBOOK stubs for the control plane | beginner |
| #66 | Add package READMEs for sdk-js, policy-linter, test-kit, and schemas | beginner |
| #67 | Add apps/studio README with local run and test steps | beginner |
| #68 | Add CI badges, community links, and a 10-minute quickstart to README | beginner |
| #69 | Add a make help smoke test and document every target | beginner |
| #70 | Add OpenAPI example requests to the error registry docs | beginner |
| #71 | Add kestrel --version --json build metadata | beginner |
| #72 | Add CLI tests for init and status JSON envelopes | beginner |
| #73 | Add docs/GLOSSARY.md from the architecture glossary | beginner |
| #74 | Add scripts/dev-setup.ps1 and scripts/dev-setup.sh | beginner |
| #75 | Add SPDX license headers to Rust and TypeScript sources | beginner |
| #76 | Add a docs/CONTRIBUTOR-GUIDE.md with the first-PR path | beginner |
| #77 | Add a good-first-issue triage checklist for maintainers | beginner |

## Phase 1 - Core MVP

| Issue | Title | Level |
|---|---|---|
| #78 | Control plane: add PgControlStore audit and idempotency parity tests | intermediate |
| #79 | Control plane: publish OpenAPI v0.3.0 and contract tests | intermediate |
| #80 | Data API: execute planned SELECT, INSERT, UPDATE, and DELETE against Postgres | intermediate |
| #81 | Data API: add RLS allow and deny integration tests | intermediate |
| #82 | Gateway: verify JWTs with a JWKS cache and algorithm allow-list | intermediate |
| #83 | Gateway: sign and propagate the internal tenant context | intermediate |
| #84 | SDK: generate typed resources from packages/schemas | intermediate |
| #85 | SDK: add async pagination helpers for control and data APIs | intermediate |
| #86 | Policy linter: build the expression engine for USING and WITH CHECK | intermediate |
| #87 | Policy linter: add pgTAP emission golden tests | intermediate |
| #88 | Migrations: add checksums after the hash ADR | intermediate |
| #89 | Migrations: apply and detect drift against a real Postgres | intermediate |
| #90 | CLI: add kestrel dev for a local control-plane and Postgres stack | intermediate |
| #91 | CLI: add kestrel typegen | intermediate |
| #92 | Studio: add the design-token package and contrast tests | intermediate |
| #93 | Studio: add the table/editor shell with loading, empty, error, and denied states | intermediate |
| #94 | Test kit: add tenant fixtures and fake external providers | intermediate |
| #95 | Schemas: generate OpenAPI and JSON Schema from one source | intermediate |
| #96 | Control plane: add RBAC middleware and authorization matrix tests | intermediate |
| #97 | Testing: scaffold the tenant-isolation suite | intermediate |
| #98 | Performance: add a k6 load-test harness for p95 budgets | intermediate |
| #99 | Observability: add request IDs and structured logs across services | intermediate |
| #100 | Auth: implement Argon2id passwords, sessions, refresh rotation, and JWKS | advanced |
| #104 | Metering: add the usage bus, hard spend caps, and quota headers | advanced |
| #105 | Security: make the tenant-isolation suite a blocking merge gate | advanced |
| #106 | Security: complete per-service STRIDE threat models | advanced |
| #108 | Release: add SBOM, dependency audit, and SLSA provenance | advanced |
| #114 | API: define versioning and a 12-month deprecation policy | advanced |

## Phase 2 - Differentiation

| Issue | Title | Level |
|---|---|---|
| #109 | Reliability: add a chaos and failure-injection suite | advanced |
| #116 | AI: add an MCP server and scoped agent sandboxes | advanced |
| #117 | Platform: add branch/deploy DAG with isolated databases | advanced |
| #118 | Database: add Time Machine PITR restore with preview | advanced |
| #119 | Studio: add the Simple Mode plan compiler | advanced |

## Phase 3 - Full backend

| Issue | Title | Level |
|---|---|---|
| #101 | Realtime: implement policy-authorised channels and resume windows | advanced |
| #102 | Storage: implement buckets, signed URLs, and resumable uploads | advanced |
| #103 | Functions: build the isolate/WASM sandbox and triggers | advanced |
| #107 | Security: add envelope encryption and KMS-backed key rotation | advanced |
| #115 | SDK: generate Python, Swift, Kotlin, and Dart clients from OpenAPI | advanced |

## Phase 4 - Scale and Enterprise

| Issue | Title | Level |
|---|---|---|
| #110 | Infrastructure: add multi-region deployment and restore drills | advanced |
| #111 | Enterprise: add SSO (SAML) and SCIM provisioning | advanced |
| #112 | Privacy: add retention jobs and data-subject request tooling | advanced |
| #113 | Database: add read replicas and partitioning automation | advanced |

## Live filters

- Beginner: <https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Abeginner>
- Intermediate: <https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Aintermediate>
- Advanced: <https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Aadvanced>
- Good first issue: <https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22>
- Help wanted: <https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22>
- Security: <https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Asecurity>

