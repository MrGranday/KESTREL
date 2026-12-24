# SECURITY.md — Security Requirements for Every Line of Code

> Applies to all code, infrastructure, tests, docs, and operations. Referenced by `docs/agent/AGENT.md`.
> Cite control IDs (e.g. `SEC-TEN-03`) in PR descriptions.
> **Honesty rule:** this document defines engineering controls. It is not a certification and does not guarantee absence of vulnerabilities. Say what was tested; never claim compliance you do not hold.

## Reporting a vulnerability

Do **not** open a public issue for a suspected vulnerability.

- Use GitHub private vulnerability reporting:
  <https://github.com/MrGranday/KESTREL/security/advisories/new>.
- If that is unavailable, contact the maintainer listed in
  [MAINTAINERS.md](MAINTAINERS.md) through a private channel.
- Include the affected component and commit, a minimal reproduction, impact,
  and any suggested fix. Do not include third-party data or secrets.
- Test only against your own local deployment. Do not test production, other
  tenants, or accounts you do not own.
- We aim to acknowledge within 3 business days and to agree a disclosure
  timeline with you. Please give us reasonable time to fix before publishing.
- Credit is offered in the advisory and release notes unless you prefer to
  remain anonymous.

This is a volunteer project and this policy is not a bug bounty programme.

## 1. Frameworks this design is mapped to (use them as review lenses)
| Framework | Use |
|---|---|
| OWASP ASVS (Application Security Verification Standard) | Verification checklist for web/API/auth/session/crypto/logging. Target **Level 2 for all services; Level 3 for auth, key management, tenant isolation, and secrets handling.** |
| OWASP Top 10 (Web) and OWASP API Security Top 10 | Threat categories for Studio and APIs (broken access control, injection, SSRF, security misconfiguration, vulnerable components, auth failures, resource consumption, unsafe API consumption). |
| OWASP Top 10 for LLM applications | Applies to Simple Mode / AI planner / MCP (prompt injection, insecure output handling, excessive agency). |
| STRIDE threat modelling | Per-service threat tables (§4). |
| CWE Top 25 | Static-analysis rule selection and code review focus. |
| NIST SSDF (SP 800-218) | Secure software development lifecycle practices (§2). |
| SLSA | Build provenance and artefact integrity targets (§9). |
| CIS Benchmarks (Kubernetes, Postgres, container OS) | Infrastructure hardening baselines (§10). |
| NIST SP 800-63B (digital identity) and OWASP Authentication/Password/Session Cheat Sheets | Authentication design (§5). |
| NIST SP 800-57 / 800-131A guidance on key management and algorithms | Crypto lifecycle (§6). |
| SOC 2 Trust Services Criteria (security, availability, confidentiality; privacy where applicable), ISO/IEC 27001 Annex A themes, GDPR principles | Control families we collect evidence for; **no certification claim before an audit is complete.** HIPAA/PCI only via scoped configurations (hosted payment fields; no cardholder data handled). |

## 2. Secure development lifecycle (SDL) — applies to every task
1. **Design:** threat questions (§3) answered before coding. High-risk areas (auth, tenancy, keys, billing, sandbox, restore) require a written threat model section in the PR and human review.
2. **Code:** follow `docs/standards/CODING_STANDARDS.md`; no unsafe patterns (§7).
3. **Review:** security-critical paths (auth, tokens, crypto, policy engine, tenant isolation, metering/caps, backup/restore, function sandbox, secrets) require a **qualified human reviewer**; AI self-review is not sufficient.
4. **Test:** unit + negative + abuse + cross-tenant tests; fuzzing for parsers; property tests for invariants.
5. **Scan (CI, blocking):** SAST, dependency vulnerability audit, secret scanning, licence check, container/IaC scanning, SBOM generation.
6. **Release:** signed artefacts, provenance, staged rollout, rollback plan.
7. **Operate:** logging, alerting, incident response, access reviews, vulnerability management SLAs (§12).

## 3. Per-change security questions (answer in every PR)
1. What untrusted input enters? How is it validated (schema, limits)?
2. Who is allowed to do this? Where is authorisation enforced? What happens with no credentials, wrong tenant, expired/revoked credentials?
3. What data is read/written? Is any sensitive (credentials, PII, secrets)? Is it encrypted, redacted in logs, minimised?
4. Can one tenant affect or see another (data, quota, performance, cache, queue, file path, log)? Which test proves not?
5. What is the worst abuse (DoS, enumeration, replay, SSRF, injection, privilege escalation)? Which control and test cover it?
6. What happens on failure/timeout/partial failure? Does it fail closed? Are retries safe (idempotent)?
7. What new dependency or permission is introduced? Why is it needed and safe?
8. What gets logged/audited? Are secrets absent?
9. What is the rollback/roll-forward and data-loss risk?

## 4. Threat model by component (STRIDE, abridged) — extend per task
| Component | Spoofing | Tampering | Repudiation | Info disclosure | DoS | Elevation of privilege |
|---|---|---|---|---|---|---|
| Gateway | forged keys/JWT; header spoofing of internal context | request smuggling, header injection | missing audit | leaking internal errors/hosts | slowloris, large bodies, connection floods | bypass of caps/keys, SSRF to internal |
| Data API | forged internal context | SQL injection via identifiers/filters | missing request IDs | cross-tenant data via role/claims mistakes | expensive queries, deep embeds | role switching mistakes, security-definer misuse |
| Auth | credential stuffing, token replay, OAuth mix-up | token tampering, alg confusion | no login audit | user enumeration, timing leaks | hash CPU exhaustion | refresh reuse, account linking takeover |
| Control plane | stolen platform sessions | IDOR on project/org IDs | unaudited admin actions | secret exposure in API | provisioning storms | RBAC gaps, privilege chaining |
| Operator/provisioning | forged desired state | drift/tampering of cluster resources | missing operation log | secrets in manifests | runaway reconcile loops | over-privileged service accounts |
| Storage | forged signed URLs | path traversal, MIME spoofing | missing access logs | bucket listing, public exposure | huge uploads, egress abuse | cross-prefix access |
| Realtime | channel spoofing | message injection | — | RLS filter leaks, row existence leaks | connection floods, slow consumers | subscribing to other tenants |
| Functions | secret theft | sandbox escape, artefact tampering | unlogged invocations | env/secret leakage, SSRF to metadata | CPU/memory/fork bombs | host/kernel escape |
| Notifier | spoofed sender domains | template injection | undelivered/untracked messages | PII in logs/templates | email/SMS bombing | open relay abuse |
| Studio | session hijack, clickjacking | XSS, CSRF | — | tokens in storage/logs | heavy queries from UI | confused-deputy actions |
| AI planner/MCP | prompt injection impersonating user | tool-call tampering | unlogged agent actions | data exfiltration via prompts | token/cost exhaustion | excessive agency, self-approval |
| CI/CD & supply chain | compromised maintainers/actions | malicious dependency, tampered build | unsigned artefacts | secrets in CI logs | resource abuse | over-privileged tokens |

## 5. Authentication, sessions, authorisation controls
| ID | Control |
|---|---|
| SEC-AUTHN-01 | Passwords hashed with **Argon2id**, per-user salt, parameters at or above the current OWASP minimum, tuned to ~50–100 ms on production hardware, stored with parameter metadata for transparent rehash; optional pepper from KMS; hashing runs in a bounded worker pool. |
| SEC-AUTHN-02 | No password truncation silently; allow long passphrases (≥ 64 chars) and all Unicode; check against breached-password corpus using k-anonymity; no composition rules that reduce entropy; no security questions. |
| SEC-AUTHN-03 | Uniform responses and timing for login/recovery/signup to prevent user enumeration; constant-time comparisons. |
| SEC-AUTHN-04 | MFA: TOTP and WebAuthn/passkeys; recovery codes single-use, hashed; MFA required for all platform privileged roles; step-up (AAL2) for sensitive operations. |
| SEC-AUTHN-05 | OAuth/OIDC: authorization code + PKCE, `state` and `nonce` validated, exact redirect URI matching against allow-list, issuer/audience validation, provider tokens stored encrypted. |
| SEC-AUTHN-06 | Rate limits and lockout/backoff per IP, per account, per device; CAPTCHA hook; credential-stuffing detection signals. |
| SEC-SESS-01 | Access tokens short-lived JWT signed with **EdDSA or ES256**; algorithm allow-list; `kid` pinning; `iss`/`aud`/`exp`/`nbf` validated; clock skew bounded; JWKS served with caching headers; key rotation with overlap. |
| SEC-SESS-02 | Refresh tokens: 256-bit random, stored as hash only, single-use with rotation, **reuse detection revokes the whole token family**; absolute and idle lifetimes; device/session list and revoke. |
| SEC-SESS-03 | Cookies (Studio): `Secure`, `HttpOnly`, `SameSite=Lax/Strict`, `__Host-` prefix where possible; CSRF tokens for state-changing requests; session fixation prevented (rotate on login/privilege change). |
| SEC-AUTHZ-01 | **Deny by default.** Central authorisation layer; every handler declares required permission; missing declaration = build/test failure. |
| SEC-AUTHZ-02 | RBAC for platform (org/project) with server-side checks on every route; object-level checks (no IDOR): resources are always fetched through the caller's scope. |
| SEC-AUTHZ-03 | Database authorisation via roles + grants + RLS. New tables: RLS enabled, **no default grants** to client roles. Views `security_invoker`. `SECURITY DEFINER` functions: empty `search_path`, private schema, explicit `EXECUTE` grants. |
| SEC-AUTHZ-04 | API keys: opaque, prefixed, hashed at rest; multiple per project; revocable; last-used tracking; secret keys never accepted from browser contexts; publishable keys cannot reach privileged operations. |
| SEC-AUTHZ-05 | Privileged/admin actions: step-up auth, approval for destructive production changes, just-in-time access for operators, all audited. |
| SEC-AUTHZ-06 | Agent credentials: separate, short-lived, scoped, read-only on production by default; agents cannot approve their own changes. |

## 6. Cryptography and secrets
| ID | Control |
|---|---|
| SEC-CRYPTO-01 | TLS 1.2+ (prefer 1.3) externally; mTLS internally; modern cipher suites only; HSTS; certificate automation; no TLS verification disabling anywhere (including tests that reach beyond localhost). |
| SEC-CRYPTO-02 | Data at rest encrypted (disk/DB/object store). Application-level envelope encryption for secrets: per-tenant data keys wrapped by KMS master keys; rotation supported. |
| SEC-CRYPTO-03 | Approved primitives only: AES-256-GCM or ChaCha20-Poly1305 (AEAD), SHA-256/384/512, HMAC-SHA-256, Ed25519/ECDSA P-256, X25519, Argon2id, HKDF. Use maintained libraries (audited where available). **Never** implement primitives; **never** use MD5/SHA-1/DES/RC4/ECB/unauthenticated CBC for security purposes. |
| SEC-CRYPTO-04 | Randomness from the OS CSPRNG; token length ≥ 128 bits entropy (256 for long-lived secrets). |
| SEC-CRYPTO-05 | Signatures and MACs compared in constant time; domain separation labels in signed payloads (e.g. internal context, signed URLs, webhooks). |
| SEC-SEC-01 | Secrets only via the secret-manager interface; no secrets in repo, images, env files committed, logs, error messages, URLs, client bundles, test fixtures, or AI prompts. Secret scanning on every push and in history. |
| SEC-SEC-02 | Secret values are redacted by type (`Secret<T>` wrapper that implements no `Display`/`Debug` of the value). |
| SEC-SEC-03 | Rotation procedures and tests exist for: JWT signing keys, API keys, DB credentials, provider API keys, webhook secrets. Leaked-key response is a documented runbook. |
| SEC-SEC-04 | Webhooks signed (HMAC-SHA-256 with timestamp and replay window); verify with constant-time compare. |

## 7. Secure coding rules (must/never)
| ID | Rule |
|---|---|
| SEC-CODE-01 | Validate input with allow-list schemas at every boundary; reject unknown fields on writes; enforce max sizes, depths, array lengths; canonicalise before validating (Unicode, paths, URLs). |
| SEC-CODE-02 | Output encoding for the sink (HTML, JSON, SQL, shell, headers, logs). No string-built SQL, shell commands, HTML, or file paths from untrusted data. |
| SEC-CODE-03 | No shell-outs with user-controlled arguments. If a subprocess is unavoidable: fixed binary path, argument array (no shell), resource limits, sandbox. |
| SEC-CODE-04 | File handling: generated server-side names; no user-supplied paths; canonicalise and confine to a root; MIME sniffing + allow-list; size limits; stream, do not buffer. |
| SEC-CODE-05 | SSRF defence for any server-side fetch of user-supplied URLs: scheme allow-list, DNS resolution pinning, deny private/link-local/loopback/metadata ranges, no redirects to denied ranges, timeouts, size caps, egress via proxy. |
| SEC-CODE-06 | Concurrency safety: no shared mutable state without synchronisation; TOCTOU-safe patterns (atomic DB operations, unique constraints, advisory locks); idempotency for retried operations. |
| SEC-CODE-07 | Resource exhaustion: bounded queues/channels/caches, timeouts on every I/O call, backpressure, pagination caps, query cost limits, regex with linear-time engines or bounded input. |
| SEC-CODE-08 | Error handling: no panics/unwraps on untrusted input paths (Rust); no unhandled promise rejections (TS); structured errors; no sensitive data in errors. |
| SEC-CODE-09 | Rust: `#![forbid(unsafe_code)]` default; `unsafe` needs ADR + justification + tests + miri/sanitizer run where applicable. TypeScript: strict mode; no `eval`/`new Function`; no prototype pollution patterns (use `Object.create(null)`/Map for untrusted keys). |
| SEC-CODE-10 | Time-of-check/time-of-use for authorisation: perform the check in the same transaction/scope as the action. |
| SEC-CODE-11 | Deserialisation: typed parsers only; no polymorphic/unsafe deserialisation; limit recursion depth. |
| SEC-CODE-12 | Feature flags and debug endpoints are off by default in production; no debug backdoors; no default credentials. |

## 8. Multi-tenancy controls (the highest-risk area)
| ID | Control |
|---|---|
| SEC-TEN-01 | Tenant context derives from trusted routing (host → project ref → control-plane registry), signed internally, and re-validated at each service. Client-provided tenant identifiers are never authoritative. |
| SEC-TEN-02 | One database per project (Tier S on shared cluster). Per-project roles with no superuser, no `CREATEDB/CREATEROLE`, no access to other databases; `PUBLIC` privileges revoked; extension allow-list; untrusted PL languages disallowed. |
| SEC-TEN-03 | Caches, queues, subjects, object keys, log indices, and metrics are namespaced by project; no wildcard subscriptions across projects. |
| SEC-TEN-04 | Per-tenant quotas: connections, statement timeout, concurrency, rows, bytes, CPU-ms (where measurable), egress; noisy-neighbour detection with automated throttling and tenant freeze (kill-switch). |
| SEC-TEN-05 | **Every new endpoint, table, queue, cache key, and storage path ships with a cross-tenant negative test** in `tests/isolation`. A missing isolation test fails review. |
| SEC-TEN-06 | Functions run in sandboxes with no access to control-plane networks, no host credentials, egress allow-list, per-tenant secrets only. |
| SEC-TEN-07 | Realtime/search/export/AI features must apply the same authorisation as direct data access (RLS) and be tested for existence/column leaks. |

## 9. Supply chain and build integrity
| ID | Control |
|---|---|
| SEC-SC-01 | Lockfiles committed; exact versions; dependency review on PR; automated updates respect a **minimum release age (≥ 14 days)**; no unpinned `latest`. |
| SEC-SC-02 | Vulnerability audit (Rust/JS/containers/IaC) blocks on critical/high unless a time-boxed, documented exception is approved. |
| SEC-SC-03 | SBOM (SPDX or CycloneDX) generated per release; licence policy enforced in CI. |
| SEC-SC-04 | CI hardening: least-privilege tokens, pinned third-party actions by commit SHA, no secrets in PR builds from forks, ephemeral runners, protected branches, required reviews, signed commits/tags for releases. |
| SEC-SC-05 | Containers: minimal/distroless base pinned by digest, non-root user, read-only root FS, dropped capabilities, no shell where possible; images signed; provenance attestation (SLSA-style) verified at deploy. |
| SEC-SC-06 | Reproducible/hermetic builds where feasible; build in isolated environment; no network during compile except through approved mirrors. |

## 10. Infrastructure and platform hardening
| ID | Control |
|---|---|
| SEC-INF-01 | Network: default-deny network policies; separate subnets/namespaces per zone; private endpoints for databases and object stores; egress restricted and logged. |
| SEC-INF-02 | Kubernetes: Pod Security Standards (restricted), no privileged pods, no host mounts, resource requests/limits, service-account tokens only where needed, RBAC least privilege, admission policies (image signature, registry allow-list). |
| SEC-INF-03 | IaC scanned; changes via PR; drift detection; no manual console changes in production (break-glass only, audited). |
| SEC-INF-04 | Postgres hardened per CIS: SCRAM auth, TLS required, `pg_hba` restricted, logging of DDL/connections, `statement_timeout`/`idle_in_transaction_session_timeout`, role attribute review. |
| SEC-INF-05 | WAF/DDoS protection at the edge; per-IP and per-key limits; bot management for auth endpoints. |
| SEC-INF-06 | Backups encrypted, in a separate account/credential boundary, immutability/retention locks, restore drills automated and reported. |
| SEC-INF-07 | Operator access: SSO + hardware-key MFA, just-in-time elevation with approval and expiry, session recording for production DB access, quarterly access reviews. |

## 11. Logging, audit, privacy
| ID | Control |
|---|---|
| SEC-LOG-01 | Structured logs: timestamp, service, version, request/trace ID, project ID (where safe), actor, action, outcome, duration. **Never** log secrets, tokens, passwords, full card/ID numbers, raw request bodies by default. |
| SEC-LOG-02 | Audit events (separate store, append-only, hash-chained or signed) for: authentication events, role/permission changes, key lifecycle, project lifecycle, policy/migration deployments, data export/deletion, admin/operator access, agent actions, billing/cap changes. |
| SEC-LOG-03 | PII minimisation: collect only what is needed; classify fields; encrypt sensitive columns; retention schedules enforced by jobs; data-subject export/delete supported. |
| SEC-LOG-04 | Security alerting: auth anomalies, key misuse, policy widening, exposure of tables/buckets, unusual egress, cap anomalies, privilege escalation attempts. |
| SEC-PRIV-01 | Region pinning respected for data, logs, backups; AI/provider calls disclosed and disable-able; customer content never used for model training by default. |

## 12. Vulnerability management and incident response
- **SLAs (targets):** critical ≤ 24 h to mitigate, high ≤ 7 days, medium ≤ 30 days, low ≤ 90 days; exceptions need documented risk acceptance with expiry.
- **Disclosure:** `SECURITY.txt`/policy published before public beta; private reporting channel; safe-harbour language reviewed by counsel; bug-bounty before GA.
- **Incident response:** severity levels, on-call, containment (tenant freeze, key revocation, token invalidation), evidence preservation, customer communication templates, post-incident review within 5 working days. Exercised twice a year (tabletop + technical).
- **Penetration testing:** independent test before the first public Tier S launch and annually; findings tracked to closure.

## 13. Security test catalogue (what must exist in CI over time)
| Suite | Content | Gate |
|---|---|---|
| `tests/isolation` | Every endpoint/table/queue/key/path × wrong tenant × anonymous × expired/revoked credentials | Blocking |
| `tests/security/authz-matrix` | Role × resource × action allow/deny matrix for platform RBAC | Blocking |
| `tests/security/jwt` | alg=none, alg confusion, wrong `kid`, expired, wrong audience/issuer, replayed refresh | Blocking |
| `tests/security/injection` | SQL/NoSQL/command/header/log injection payload corpora against every input | Blocking |
| `tests/security/ssrf` | Private ranges, DNS rebinding, redirects, IPv6 forms | Blocking |
| `tests/security/dos` | Large bodies, deep JSON, slow clients, connection floods, expensive queries | Blocking (budgets) |
| `tests/fuzz` | Query parser, filter grammar, JWT parsing, multipart/tus, migration linter, App Plan compiler | Smoke on PR; long runs nightly |
| `tests/security/secrets` | Bundle scan (no secrets in Studio/SDK output), log redaction tests, error-message leak tests | Blocking |
| `tests/security/policy-corpus` | Seeded RLS misconfigurations; linter true/false positives | Blocking |
| Chaos/resilience | Dependency outages, clock skew, partition, slow DB | Pre-release |

## 14. Compliance evidence collection (to prepare for SOC 2 / ISO 27001 later)
Keep machine-generated evidence from day one: access reviews, change approvals (PR history), CI results, vulnerability reports and closures, backup/restore drill reports, incident records, vendor reviews, employee security training, policy documents with version history. Store in `docs/compliance/` (index only; sensitive evidence in the compliance tool). **Do not state certification status in product copy until an auditor issues a report.**

## 15. Absolute prohibitions
1. Disabling TLS verification, auth checks, RLS, rate limits, or tests to "make it work".
2. Hard-coded credentials, keys, tokens, or default passwords — even in examples.
3. Logging or returning secrets, tokens, password hashes, or stack traces to clients.
4. Using client-supplied tenant/project identifiers as authority.
5. Building SQL, shell, HTML, or file paths by concatenating untrusted input.
6. Writing custom cryptography or token formats.
7. Giving any service broader network/credential access "temporarily".
8. Shipping features that bypass approval/audit for destructive or privilege-widening actions.
9. Adding telemetry that captures customer content.
10. Merging with failing security scans without a documented, time-boxed exception approved by a human.
