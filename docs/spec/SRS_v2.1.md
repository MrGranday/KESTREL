# NEXT-GENERATION BACKEND-AS-A-SERVICE

**Software Requirements Specification & Technical Blueprint**

Supabase-class capability parity, plus the features developers, no-code builders and non-technical creators keep asking for. Codename: **KESTREL** (working name).

**Version 2.1** (supersedes v2.0 and v1.0) | 13 October 2026  
**Status:** Baseline for product, architecture and investor review  
**Audience:** Founders, engineering, security, DevOps, QA, design, early investors

---

## Document control

| Item | Description |
|------|-------------|
| **Purpose** | Define the product, requirements, architecture, technology choices, implementation approach, cost model, quality attributes, safety controls, delivery plan and acceptance criteria for a Supabase-parity BaaS with deliberate differentiation. |
| **Version / date** | 2.1 / 13 October 2026. Supersedes v2.0 and v1.0. v2.1 adds Section 19 (evidence-based Supabase audit, batch 1) and Section 20 (agent-era amendments); key-handling text in Section 11 corrected to match audited behaviour. |
| **Status** | Draft baseline. Fit for discovery, estimation, architecture review and seed-stage planning. Not a frozen contract. |
| **Requirement language** | MUST = mandatory; SHOULD = strongly recommended; MAY = optional. Every requirement has a unique, stable ID. |
| **Priority** | P0 = launch blocker; P1 = core release; P2 = post-MVP; P3 = later / enterprise. |
| **Delta column (Δ)** | In requirement tables: blank = carried unchanged from v1.0; REV = revised; NEW = added in v2.0. |
| **Verification** | A requirement is complete only when its acceptance evidence passes in the stated deployment mode. |
| **Evidence discipline** | Technology and cost statements in this document are engineering judgement or illustrative models. Anything labelled hypothesis, illustrative or to benchmark MUST be validated before it is used in marketing, pricing or contracts. |

> **Important accuracy and legal note**  
> “100% the same as Supabase” is a parity objective, not a claim that this document has already captured every current Supabase feature, limit, plan restriction or behaviour. Supabase changes continuously and this specification was not produced by a live audit of its product. The team must run the dated parity audit in Appendix A before freezing scope. Do not use the Supabase name or marks in the product; compatibility claims must be limited to tested behaviour.

### What changed from v1.0 to v2.0

| Area | v1.0 baseline | v2.0 change |
|------|---------------|-------------|
| **Audience** | Developers only (implicitly). | Three explicit audiences: developers, non-developer builders, and non-technical users (Sections 3, 7.1). |
| **Differentiation** | Safety, diagnosis, cost transparency, AI assistance. | Adds 11 differentiation pillars, ~120 new requirements: spend caps, undo/time-travel, Simple Mode, built-in email/payments/search/flags/analytics, agent safety, offline sync, compliance tooling. |
| **Implementation** | Not specified (architecture diagrams only). | Full technology-stack decision record with language comparison, subsystem designs, data model DDL, API/error/JWT contracts, CLI surface, repo layout, build-vs-reuse strategy (Sections 8–11). |
| **Performance / cost** | Targets only. | Performance budgets, benchmark plan, capacity model, unit-economics model, FinOps controls (Sections 12, 14). |
| **Delivery** | Phases 0–4 at a high level. | Week-by-week MVP plan, team shape, YC-style milestones, metrics, hiring and GTM (Sections 16–17). |
| **Risks** | 9 risks. | 30+ risks with owners and mitigations; legal/licensing and supplier risks added (Section 18). |
| **Parity audit** | 24 rows. | Adds licence, evidence and deployment-mode columns; adds a prioritised wishlist backlog (Appendix B). v2.1: batch-1 audit of Supabase docs (Section 19), 8 new parity rows, ~45 requirement additions/revisions, batch-2 reading list. |
| **Agent era (v2.1)** | Not covered. | Section 20: CLI/API parity, hosted MCP, agent budgets, dry-run, agent-assisted engineering policy. |

---

## Table of contents

| Section | Page |
|---------|------|
| Document control | 2 |
| Table of contents | 3 |
| 1. Executive summary and product vision | 4 |
| 2. Analysis of the v1.0 baseline | 6 |
| 3. Market needs, users and the wishlist | 7 |
| 4. Product strategy, positioning and licensing | 10 |
| 5. Scope, assumptions and constraints | 12 |
| 6. Functional requirements: core parity baseline | 14 |
| 7. Differentiating functional requirements | 21 |
| 8. System architecture | 29 |
| 9. Technology stack and language decisions | 32 |
| 10. Subsystem design: how it works and how to build it | 36 |
| 11. Data model, API contracts and developer interfaces | 42 |
| 12. Non-functional requirements and performance budgets | 46 |
| 13. Security and privacy requirements | 49 |
| 14. Operations, reliability and cost engineering | 51 |
| 15. Testing and acceptance strategy | 53 |
| 16. Delivery plan: how to build it | 54 |
| 17. Business model, pricing principles and go-to-market | 57 |
| 18. Risks and mitigations | 58 |
| 19. Evidence-based Supabase parity audit (batch 1) | 60 |
| 20. Agent-era amendments (from the Rails World 2026 keynote) | 68 |
| Appendix A. Supabase feature-parity audit register | 70 |
| Appendix B. Prioritised wishlist backlog (scoring template) | 72 |
| Appendix C. Requirement-to-section traceability (summary) | 73 |
| Appendix D. Glossary | 74 |
| Appendix E. Open questions and next actions | 75 |
| Appendix F. Reference sources for the parity audit | 76 |

---

## 1. Executive summary and product vision

KESTREL is a backend platform that gives any application the things it always needs: a relational database, authentication, generated APIs, file storage, realtime messaging, server-side functions, background jobs and operational tooling. It keeps the Postgres-centred model that made Supabase popular, then removes the three things that most often hurt teams after the first demo: surprise bills, unsafe defaults, and operational opacity. It also widens the audience from developers to the far larger group of people who need a backend but do not want to operate one.

### 1.1 Vision statement

> Any person with an idea – coder, designer, founder or complete beginner – can ship a secure, observable, production-grade backend in minutes, understand what it costs before it costs anything, undo mistakes, and leave with all their data at any time.

### 1.2 The investor-style thesis (Y Combinator framing)

| Question | Answer |
|----------|--------|
| **What do we make?** | A Postgres-native BaaS with capability parity to the category leader plus a built-in layer of “the other 10 things every app needs” (email, payments/entitlements, search, flags, analytics, workflows) and a Simple Mode that needs no SQL. |
| **Who needs it?** | (1) Developers tired of stitching 8 vendors together. (2) The rapidly growing group building apps with no-code tools and AI coding assistants who need a real, safe backend. (3) Agencies and small businesses that want an app, not an infrastructure project. |
| **Why now?** | AI coding assistants and agents generate apps faster than people can secure them; they need a backend with safe defaults, guardrails, previews and approvals. Postgres has become the default database; serverless Postgres, WASM runtimes and cheap object storage make a lower-cost architecture possible. |
| **Why us / the wedge?** | Start with the highest-pain, lowest-cost-to-fix problems: hard spend caps, one-click undo, policy simulator, instant local start, and a free tier that never “pauses”. These are measurable, demo-able and hard for incumbents to copy quickly without revisiting their architecture or pricing. |
| **Moat** | Compounding data and workflow advantages: (a) policy/migration safety corpus learned from real incidents; (b) template and recipe ecosystem; (c) the lowest unit cost via a Rust data plane and storage/compute separation; (d) trust: open-core, portability and no lock-in. |
| **How do we make money?** | Usage-based plans with hard caps, per-seat team features, dedicated/BYO-cloud tiers, marketplace revenue share, and enterprise governance. |
| **Key risk** | Scope. Mitigation: ship a vertical slice (Phase 1) in 12 weeks; reuse proven open-source components; rewrite only measured hot paths. |

### 1.3 Product principles

- **Postgres-first.** Standard SQL, transactions, extensions where supported, and Row-Level Security as the core authorisation model.
- **Safe by default, fast by default.** Private storage, RLS on, least privilege, secret isolation, spend caps ON, deploy gates ON.
- **Progressive complexity.** A beginner never sees SQL; an expert can drop to raw SQL, raw Postgres and raw config at any time. Same system, two depths.
- **Every action is reversible or approved.** Destructive changes require approval; data changes are recoverable through history and point-in-time restore.
- **Operational transparency.** Cost, limits, location, backups, risk and health are always visible and explained in plain language.
- **No lock-in.** Standard Postgres, S3-compatible storage, OpenAPI, OIDC and documented export. Self-hosting is a first-class path.
- **Evidence-based automation.** AI suggestions cite real logs, schema and traces; AI never writes to production without human approval.
- **Efficiency is a feature.** Lower memory, lower CPU and lower egress per request translate directly into lower prices and a better free tier.

### 1.4 Product at a glance

| Layer | What the customer gets | Primary audience |
|-------|------------------------|------------------|
| **Core backend (parity)** | Postgres + RLS, Auth, REST/GraphQL APIs, Storage, Realtime, Functions, Cron/Queues, CLI, SDKs, local dev, branching | Developers |
| **Safety & control** | Spend caps, risk reports, policy simulator, approval gates, undo/time-travel, restore drills, exposure alerts | All |
| **Built-in primitives** | Email/SMS/push, payments & entitlements, hybrid search, feature flags, product analytics, KV cache, durable workflows, rate-limit primitive | Developers, no-code builders |
| **Simple Mode & Studio** | Describe-your-app, templates, spreadsheet-style data editor, visual rules builder, plain-language errors, admin panel generator | Non-developers, beginners |
| **AI & agents** | AI migration/policy assistant (human-approved), MCP server, agent sandboxes and branches, vector + hybrid search | Developers, AI-assisted builders |
| **Portability & trust** | Open-core, export/import, Supabase/Firebase importers, BYO-cloud, regional pinning, compliance packs | Teams, enterprises |

---

## 2. Analysis of the v1.0 baseline

v1.0 is a disciplined, honest requirements baseline. This section records what was reviewed, what was kept, and what was found missing for a founder who must both build the product and convince investors.

### 2.1 Strengths retained

- Honest framing of “100% parity” as an audited objective with evidence rules (kept and extended in Appendix A).
- Clear control-plane / data-plane separation and failure-mode thinking (kept; deepened in Sections 8 and 10).
- Every requirement has a stable ID, priority and acceptance evidence (kept; all v1.0 IDs preserved).
- Strong safety posture: approvals for destructive operations, no autonomous AI writes, tenant-isolation as a blocking gate (kept; extended).
- Realistic scope control: single-region MVP, no global active-active writes, no premature compliance claims (kept).

### 2.2 Gaps found and how v2.0 closes them

| # | Gap in v1.0 | Why it matters | Resolution in v2.0 |
|---|-------------|----------------|--------------------|
| G1 | No implementation detail: no languages, frameworks, data stores, runtimes or build order. | A requirements document that cannot be turned into a build plan is not enough for an engineering head or an investor. | Sections 9–11: stack decisions with trade-offs, subsystem designs, DDL, contracts, repo layout. |
| G2 | No non-developer or non-technical audience. | The largest growth segment (no-code, AI-assisted, small business) is unserved by a developer-only product. | Section 3 personas; Section 7.1 Simple Mode; Section 7.4 built-in primitives. |
| G3 | No cost model or efficiency strategy. | Free tiers and usage pricing fail on unit economics without early engineering for cost. | Sections 9.3, 12.3, 14.4: language/runtime choices, tenancy tiers, hibernation, FinOps. |
| G4 | “Things people want” not captured. | Differentiation should come from observed pain, not intuition. | Section 3.3 wishlist (hypotheses to validate) and Appendix B scored backlog. |
| G5 | Multi-tenancy strategy undefined. | The single largest cost and security decision in a BaaS. | Section 8.3: three isolation tiers with promotion paths and decision criteria. |
| G6 | No build-vs-reuse stance. | Rewriting PostgREST, GoTrue, Realtime and Storage first would stall a seed team. | Section 4.4: compose proven open-source first, replace hot paths with Rust when measured. |
| G7 | No go-to-market, pricing principles, or success metrics for a company. | YC-style review looks at traction, not only architecture. | Sections 16–17: milestones, metrics, pricing principles, GTM. |
| G8 | AI-agent era not addressed beyond “AI suggestions”. | Agents and AI builders are becoming a main way backends are created. | Section 7.5: MCP server, agent sandboxes, scoped agent credentials, approval flows. |
| G9 | Mobile, offline and low-connectivity apps not covered. | Many consumer apps need offline-first sync. | Section 7.8. |
| G10 | Compliance only as a caution. | Selling beyond hobby tier requires evidence and tooling. | Section 7.9 and 13.5: privacy tooling now, certifications on a roadmap. |

### 2.3 Items deliberately left unchanged

- All v1.0 requirement IDs (FR-*, ER-*, NFR-*, PA-*) are preserved so existing traceability stays valid.
- Out-of-scope items (new database engine, global active-active writes, unrestricted compute, premature certification claims) remain out of scope.

---

## 3. Market needs, users and the wishlist

> **Evidence status**  
> The wishlist below is built from recurring, widely discussed pain points in the BaaS and low-code ecosystems, plus first-principles engineering analysis. It has **not** been validated by new primary research. Treat each item as a hypothesis and validate it through the Phase 0 interview programme (Section 16.2) before committing roadmap capacity.

### 3.1 Three audiences, three jobs to be done

| Audience | Who they are | Core job to be done | What they fear | What they will pay for |
|----------|--------------|---------------------|----------------|------------------------|
| **A. Developers** | Full-stack, mobile, backend and AI engineers; startup teams; platform teams. | Ship a reliable backend without running infrastructure; keep control of SQL, code and data. | Surprise bills, outages, lock-in, insecure defaults, slow local loops, opaque errors. | Reliability, speed, cost control, DX, branching, observability, support. |
| **B. Non-developer builders** | No-code/low-code makers, product managers, designers, analysts, agency staff, AI-assisted “vibe coders”. | Get real data, login, files and automations behind an app or site without learning backend engineering. | Breaking things, leaking customer data, being unable to debug, depending on a developer. | Templates, visual tools, safe defaults, integrations with no-code tools, clear pricing. |
| **C. People with no technical experience** | Small-business owners, creators, teachers, community organisers, solo founders. | Describe what they need in plain words and get a working, safe, backed-up system. | Jargon, hidden costs, losing data, being hacked, being stuck. | Simplicity, guided setup, human-readable explanations, undo, support, predictable monthly price. |

### 3.2 Personas

| Persona | Context | Success looks like | Design implications |
|---------|---------|--------------------|---------------------|
| **Dana, full-stack dev (A)** | Solo founder building a SaaS in evenings. | Protected CRUD + Stripe subscription + emails in one evening; bill never exceeds a set cap. | CLI-first, typed SDK, built-in payments/email, budgets. |
| **Priya, platform lead (A)** | Runs 40 services at a 60-person company; compliance questions weekly. | Safe migrations, audit trails, SSO, regional pinning, BYO-cloud. | Approvals, audit export, policies as code, private networking. |
| **Marco, agency designer (B)** | Builds client apps in a no-code front-end tool. | Connects the front end to a real database with login in under an hour; hands the client a safe admin panel. | Visual data editor, templates, auto admin panel, connectors, roles. |
| **Lena, ops manager (B)** | Moves spreadsheets into an internal tool. | Imports a spreadsheet, adds forms and approvals, shares read-only views. | CSV/Sheets import, forms, views, row history, masked views. |
| **Grace, bakery owner (C)** | Wants online orders and a customer list. | Says “I sell cakes, customers order and pay, I get an email” and it works; she can undo any mistake. | Describe-your-app, templates, plain language, Time Machine, managed backups. |
| **Agent (AI coding assistant)** | Acts for a user to build or modify a backend. | Proposes a migration plan, runs it in a branch, shows diff + risk, waits for human approval. | MCP server, scoped agent keys, sandbox branches, approval API. |

### 3.3 The wishlist (what people repeatedly want) – hypotheses to validate

Each item is mapped to a requirement family. “Who”: A = developers, B = non-developer builders, C = no technical experience.

| # | Wish | Who | Why people want it | Where specified |
|---|------|-----|--------------------|-----------------|
| W01 | A bill that can never surprise me (hard spend caps, per-feature budgets, alerts). | A B C | Fear of unbounded usage charges; hobby projects abandoned for cost uncertainty. | 7.2: ER-CP-010..014 |
| W02 | A free tier that does not pause or disappear; fast wake from idle. | A B C | Pausing and cold starts break demos, portfolios and small production apps. | 7.2, 10.12: FR-HB-001..004 |
| W03 | Undo: restore one table, one row, or “yesterday at 3pm” without a full-database restore. | A B C | Human error is the top cause of data loss. | 7.2: FR-TM-001..008 |
| W04 | Security that is correct without a PhD: RLS linting, policy builder, simulator, auto-tests. | A B | Misconfigured access rules are the most common serious BaaS vulnerability class. | 7.3: ER-SF-003, FR-PS-001..008 |
| W05 | Instant local start without Docker heaviness; local equals cloud. | A | Slow, resource-hungry local stacks reduce adoption and testing. | 7.3: FR-DX-020..024 |
| W06 | Email, SMS, push, payments, search, flags, analytics already integrated. | A B | Teams stitch many vendors; each adds keys, bills, glue code and failure modes. | 7.4 |
| W07 | Describe the app in words; get schema, rules, UI starter and sample data. | B C | Non-experts cannot design schemas or write policies. | 7.1: FR-SM-001..012 |
| W08 | A spreadsheet-like data editor, forms, views, and a generated admin panel. | B C | Non-developers think in tables and forms, not SQL. | 7.1: FR-SM-020..030 |
| W09 | Plain-language errors with a one-click fix suggestion. | A B C | Cryptic Postgres/HTTP errors stall beginners and slow experts. | ER-DX-003, FR-SM-040 |
| W10 | Real observability: request trace from client to row, with cost per request. | A | Debugging across gateway/auth/DB/function is slow. | ER-DX-002, FR-OB-010..014 |
| W11 | Safe previews/branches for every pull request and every AI agent change. | A B | Production-only testing is risky; agents need sandboxes. | FR-DB-009, 7.5 |
| W12 | Offline-first mobile/web sync with conflict handling. | A B | Consumer apps need to work on poor networks. | 7.8 |
| W13 | One-click import from spreadsheets, Firebase, Supabase, Airtable; one-click export. | A B C | Switching cost and fear of lock-in. | 7.6 |
| W14 | Compliance without a consultant: data-subject requests, PII discovery, audit exports, residency. | A B | Legal obligations arrive before revenue does. | 7.9 |
| W15 | Predictable performance: no noisy neighbour, clear limits, auto indexes suggestions. | A | Shared infrastructure variability and unexplained slowdowns. | 7.3, 12 |
| W16 | Multi-language and mobile SDKs, typed clients, OpenAPI. | A | Teams are not all TypeScript. | 7.3, 11.4 |
| W17 | Roles for non-engineers: viewer, editor, support (masked data), approver. | B C | Teams need safe delegation. | 7.7 |
| W18 | Human support and guided recovery when things break. | B C | Non-technical users cannot self-diagnose outages. | 7.1: FR-SM-050..053 |

### 3.4 Differentiation pillars

| Pillar | Promise | Proof metric (target to validate) |
|--------|---------|-----------------------------------|
| 1. Cost certainty | Hard caps and pre-deploy estimates. | 0 uncapped-overage incidents; estimate within ±25% of actual for 80% of projects. |
| 2. Never pause | Free/low tiers hibernate and wake fast. | p95 wake ≤ 2 s on hibernated project (hypothesis). |
| 3. Undo everything | Row/table/time-travel recovery. | Self-serve recovery of a deleted row in ≤ 60 s. |
| 4. Security that explains itself | Policy builder, simulator, linter, exposure alerts. | ≥ 95% of seeded misconfigurations detected pre-deploy. |
| 5. Instant local | One binary, sub-5-second start. | Cold local start ≤ 5 s on a reference laptop (to benchmark). |
| 6. Batteries included | Email, payments, search, flags, analytics, workflows. | Median project uses ≥ 3 built-in primitives instead of external vendors. |
| 7. Simple Mode | Describe it, preview it, approve it. | Non-technical user ships a working app in ≤ 20 minutes. |
| 8. Agent-safe | MCP, branches, approvals, scoped keys. | 0 unapproved production writes by agents (policy-tested). |
| 9. Observable | Trace per request with cost. | Failed request root cause found in ≤ 2 minutes in user tests. |
| 10. Portable | Open-core, exports, importers, BYO-cloud. | Full export/import round-trip passes in CI. |
| 11. Efficient | Rust data plane, shared-nothing hot path. | Cost per 1M REST requests and memory per idle project beat baseline stack by a measured margin. |

---

## 4. Product strategy, positioning and licensing

### 4.1 Competitive landscape (qualitative; verify before publishing)

| Alternative | Strength to respect | Gap we target |
|-------------|---------------------|---------------|
| **Supabase (reference)** | Postgres-centred, open-source components, strong community, broad feature set. | Cost predictability, safety guardrails, Simple Mode, built-in primitives, local speed, hibernation without pausing. |
| **Firebase** | Mature mobile SDKs, offline sync, Google ecosystem, ease of start. | Proprietary data model and lock-in; relational/SQL needs. |
| **Appwrite / PocketBase / Nhost** | Open source, self-host friendly; PocketBase is extremely light. | Postgres depth, managed ops quality, enterprise tiers, breadth. |
| **Convex / Xata / Neon** | Reactive data layer; serverless Postgres with branching and scale-to-zero. | Complete backend (auth, storage, functions) around Postgres with cost caps and simple UX. |
| **AWS Amplify / Azure / GCP stacks** | Scale, compliance, enterprise reach. | Complexity and many-service assembly; steep learning curve. |
| **Auth0 / Clerk, Resend, Stripe, Algolia, LaunchDarkly, PostHog** | Best-in-class single-purpose products. | Integration glue and multiple bills; we integrate first and replace only where bundled value is clear. |

### 4.2 Positioning statement

> For people who need a backend but not an infrastructure project, KESTREL is the Postgres-based backend platform that is safe by default, cheap to run, impossible to overspend on, and simple enough for a non-engineer – without ever trapping their data.

### 4.3 Non-goals (explicit)

- Not a general-purpose cloud (no arbitrary VMs, no arbitrary long-running servers in the first two years).
- Not a no-code front-end builder; we integrate with them. Studio includes only starter UIs and an admin panel.
- Not a new database engine, cryptography scheme, or proprietary query language.
- No global active-active writes on a single database; multi-region reads and regional pinning only.
- No certification claim until independently audited.

### 4.4 Build, reuse or buy: the pragmatic stance

A seed-stage team cannot rewrite a mature open-source backend and ship in 12 weeks. The strategy is compose first, replace by evidence (a strangler pattern):

| Subsystem | Phase 1 (MVP, weeks 0–12) | Phase 2–3 target | Replacement trigger |
|-----------|---------------------------|------------------|---------------------|
| **Postgres** | Managed Postgres (cloud-provider or operator-managed), vanilla. | Operator-managed with storage/compute separation option. | Cost of idle projects or branching speed limits growth. |
| **REST API layer** | Reuse an MIT-licensed PostgREST-style layer if licence verified; else thin Rust service. | Rust query planner and cache (Section 10.4). | p95 overhead, memory per project, or missing features. |
| **Auth** | Reuse a permissively licensed auth server (verify licence) behind our gateway. | Rust or Go auth with our policy model. | Security model, performance, features (hooks, SSO). |
| **Realtime** | Reuse an open-source realtime server if licence and quality verified. | Rust CDC fan-out (Section 10.6). | Connection density and memory per socket. |
| **Storage** | S3-compatible object store + metadata in Postgres (own thin API). | Same, add transforms and CDN control. | Feature gap, not performance. |
| **Functions** | V8-isolate or Deno-based runtime (open-source) behind our control plane. | Tiered runtimes: isolates + microVMs + WASM. | Isolation requirements, cold-start, language coverage. |
| **Gateway** | Envoy/Pingora/Caddy-class proxy, configured by control plane. | Custom Rust gateway on Pingora/Hyper. | Per-tenant quotas, caps and tracing needs. |
| **Dashboard / CLI / SDK** | Build ourselves (our differentiator). | Same. | n/a |

> **Licence gate**  
> Every reused component requires a licence review (Apache-2.0, MIT, BSD fine; AGPL/SSPL/BUSL need legal sign-off), a security review, an upgrade owner, and an exit plan. Reuse of upstream code must respect attribution and trademark terms. We build compatible behaviour, never copy proprietary assets.

### 4.5 Open-core model

| Layer | Licence stance (to decide with counsel) | Rationale |
|-------|-----------------------------------------|-----------|
| **Core data plane, CLI, SDKs, local stack** | Permissive (Apache-2.0 or MIT) or AGPL for network-service parts. | Builds trust, adoption and contributor flow; AGPL deters cloud resellers. |
| **Studio, Simple Mode AI engine, governance, SSO, advanced FinOps, managed operations** | Commercial / source-available. | Monetisable value that makes the managed service sustainable. |
| **Templates and recipes** | Open registry; revenue share for paid templates. | Ecosystem and network effects. |

---

## 5. Scope, assumptions and constraints

### 5.1 In scope

- Organisation, team, project, environment and role management; invitations; access reviews.
- PostgreSQL provisioning and management: SQL access, extensions where supported, RLS, migrations, pooling, backups, PITR, restore, monitoring.
- Authentication, sessions, OAuth/OIDC, passwordless, MFA, passkeys, identity linking, hooks, enterprise SSO.
- Generated REST API and RPC; GraphQL and OpenAPI generation.
- Realtime database changes, broadcast, presence, WebSocket and SSE management.
- Object storage, buckets, policies, signed URLs, resumable uploads, image transforms, lifecycle, CDN integration.
- Serverless functions, secrets, logs, deployment, local development, tiered runtimes.
- Background jobs, cron, queues, durable workflows, webhooks (inbound and outbound), event delivery.
- **New:** Simple Mode, templates, spreadsheet-style editor, admin panel generator, plain-language assistance.
- **New:** Built-in email/SMS/push, payments and entitlements, hybrid search, feature flags, product analytics, KV cache, rate-limit primitive.
- **New:** Spend caps, Time Machine (undo and point-in-time recovery at table/row level), hibernation, policy builder and simulator.
- **New:** AI/agent tooling (MCP server, sandboxes), offline sync, importers/exporters, privacy and compliance tooling.
- Dashboard (Studio), CLI, SDKs, local environment, generated types, Git workflow, preview environments, observability, billing, quotas, project lifecycle.
- Managed cloud and a documented self-hosted/BYO-cloud strategy.

### 5.2 Out of scope for the initial release (unchanged, with additions)

- A new relational database engine or cryptographic standard.
- Every optional Supabase ecosystem integration before the parity audit completes.
- Global active-active writes for a single Postgres database.
- Unlimited compute, storage, egress, realtime connections or function execution.
- AI changes to production systems without explicit human approval.
- Certification claims (SOC 2, ISO 27001, HIPAA, PCI) before audits are completed.
- Unrestricted execution of arbitrary user code on shared privileged infrastructure.
- **New:** Native desktop/mobile front-end builders; general-purpose long-running containers; first-party model training on customer data.

### 5.3 Release boundary

The MVP is a useful, secure, single-region slice (Phase 1). Full parity is programme-level and spans multiple releases. Any feature that cannot meet production security or reliability requirements remains preview or excluded.

### 5.4 Assumptions and constraints

| ID | Assumption / constraint | Required action |
|----|-------------------------|-----------------|
| A-01 | Supabase is the reference baseline and changes over time. | Freeze a dated baseline; retain URLs, observed behaviour, plan limits and test evidence. |
| A-02 | Postgres is the primary relational database. | Define supported versions, extensions, upgrade windows, compatibility matrix. |
| A-03 | Managed cloud and self-hosted have different operational capabilities. | Publish a feature matrix per deployment mode. |
| A-04 | Third-party identity, email, SMS, storage, CDN, payments and cloud services are required. | Provider adapters, failure modes, secrets handling, vendor-exit procedures. |
| A-05 | Customer code and client input are untrusted. | Sandbox, validate, isolate tenants, enforce quotas. |
| A-06 | Usage-based infrastructure has variable cost. | Metering, attribution, quotas, caps and reconciliation from day one. |
| A-07 | No production security or availability claim exists until validated. | Threat model, penetration test, load test, recovery drills before claims. |
| A-08 (new) | Seed-stage team of 4–8 engineers in the first 12 months. | Limit languages, reuse OSS, keep the control plane simple, automate operations. |
| A-09 (new) | Initial managed hosting is on one major cloud provider with Kubernetes, plus an object store with low egress cost. | Keep cloud-specific code behind adapters; document exit path. |
| A-10 (new) | Most free-tier projects are idle most of the time. | Hibernation and multi-tenant packing are required for viable free-tier economics (Sections 8.3, 10.12). |
| A-11 (new) | AI model providers are external dependencies. | Provider-agnostic AI gateway, redaction, optionality, data-processing terms. |

---

## 6. Functional requirements: core parity baseline

All v1.0 requirement IDs are preserved. Δ column: blank = unchanged; REV = revised in v2.0; NEW = added in v2.0. Priority definitions are in Document control.

### 6.1 Platform, organisations and projects

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-PL-001 | The platform MUST support account creation, login, logout, recovery and account lifecycle. | P0 | Automated identity and lifecycle tests pass. | |
| FR-PL-002 | The platform MUST support organisations, memberships, teams and project ownership. | P0 | Members see only permitted resources. | |
| FR-PL-003 | The platform MUST support project creation, configuration, suspension, restoration, export and deletion. | P0 | Lifecycle transitions audited and idempotent. | |
| FR-PL-004 | The platform MUST provide project identifiers, API endpoints, keys, region, plan and service status. | P0 | Dashboard and CLI show consistent state. | |
| FR-PL-005 | The platform MUST support environment separation for local, preview, staging and production. | P1 | Config and secrets isolated per environment. | |
| FR-PL-006 | The platform MUST implement RBAC for organisation and project administration. | P0 | Permission matrix enforced by API tests. | |
| FR-PL-007 | The platform MUST audit sensitive administrative actions. | P0 | Entries include actor, action, target, time, outcome. | |
| FR-PL-008 | The platform SHOULD support invitations, team management and configurable access reviews. | P1 | Invitations expire; role changes auditable. | |
| FR-PL-009 | Project creation MUST complete (database reachable, API live, keys issued) within a published provisioning target (initial: p95 ≤ 60 s for shared tier). | P1 | Provisioning benchmark report. | NEW |
| FR-PL-010 | The platform MUST support project transfer between organisations with audited two-party confirmation. | P2 | Transfer tests preserve data, keys rotated. | NEW |
| FR-PL-011 | The platform SHOULD support organisation-level policy templates (e.g., required MFA, allowed regions, required approvals). | P2 | Policy applied to new projects automatically. | NEW |

### 6.2 Database and SQL

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-DB-001 | Each project MUST receive a managed Postgres database or documented equivalent isolation allocation. | P0 | Cross-tenant isolation tests pass. | |
| FR-DB-002 | The platform MUST support SQL, transactions, tables, views, indexes, constraints and supported functions. | P0 | SQL integration suite passes. | |
| FR-DB-003 | The platform MUST support database roles, grants and Row-Level Security. | P0 | Allow/deny RLS tests pass. | |
| FR-DB-004 | The platform MUST provide secure connection details and managed connection pooling. | P0 | Connection limits and transaction-context isolation tested. | |
| FR-DB-005 | The platform MUST support version-controlled migrations with deterministic order and checksums. | P0 | Repeat application safe; drift detected. | |
| FR-DB-006 | The platform MUST expose query diagnostics, slow-query data, connection state and resource metrics. | P1 | Query findable by trace/request ID. | |
| FR-DB-007 | The platform MUST define supported extensions, version upgrades and compatibility rules. | P1 | Compatibility matrix tested in CI. | |
| FR-DB-008 | The platform MUST support backup, restore and documented recovery options. | P0 | Restore tests meet declared RTO/RPO. | |
| FR-DB-009 | The platform SHOULD support branch/preview database workflows with isolated state. | P1 | Preview cannot mutate production by default. | |
| FR-DB-010 | The platform MUST warn about destructive migrations, long locks and incompatible rollout order. | P1 | Risk report on known risky fixtures. | |
| FR-DB-011 | The platform SHOULD recommend missing indexes, unused indexes and RLS-column indexing based on observed workload. | P1 | Advisor flags seeded cases; recommendations verified by EXPLAIN. | NEW |
| FR-DB-012 | The platform MUST support read replicas on paid tiers with replica-lag exposure and routing rules. | P2 | Replica routing and lag tests. | NEW |
| FR-DB-013 | The platform SHOULD support in-place major-version upgrade with pre-checks, dry-run on a branch and rollback plan. | P2 | Upgrade rehearsal on branch passes. | NEW |
| FR-DB-014 | The platform MUST support vector data types and approximate-nearest-neighbour indexes through supported extensions. | P1 | Vector recall/latency test. | NEW |

### 6.3 Authentication and identity

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-AU-001 | The platform MUST support email/password authentication and secure account recovery. | P0 | Functional and abuse-control tests. | |
| FR-AU-002 | The platform MUST support session lifecycle, access tokens, refresh, expiry and revocation. | P0 | Expired, revoked, invalid tokens rejected. | |
| FR-AU-003 | The platform MUST provide OAuth/OIDC provider integration per the parity matrix. | P1 | Provider conformance tests. | |
| FR-AU-004 | The platform MUST support MFA and secure recovery for MFA-enabled accounts. | P1 | MFA bypass/recovery tested. | |
| FR-AU-005 | The platform MUST support identity metadata and app-level user records without conflating platform and app identities. | P0 | Cross-domain authorisation tests. | |
| FR-AU-006 | The platform MUST support rate limits and abuse detection on authentication endpoints. | P0 | Load and brute-force simulations. | |
| FR-AU-007 | The platform MUST support key rotation and safe token validation across instances. | P0 | Rotation tests cover old/new key IDs. | |
| FR-AU-008 | The platform SHOULD support enterprise SSO and organisation policy controls. | P2 | Validated provider integration tests. | |
| FR-AU-009 | The platform MUST support passwordless (magic link, one-time code) and passkeys (WebAuthn). | P1 | Passkey registration/login conformance tests. | NEW |
| FR-AU-010 | Password hashing MUST use a memory-hard algorithm (Argon2id) with tunable parameters and transparent rehash on login; breached-password checking SHOULD be offered. | P0 | Hash parameter tests; breached-list test. | NEW |
| FR-AU-011 | Refresh tokens MUST rotate on use with reuse detection that revokes the token family. | P0 | Replay test revokes family. | NEW |
| FR-AU-012 | Tokens MUST be signed with asymmetric keys (ES256 or EdDSA) and published via a JWKS endpoint; symmetric-secret mode MAY exist for compatibility. | P0 | JWKS rotation test; alg-confusion test. | NEW |
| FR-AU-013 | The platform MUST support auth hooks (custom claims, pre-signup validation, post-login actions) executed in sandboxed functions with strict timeouts. | P1 | Hook failure behaviour defined and tested. | NEW |
| FR-AU-014 | The platform SHOULD support anonymous users upgradable to full accounts, and account linking with explicit verification. | P1 | Linking tests prevent account takeover. | NEW |
| FR-AU-015 | The platform SHOULD support SAML and SCIM provisioning for enterprise tiers. | P3 | Conformance tests with two IdPs. | NEW |

### 6.4 API generation and access

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-API-001 | The platform MUST provide a stable, documented gateway for each project. | P0 | API contract tests. | |
| FR-API-002 | The platform MUST generate database APIs from supported schema objects and permissions. | P0 | Schema-to-API tests (tables, views, relations). | |
| FR-API-003 | The platform MUST support filtering, sorting, pagination, standard errors and request correlation. | P0 | SDK and API contract tests. | |
| FR-API-004 | The platform MUST enforce authentication, authorisation, quotas and validation at service boundaries. | P0 | Direct-bypass tests fail safely. | |
| FR-API-005 | The platform SHOULD support RPC/custom function exposure and optional GraphQL if confirmed by parity audit. | P1 | Function permissions and API schema tested. | |
| FR-API-006 | The platform MUST version public APIs and document deprecation policy. | P1 | Compatibility tests for supported versions. | |
| FR-API-007 | The platform MUST support API keys with distinct public and privileged scopes. | P0 | No privileged secret in browser bundles. | |
| FR-API-008 | The platform MUST publish an auto-generated OpenAPI document per project that matches runtime behaviour. | P1 | Contract test generated from the document. | NEW |
| FR-API-009 | The platform SHOULD support embedded resources/relationship expansion with bounded depth and cost limits. | P1 | Depth/cost limit tests. | NEW |
| FR-API-010 | The platform SHOULD support response caching with correct invalidation for anonymous and public data, and ETag/conditional requests. | P2 | Cache correctness tests under RLS. | NEW |
| FR-API-011 | Keys MUST be revocable and rotatable with a grace period; per-key scopes, expiry, allowed origins and allowed IP ranges SHOULD be supported. | P1 | Key-lifecycle tests. | NEW |
| FR-API-012 | The platform SHOULD offer batch/bulk endpoints and upsert with conflict handling and idempotency keys. | P1 | Bulk throughput and idempotency tests. | NEW |

### 6.5 Realtime

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-RT-001 | The platform MUST support authorised WebSocket connections and subscription lifecycle. | P1 | Connect/reconnect/authorise tests. | |
| FR-RT-002 | The platform MUST support database-change subscriptions as defined in the parity register. | P1 | Committed changes reach authorised subscribers. | |
| FR-RT-003 | The platform MUST support broadcast and presence if confirmed in the parity baseline. | P1 | Message and presence tests. | |
| FR-RT-004 | The platform MUST enforce tenant isolation, channel permissions, rate limits and connection limits. | P0 | Cross-project subscription rejected. | |
| FR-RT-005 | The platform MUST define delivery guarantees, ordering scope, duplicates, reconnect and backpressure. | P1 | Semantics match fault-injection tests. | |
| FR-RT-006 | The platform SHOULD expose delivery lag, active connections, dropped messages and reconnect metrics. | P1 | Per-project metrics visible. | |
| FR-RT-007 | The platform SHOULD offer resumable subscriptions with a bounded replay window keyed by change position. | P1 | Disconnect/resume test shows no gaps inside window. | NEW |
| FR-RT-008 | The platform SHOULD support Server-Sent Events as a fallback transport where WebSockets are blocked. | P2 | SSE conformance tests. | NEW |
| FR-RT-009 | Row-level authorisation of change events MUST be evaluated against the subscriber’s identity without leaking filtered columns or existence of rows. | P0 | Leakage test corpus passes. | NEW |

### 6.6 Object storage

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-ST-001 | The platform MUST support buckets and object upload, download, listing and deletion. | P1 | Storage API tests. | |
| FR-ST-002 | Storage MUST be private by default with policy-controlled public access. | P0 | Anonymous denied unless configured. | |
| FR-ST-003 | The platform MUST support scoped, expiring signed URLs or equivalent delegated access. | P1 | Expired/out-of-scope URLs rejected. | |
| FR-ST-004 | The platform MUST support large/resumable and multipart uploads where the provider supports them. | P1 | Interrupted upload resumes. | |
| FR-ST-005 | The platform SHOULD support lifecycle, metadata, cache/CDN controls and transformations. | P2 | Lifecycle and cache tests. | |
| FR-ST-006 | The platform MUST account for storage use and egress and provide quota warnings. | P1 | Usage reconciles to provider metrics. | |
| FR-ST-007 | Uploads MUST be scanned for malware on request/plan, and content-type sniffing MUST be enforced with an allow-list per bucket. | P1 | EICAR and MIME-spoof tests. | NEW |
| FR-ST-008 | Image transformation (resize, format, quality) MUST be on-demand, cached, bounded in CPU/memory and metered. | P2 | Transformation abuse test. | NEW |
| FR-ST-009 | The platform SHOULD support object versioning and soft delete integrated with Time Machine. | P1 | Restore deleted object test. | NEW |
| FR-ST-010 | The platform SHOULD support S3-compatible access with scoped credentials for tools and migration. | P2 | Standard S3 client compatibility test. | NEW |

### 6.7 Functions and compute

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-FN-001 | The platform MUST support deployment and invocation of server-side functions via documented APIs. | P1 | Deploy, invoke, update, delete tests. | |
| FR-FN-002 | Functions MUST run with explicit CPU, memory, time, concurrency and network controls. | P0 | Limit-exceeding work terminated safely. | |
| FR-FN-003 | Functions MUST receive secrets through scoped runtime injection, never frontend bundles. | P0 | Artefact and runtime leak tests. | |
| FR-FN-004 | The platform MUST provide function logs, version history, invocation status and deployment state. | P1 | Invocation traceable to version. | |
| FR-FN-005 | The platform SHOULD support local function development and test invocation. | P1 | Local/remote contract tests match. | |
| FR-FN-006 | The platform MUST prevent a function accessing another project’s secrets or runtime. | P0 | Sandbox and cross-tenant tests. | |
| FR-FN-007 | The platform MUST support TypeScript/JavaScript natively and WebAssembly components; container-based runtimes for other languages MAY be offered on paid tiers. | P1 | Language matrix tests. | NEW |
| FR-FN-008 | Cold start p95 for isolate-tier functions SHOULD be ≤ 100 ms and for microVM-tier ≤ 1 s (targets to benchmark). | P2 | Cold-start benchmark. | NEW |
| FR-FN-009 | Functions SHOULD support HTTP, database-trigger, queue, cron and webhook invocation sources with a uniform event envelope. | P1 | Source-by-source tests. | NEW |
| FR-FN-010 | Functions SHOULD support streaming responses and long-running tasks via the durable workflow engine. | P2 | Streaming and long-task tests. | NEW |

### 6.8 Jobs, schedules, events and webhooks

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-JB-001 | The platform MUST support durable asynchronous jobs with status, attempts and timestamps. | P1 | Jobs survive worker restart. | |
| FR-JB-002 | The platform MUST support retry policies, timeouts, cancellation and dead-letter handling. | P1 | Failure injection shows configured behaviour. | |
| FR-JB-003 | The platform MUST support scheduled tasks with timezone and missed-run semantics defined. | P1 | DST/timezone boundary tests. | |
| FR-JB-004 | The platform MUST support idempotency keys for duplicate-safe processing. | P1 | Duplicate delivery does not duplicate side effects. | |
| FR-JB-005 | The platform SHOULD support webhook signing, retries, delivery history and replay. | P2 | Signature and replay tests. | |
| FR-JB-006 | The platform SHOULD use an outbox or equivalent for database-triggered workflows. | P1 | Commit/publish failure does not lose events. | |
| FR-JB-007 | The platform SHOULD support inbound webhooks with signature verification templates for popular providers. | P2 | Verification tests per template. | NEW |
| FR-JB-008 | The platform SHOULD support priority queues, rate-limited queues and concurrency keys. | P2 | Fairness and limit tests. | NEW |

### 6.9 Developer tooling, SDKs and CLI

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-DX-001 | The platform MUST provide a CLI for login, init, local dev, migrations, type generation and deployment. | P0 | Clean machine follows docs end-to-end. | |
| FR-DX-002 | The platform MUST provide a supported TypeScript SDK with typed responses and structured errors. | P0 | SDK contract tests. | |
| FR-DX-003 | The platform MUST provide local development with documented health and configuration. | P0 | One-command start succeeds. | |
| FR-DX-004 | The platform MUST provide schema drift detection and migration diffs. | P1 | Known drift fixtures detected. | |
| FR-DX-005 | The platform SHOULD provide generated types and additional language SDKs on the roadmap. | P1 | Generated types compile in samples. | |
| FR-DX-006 | The platform SHOULD provide Git integration, preview environments and gated production deploy. | P1 | PR workflow demonstrated. | |
| FR-DX-007 | The platform MUST document supported browsers, OSs, runtimes and CLI versions. | P1 | Compatibility matrix per release. | |
| FR-DX-008 | Official SDKs SHOULD cover TypeScript, Python, Swift, Kotlin, Dart/Flutter, Go and C#; Rust and Java MAY follow. | P2 | Per-SDK contract suite. | NEW |
| FR-DX-009 | The CLI MUST be a single static binary with no runtime dependencies, with shell completion and a machine-readable (JSON) output mode. | P0 | Cold-install test on 3 OSes. | NEW |
| FR-DX-010 | The platform MUST provide a Terraform/OpenTofu provider and a declarative project configuration format (policies-as-code). | P1 | Plan/apply idempotency test. | NEW |

### 6.10 Observability, billing and lifecycle

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-OP-001 | The platform MUST provide service logs, metrics, request IDs and health status. | P0 | Failures diagnosable from telemetry. | |
| FR-OP-002 | The platform SHOULD provide distributed traces across gateway, auth, DB API, functions and jobs. | P1 | Trace propagation integration tests. | |
| FR-OP-003 | The platform MUST expose usage, quotas, limits and alerts. | P1 | Dashboard matches metering within tolerance. | |
| FR-OP-004 | The platform MUST define pricing units, overage behaviour, quota exhaustion and billing periods. | P0 | Published pricing matches billing tests. | |
| FR-OP-005 | The platform SHOULD offer pre-deployment cost estimates and anomaly alerts. | P2 | Estimates show assumptions and uncertainty. | |
| FR-OP-006 | The platform MUST support export, suspension, retention and deletion workflows with clear status. | P1 | Lifecycle tests with audit evidence. | |
| FR-OP-007 | The platform MUST offer documented support/incident status communication for managed outages. | P1 | Status workflow exercised in readiness review. | |
| FR-OB-010 | Logs MUST be queryable with SQL-like or structured filters, retain by plan, and support export to external SIEM/observability tools via OpenTelemetry. | P1 | Query and export tests. | NEW |
| FR-OB-011 | Every API response MUST carry a request ID header; failed requests MUST show a clickable trace in Studio. | P1 | End-to-end trace test. | NEW |
| FR-OB-012 | The platform SHOULD attribute cost (CPU-seconds, egress, storage) per request class, endpoint and function. | P2 | Attribution reconciles within tolerance. | NEW |
| FR-OB-013 | The platform SHOULD provide SLO dashboards and alert templates for customer applications. | P2 | Template alerts fire in fault tests. | NEW |
| FR-OB-014 | The platform SHOULD provide a per-project query-performance advisor and security advisor with severity and one-click fix proposals. | P1 | Advisor finds seeded problems. | NEW |

---

## 7. Differentiating functional requirements

These requirements go beyond parity. They are prioritised by user pain (Section 3.3), cost to build, and defensibility. Each should be validated with user research before being committed to a release.

### 7.1 Simple Mode and Studio (non-developers and beginners)

Simple Mode is a guided layer over the same Postgres backend. It never hides or forks the underlying system: every Simple Mode action produces ordinary migrations, policies and configuration that an engineer can inspect, edit and version.

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-SM-001 | Studio MUST offer a “Describe your app” flow: plain-language description produces a proposed schema, access rules, sample data and starter screens as a reviewable plan. | P1 | Plan is generated, shown as plain-language summary and diff; nothing applies without approval. | NEW |
| FR-SM-002 | Every generated plan MUST include: what will be created, who can see/change what (in plain words), estimated cost, and what can be undone. | P1 | Usability test: 90% of participants correctly explain who can see their data. | NEW |
| FR-SM-003 | Studio MUST provide a template gallery (waitlist, blog/CMS, store, booking, CRM, community, internal tool, survey, directory) with working data, rules and sample screens. | P1 | Each template deploys and passes its test suite. | NEW |
| FR-SM-004 | Templates MUST be versioned, signed, security-reviewed and installable via CLI and Studio; third-party templates MUST be sandbox-reviewed before listing. | P2 | Template CI and review pipeline evidence. | NEW |
| FR-SM-005 | Simple Mode MUST present a visual schema editor (tables as cards, relationships as links, field types in plain words such as “Text”, “Number”, “Date”, “Picture”, “Person”). | P1 | Round-trip: visual edit ↔ SQL migration preserved. | NEW |
| FR-SM-006 | Simple Mode MUST include a visual rules builder (“Only the person who created a row can edit it”, “Anyone can read published items”) that compiles to RLS and storage policies. | P1 | Compiled policy tests equal rule intent for a rules corpus. | NEW |
| FR-SM-007 | Simple Mode MUST show a Safety Score (0–100) with plain-language findings (“Your customer list can be read by anyone”) and one-click fixes. | P1 | Seeded misconfigurations are flagged and fixable. | NEW |
| FR-SM-008 | Simple Mode MUST hide SQL by default and expose a “Show technical details” toggle at every step. | P1 | Toggle shows exact SQL/config for each action. | NEW |
| FR-SM-009 | Studio MUST support mobile-responsive layouts and basic management tasks (view data, approve changes, restore, check usage) on phones. | P2 | Mobile usability test. | NEW |
| FR-SM-010 | Studio MUST be localisable (initial: English, Spanish, French, German, Portuguese, Hindi, Arabic, Japanese, Simplified Chinese) with right-to-left layout support. | P2 | Locale and RTL snapshot tests. | NEW |
| FR-SM-011 | All errors shown in Studio MUST use plain language, say what happened, why (when evidence exists), and the next step, with a “technical details” expander. | P1 | Error catalogue coverage ≥ 95% of observed errors. | NEW |
| FR-SM-012 | Simple Mode MUST be able to graduate a project to Developer Mode without data or schema change. | P1 | Switch test. | NEW |
| FR-SM-020 | Studio MUST provide a spreadsheet-style data editor with sorting, filtering, grouping, formulas for derived fields, bulk edit, undo/redo and CSV/spreadsheet paste. | P1 | Editor test suite; 100k-row performance budget. | NEW |
| FR-SM-021 | Studio MUST provide saved views (grid, board, calendar, gallery) with shareable read-only links and row-level restrictions. | P2 | View permission tests. | NEW |
| FR-SM-022 | Studio MUST provide a form builder that creates public or authenticated forms writing to tables, with spam protection and file upload. | P1 | Form submit/abuse tests. | NEW |
| FR-SM-023 | Studio MUST generate an admin panel for any schema (list, search, edit, relations, roles) that respects RLS and can be branded and shared with staff. | P1 | Generated admin passes access tests. | NEW |
| FR-SM-024 | The platform SHOULD generate starter front-end code or embeddable widgets (auth, data table, form, file upload) for popular frameworks and no-code tools. | P2 | Samples compile and run. | NEW |
| FR-SM-025 | Studio MUST support importing spreadsheets, CSV and JSON with automatic type inference, preview, validation and rollback. | P1 | Import fixtures incl. malformed data. | NEW |
| FR-SM-026 | Studio SHOULD provide an automations builder (when X happens, do Y: send email, call webhook, update row, notify chat) compiled to durable workflows. | P2 | Automation test suite and idempotency. | NEW |
| FR-SM-027 | Studio SHOULD provide connectors for common no-code and automation platforms via REST, webhooks and an official connector for each platform where permitted. | P2 | Connector conformance tests. | NEW |
| FR-SM-030 | Studio MUST provide interactive onboarding with a sandbox project that cannot incur cost or affect production. | P1 | Onboarding completion funnel ≥ target. | NEW |
| FR-SM-040 | For common failure patterns the platform MUST offer a one-click, previewed fix (add missing index, enable RLS, add missing policy, raise a limit, rotate a leaked key). | P1 | Fix catalogue tests; each fix is reversible. | NEW |
| FR-SM-050 | The platform MUST provide in-product help, searchable docs, and human support access appropriate to plan; critical incidents MUST be reachable by a human. | P1 | Support SLA report. | NEW |
| FR-SM-051 | The platform SHOULD offer a “concierge restore”: a guided or human-assisted recovery for non-technical customers. | P2 | Restore case drills. | NEW |
| FR-SM-052 | The platform MUST present billing, limits and risks in plain language with examples (“About 2,000 customers can log in per month on your plan”). | P1 | Comprehension test. | NEW |
| FR-SM-053 | Studio SHOULD provide a weekly plain-language health digest (uptime, backups, security score, cost, suggested actions). | P2 | Digest generation test. | NEW |

### 7.2 Cost certainty, safety, hibernation and Time Machine

#### Safety and deployment quality (carried from v1.0, extended)

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| ER-SF-001 | The platform MUST provide a migration risk report before production deployment (destructive ops, lock risks, incompatible sequencing). | P1 | Known-risk corpus yields expected warnings. | |
| ER-SF-002 | The platform SHOULD offer expand-and-contract migration plans and staged backfill guidance. | P1 | Plan includes compatibility checks and reversible path where possible. | |
| ER-SF-003 | The platform MUST provide a permission simulator for identity/record/operation combinations using actual policies or a faithful test environment. | P1 | Simulator result equals execution tests. | |
| ER-SF-004 | The platform MUST alert when a table, bucket, function or endpoint is exposed more broadly than configured policy intends. | P1 | Misconfiguration fixtures trigger alerts. | |
| ER-SF-005 | The platform MUST require explicit approval for destructive production operations and high-risk AI-proposed changes. | P0 | Audit shows approver, diff, result. | |
| ER-SF-006 | The platform SHOULD run backup restoration drills into isolated environments and report evidence. | P1 | Drill report with duration, integrity, result. | |
| ER-SF-007 | Migrations that take locks above a threshold or rewrite large tables MUST be automatically rewritten to a safe pattern (e.g., concurrent index build, batched backfill) or blocked with explanation. | P1 | Rewrite corpus tests on large fixtures. | NEW |
| ER-SF-008 | Production SQL console MUST support a read-only default, statement timeout, row-count guard on UPDATE/DELETE, and automatic pre-change snapshot of affected rows. | P0 | Guard bypass tests; snapshot restore test. | NEW |

#### Cost certainty

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| ER-CP-001 | The platform SHOULD show estimated monthly cost by service and usage driver, with assumptions and confidence ranges. | P2 | Estimate compared with metered usage in pilot. | |
| ER-CP-002 | The platform SHOULD provide budget thresholds, alerts and configurable action policies for resource exhaustion. | P1 | Threshold events emitted; actions audited. | |
| ER-CP-010 | Every project MUST have a spend cap enabled by default. When the cap is reached the platform MUST apply the configured behaviour (throttle, read-only, or pause non-essential features) rather than silently billing beyond it. | P0 | Cap-hit tests across all metered services. | NEW |
| ER-CP-011 | Caps MUST be configurable per organisation, project and metered feature (egress, compute, storage, realtime messages, function invocations, email/SMS). | P1 | Per-meter cap tests. | NEW |
| ER-CP-012 | Alerts MUST fire at configurable thresholds (default 50/80/100%) by email, chat and webhook, with a forecast to month-end. | P1 | Alert delivery tests. | NEW |
| ER-CP-013 | The platform MUST detect cost anomalies (e.g., 5x baseline egress) and offer one-click mitigation (rate-limit, block origin, pause key). | P1 | Anomaly simulation tests. | NEW |
| ER-CP-014 | Metering MUST be near real-time (≤ 60 s lag target) so caps are enforced before, not after, bills accrue, with reconciliation against provider invoices. | P0 | Lag and reconciliation tests. | NEW |
| ER-CP-015 | The CLI and CI MUST support a cost-diff on every change (“this migration and these functions change estimated cost by +$X/month”). | P2 | Cost-diff fixtures. | NEW |

#### Hibernation (the “free tier that never pauses”)

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-HB-001 | Idle projects on shared tiers MUST hibernate compute while preserving state, endpoint, keys and configuration, and wake automatically on the next request. | P1 | Idle/wake state tests. | NEW |
| FR-HB-002 | Wake time p95 SHOULD be ≤ 2 s for the first request on shared tier (to benchmark), with a visible wake indicator in SDK errors/headers. | P1 | Wake-latency benchmark. | NEW |
| FR-HB-003 | Hibernated projects MUST NOT be deleted for inactivity; data retention behaviour and notice period MUST be published; deletion requires explicit owner action or documented abandonment policy. | P0 | Policy and lifecycle tests. | NEW |
| FR-HB-004 | Customers MAY pin a project to “always warm” on paid tiers. | P1 | Warm-pool tests. | NEW |

#### Time Machine (undo and point-in-time recovery)

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-TM-001 | The platform MUST support point-in-time recovery of a full database to any moment within the plan’s retention window. | P0 | PITR drill meets RPO. | NEW |
| FR-TM-002 | The platform MUST support restoring a single table or set of rows to a prior point in time without restoring the whole database, via restore-to-branch plus selective merge. | P1 | Table/row restore tests; no collateral changes. | NEW |
| FR-TM-003 | Studio MUST show a row history (who changed what, when, via which key/function) for tables where history is enabled; history MUST respect RLS and masking. | P1 | History correctness and access tests. | NEW |
| FR-TM-004 | Deleting rows, tables or objects in Studio MUST move them to a recoverable trash for a configurable period (default 30 days) unless hard-delete is explicitly chosen and approved. | P1 | Trash recovery tests. | NEW |
| FR-TM-005 | Before any approved destructive migration the platform MUST create a verified restore point and display it in the approval screen. | P0 | Restore point verified automatically. | NEW |
| FR-TM-006 | A restore preview (“this will bring back 143 rows and change 12”) MUST be shown before applying any restore. | P1 | Preview equals applied result. | NEW |
| FR-TM-007 | Retention windows MUST be plan-based and published (initial hypothesis: 7 days free/low, 30 days standard, 90+ days enterprise). | P1 | Retention verification. | NEW |
| FR-TM-008 | History and trash storage MUST be metered, capped and visible, so Time Machine cannot create unbounded cost. | P1 | Cap tests. | NEW |

### 7.3 Developer experience, policy engine and local-first workflow

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-PS-001 | The policy engine MUST provide a linter that detects: RLS disabled on exposed tables, policies relying on user-editable claims, missing WITH CHECK clauses, unindexed policy columns, overly broad grants, security-definer functions without a pinned search_path, and public buckets. | P0 | Lint corpus with known true/false positives. | NEW |
| FR-PS-002 | Policies MUST be definable in SQL and in a higher-level declarative format (policies-as-code) that compiles to SQL and is diff-able in Git. | P1 | Compiler golden tests. | NEW |
| FR-PS-003 | The simulator (ER-SF-003) MUST accept an identity (anonymous, user, role, claims) and an operation, and show allowed/denied rows with the exact policy and clause responsible. | P1 | Explanations match execution. | NEW |
| FR-PS-004 | The platform MUST auto-generate a positive and negative test suite from policies (owner, non-owner, anonymous, admin) runnable locally and in CI. | P1 | Generated suite finds seeded policy regressions. | NEW |
| FR-PS-005 | The platform SHOULD provide policy performance analysis showing the cost of policy evaluation on representative queries. | P2 | Perf analysis matches EXPLAIN. | NEW |
| FR-PS-006 | The platform MUST block deployment that would widen access on a table or bucket without explicit approval and a diff of “who gains access”. | P0 | Access-widening fixtures blocked. | NEW |
| FR-PS-007 | The platform SHOULD support attribute-based and relationship-based (team/org/role hierarchy) policy patterns through documented building blocks. | P2 | Pattern library tests. | NEW |
| FR-PS-008 | Policy changes MUST be versioned and revertible with an access-impact diff. | P1 | Revert tests. | NEW |
| FR-DX-020 | The local stack MUST start with one command in ≤ 5 s (warm) / ≤ 30 s (first run including downloads) on a reference laptop, using an embedded or lightweight Postgres option; a full-fidelity container mode MUST also be supported. | P0 | Reference-laptop benchmark. | NEW |
| FR-DX-021 | Local mode MUST include auth, API, storage, functions, realtime, queues, email capture (inbox viewer) and Studio, with seed data and one-command reset. | P0 | Local feature parity checklist. | NEW |
| FR-DX-022 | The platform MUST provide a contract-test harness proving that local behaviour equals cloud behaviour for supported APIs. | P1 | Parity suite runs in CI. | NEW |
| FR-DX-023 | The platform SHOULD provide per-pull-request preview environments that include database branch, functions, storage namespace and unique URL, destroyed automatically on merge/close. | P1 | PR workflow demo with cost bound. | NEW |
| FR-DX-024 | Type generation MUST include tables, views, functions, enums, JSON column shapes (via declared schemas) and policy-aware helper types. | P1 | Compile tests in sample apps. | NEW |
| FR-DX-025 | The platform SHOULD provide an in-Studio SQL editor with autocompletion, explain plans, saved snippets, history, and shared snippets with permissions. | P1 | Editor tests. | NEW |
| FR-DX-026 | The platform SHOULD provide load-test generation from recorded real traffic and a cost/latency report. | P3 | Replay test. | NEW |

### 7.4 Built-in primitives (“batteries included”)

Each primitive is optional, adapter-based (customers can bring their own provider), metered, cap-aware and available in local mode with a safe fake.

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-EM-001 | Transactional email: templates, domain verification (SPF/DKIM/DMARC checks), sending API, delivery logs, bounce/complaint handling, suppression lists, and provider adapters. | P1 | Delivery and bounce tests with sandbox provider. | NEW |
| FR-EM-002 | SMS, WhatsApp-class messaging and push notifications through provider adapters with consent tracking, quiet hours and per-country rules. | P2 | Adapter conformance tests. | NEW |
| FR-EM-003 | Auth emails/SMS (verification, reset, magic link, OTP) MUST use the same primitive with branded templates and anti-abuse limits. | P0 | Abuse and template tests. | NEW |
| FR-PAY-001 | Payments and subscriptions through payment-provider adapters (initially one major provider): products, plans, checkout links, customer portal, webhooks, invoices. | P1 | Sandbox payment flows pass. | NEW |
| FR-PAY-002 | An entitlements model MUST map paid plans to feature access and usage limits that RLS, functions and the API can check (e.g., has_entitlement('pro')). | P1 | Entitlement tests incl. lapse and refunds. | NEW |
| FR-PAY-003 | Payment card data MUST never be stored or processed by the platform; hosted provider fields only (PCI scope minimisation). | P0 | Architecture review and scan evidence. | NEW |
| FR-PAY-004 | Webhook handling MUST be signed, idempotent, replayable and reconcilable against the provider. | P1 | Replay and drift tests. | NEW |
| FR-SRCH-001 | Hybrid search: full-text (language-aware), fuzzy/typo-tolerant, vector similarity, and filters, with a single API and ranking controls. | P1 | Relevance and latency tests on benchmark corpus. | NEW |
| FR-SRCH-002 | Embeddings MUST be generated by a configurable provider, stored in Postgres, and refreshed automatically on data change through the job system with cost caps. | P1 | Staleness and cost tests. | NEW |
| FR-SRCH-003 | Search MUST respect RLS (users find only what they may read), tested with leakage fixtures. | P0 | Leak tests. | NEW |
| FR-FLG-001 | Feature flags and remote config: boolean/multivariate flags, targeting rules, percentage rollout, environments, audit trail, and SDK evaluation locally with cached rules. | P2 | Evaluation conformance tests. | NEW |
| FR-AN-001 | Product analytics: privacy-first event ingestion, funnels, retention, per-user timelines, with data stored in the customer’s project and optional export; cookie-less mode. | P2 | Ingestion and query tests. | NEW |
| FR-KV-001 | A key-value/cache primitive with TTL, atomic counters, distributed locks and rate-limit helpers, accessible from SQL, functions and SDKs. | P1 | Consistency and TTL tests. | NEW |
| FR-RL-001 | Declarative rate limiting (per IP, user, key, route) as configuration, enforced at the gateway with clear 429 responses and retry hints. | P0 | Limit tests including distributed enforcement. | NEW |
| FR-WF-001 | Durable workflows: multi-step, long-running, resumable functions with sleeps, waits for events/human approval, retries and compensation, visualised in Studio. | P2 | Crash-resume and replay tests. | NEW |
| FR-CMS-001 | A content primitive: rich-text fields, media references, drafts/publish states, scheduled publishing and localisation, backed by ordinary tables. | P3 | CMS scenario tests. | NEW |
| FR-GEO-001 | Geospatial support through supported extensions with map-ready APIs and indexing guidance. | P2 | Geo query tests. | NEW |

### 7.5 AI assistance and agent safety

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| ER-AI-001 | The platform MAY provide AI-generated migrations, policy suggestions, SDK examples and troubleshooting guidance. | P2 | Output clearly marked and validated before use. | |
| ER-AI-002 | AI diagnostic suggestions MUST cite the relevant trace, log, schema or configuration evidence, or state that evidence is insufficient. | P2 | Each diagnosis links to evidence. | |
| ER-AI-003 | AI MUST NOT autonomously modify production data, permissions, secrets or infrastructure without explicit human approval. | P0 | Policy tests block unapproved writes. | |
| ER-AI-004 | AI prompts and context MUST exclude secrets and customer data unless specifically authorised, minimised and covered by an approved data-processing policy. | P0 | Redaction and privacy tests. | |
| ER-AI-005 | AI features MUST be optional, auditable and disableable at project or organisation level. | P2 | Disabled mode makes no external AI calls. | |
| ER-AI-006 | AI-generated SQL/policies MUST be validated automatically (parse, lint, dry-run on branch, policy simulation, cost estimate) before being offered for approval. | P1 | Validation pipeline tests. | NEW |
| FR-AG-001 | The platform MUST provide a Model Context Protocol (MCP) server exposing schema, docs, logs, advisors and safe actions to AI assistants with per-tool scopes. | P1 | MCP conformance tests; scope tests. | NEW |
| FR-AG-002 | Agent credentials MUST be separate from human credentials, short-lived, scoped to a project/branch, and default to read-only on production. | P0 | Credential scope tests. | NEW |
| FR-AG-003 | Agents MUST be able to create sandbox branches with seed data, apply changes there, run tests, and submit a change request that a human approves in Studio. | P1 | Agent workflow demo end-to-end. | NEW |
| FR-AG-004 | All agent actions MUST be attributed to the agent identity and the delegating human in audit logs, and rate-limited and budget-limited. | P0 | Audit and budget tests. | NEW |
| FR-AG-005 | Prompt-injection defences MUST treat data returned from customer tables and logs as untrusted when presented to agents (clear delimiters, no tool escalation based on data content). | P0 | Red-team injection corpus. | NEW |
| FR-AG-006 | The platform SHOULD provide templates for common AI-app backends (chat history, RAG store, usage metering, per-user quotas, moderation hooks). | P2 | Template tests. | NEW |

### 7.6 Portability, import and export

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| ER-CP-003 | The platform MUST publish a deployment-mode feature matrix covering managed cloud, self-hosted and customer-cloud. | P1 | Every parity feature has status per mode. | |
| ER-CP-004 | The platform MUST provide documented exports for schema, migrations and supported data and object metadata. | P1 | Export imports into a clean environment. | |
| ER-CP-005 | The platform SHOULD provide an assessment tool for migration from Supabase, listing unsupported features and required code changes. | P2 | Assessment maps source to destination. | |
| FR-IM-001 | Importers: Supabase, Firebase/Firestore, Airtable, Google Sheets, CSV/JSON, plain Postgres dump, and Auth user import with hashed-password compatibility where legal and safe. | P1 | Round-trip tests on fixtures. | NEW |
| FR-IM-002 | Exports MUST be self-service, complete, streamed, resumable and in open formats (SQL dump, Parquet/CSV, S3-compatible object copy, OpenAPI, policies-as-code). | P0 | Export/import round trip in CI. | NEW |
| FR-IM-003 | Continuous replication/streaming of a project’s data to a customer-owned destination (warehouse, bucket, Postgres) SHOULD be available. | P2 | Replication lag and correctness tests. | NEW |
| FR-IM-004 | The platform SHOULD provide a Supabase-compatibility mode for client SDK endpoints, only for behaviours verified by the parity register. | P2 | Compatibility suite results published. | NEW |

### 7.7 Collaboration, roles and delegation

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-RB-001 | Roles MUST include Owner, Admin, Developer, Editor (data only), Viewer, Support (masked data), Billing and Approver, with a custom-role builder on paid tiers. | P1 | Role matrix tests. | NEW |
| FR-RB-002 | Column-level masking and redaction views MUST be available for staff roles (e.g., show last 4 characters) and enforced server-side. | P1 | Masking leakage tests. | NEW |
| FR-RB-003 | Change requests MUST support comments, reviewers, required approvals per environment, and merge/deploy with audit trail. | P1 | Workflow tests. | NEW |
| FR-RB-004 | Studio SHOULD support real-time multi-user presence and conflict-free editing in the schema and data editors. | P3 | Concurrency tests. | NEW |
| FR-RB-005 | Time-boxed access grants (“give support access for 24 hours”) MUST be supported with automatic expiry and audit. | P1 | Expiry tests. | NEW |

### 7.8 Mobile, offline and edge

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-OF-001 | Mobile SDKs (Swift, Kotlin, Flutter, React Native) MUST provide auth, data, storage, realtime and secure token storage with platform keychains. | P1 | SDK sample apps. | NEW |
| FR-OF-002 | An offline-first sync SDK SHOULD provide a local database, queued mutations, conflict resolution policies (last-write-wins, field-level merge, custom) and sync status. | P2 | Network-partition and conflict tests. | NEW |
| FR-OF-003 | Sync MUST enforce the same RLS policies server-side, with partial replication (only data the user may read). | P2 | Sync leakage tests. | NEW |
| FR-OF-004 | The platform SHOULD support push-notification registration and delivery through provider adapters. | P2 | Delivery tests. | NEW |
| FR-OF-005 | The platform SHOULD offer edge caching/regional read replicas for public or read-heavy data with explicit consistency labels. | P3 | Consistency tests. | NEW |
| FR-OF-006 | Deep-link, universal-link and OAuth native-flow support MUST be documented and tested on iOS and Android. | P1 | Device farm tests. | NEW |

### 7.9 Privacy and compliance tooling

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-CO-001 | The platform MUST provide a data-subject request workflow: find, export and delete a user’s data across tables, storage, logs and backups-retention disclosures. | P1 | DSR end-to-end tests. | NEW |
| FR-CO-002 | PII discovery SHOULD classify columns (email, phone, address, IDs) and suggest masking, retention and access controls. | P2 | Classifier accuracy test. | NEW |
| FR-CO-003 | Data residency pinning (region of database, storage, logs, backups) MUST be selectable and reported, with unambiguous statements of what leaves the region (e.g., support access, AI calls, email providers). | P1 | Residency verification report. | NEW |
| FR-CO-004 | Audit log export (immutable, signed, time-range) MUST be available for customer compliance reviews. | P1 | Tamper-evidence tests. | NEW |
| FR-CO-005 | Consent and preference records SHOULD be supported through templates with versioning. | P3 | Template tests. | NEW |
| FR-CO-006 | Compliance packs (e.g., GDPR-oriented, security-questionnaire answers, evidence collection) SHOULD be generated from live configuration; the platform MUST NOT claim certification not held. | P2 | Pack accuracy review. | NEW |
| FR-CO-007 | Encryption options SHOULD include customer-managed keys for enterprise tiers and column-level encryption helpers. | P3 | Key rotation and revoke tests. | NEW |

---

## 8. System architecture

### 8.1 Architectural principles

- **Control plane ≠ data plane.** The control plane (projects, billing, provisioning, deployments) may fail without stopping application traffic of healthy projects.
- **Stateless hot path.** Gateway, REST engine, auth, storage API and realtime nodes keep no per-project durable state; project configuration is cached and refreshed from the control plane. Any node can serve any project (needed for hibernation and density).
- **Postgres is the system of record.** Project data, auth, storage metadata, queues, outbox, history and KV durability live in the project database; fewer moving parts, one backup story, one transaction boundary.
- **Defence in depth for tenancy.** Network, process, database role, RLS, token, and quota boundaries each independently prevent cross-tenant access.
- **Everything is a reconciled desired state.** Provisioning, upgrades, caps, and configuration are declarative, idempotent and resumable.
- **Every request is metered, traced and capped.** Meters are first-class on the hot path, not an afterthought.
- **Replaceable adapters.** Cloud, email, SMS, payment, AI, and CDN providers sit behind interfaces with fakes for local mode.

### 8.2 Logical architecture

```
CLIENTS   Web • Mobile • No-code tools • AI agents (MCP) • CLI • Studio • Terraform
    │
EDGE   CDN • TLS • DDoS protection • Global anycast routing • Cached public reads
    │
GATEWAY (Rust)   Route by project • JWT/key verify • Rate limits • Spend caps • Quotas • Metering • Tracing
    │
┌─────────────┬─────────────┬─────────────┬─────────────┬─────────────┬─────────────┐
│ Data API    │ Auth        │ Realtime    │ Storage API │ Functions   │ Primitives  │
│ REST/GraphQL│ OIDC/MFA/   │ CDC/Broadcast│ Uploads/    │ Isolates/   │ Email•Pay•  │
│ (Rust)      │ Passkeys    │ (Rust)      │ Signed      │ microVM/WASM│ Search      │
│             │ (Rust)      │             │ (Rust)      │             │             │
└─────────────┴─────────────┴─────────────┴─────────────┴─────────────┴─────────────┘
    │
DURABLE LAYER   Postgres (per project) • Object store • Queue/Outbox • KV cache • WAL archive • Logs/Metrics/Traces store
    │
CONTROL PLANE (TypeScript + Rust operator)
Orgs • Projects • Provisioning • Deployments • Billing • Audit • AI/Simple Mode engine
Kubernetes • Cloud adapters • Secret manager/KMS • Network policy • Regions
```

**Figure 1.** Logical architecture. The control plane configures; the data plane serves traffic and keeps running if the control plane is down.

### 8.3 Multi-tenancy and isolation tiers

Tenancy is the largest cost and security decision. KESTREL uses three tiers with a one-way, online promotion path so a project can grow without migration pain.

| | **TIER S – Pooled** | **TIER D – Dedicated** | **TIER E – Enterprise / BYO** |
|---|---------------------|------------------------|-------------------------------|
| | Database-per-project on a shared Postgres cluster. Stateless Rust services shared. Idle cost ≈ storage only. Hibernation = no dedicated process to wake. Controls: per-DB connection and statement limits, role hardening, admission control, noisy-neighbour migration. | Own Postgres instance (pod/VM) with persistent volume; CoW snapshots for branches. Own pooler and resource limits; shared stateless tier with project-bound routing. Read replicas, always-warm, PITR, larger limits. | Dedicated cluster/VPC or the customer’s own cloud account. Private networking, customer-managed keys, regional pinning, custom SLAs, dedicated functions pool, audit streaming. Same software, same APIs. |

**Figure 2.** Isolation tiers. Free and small projects live in Tier S; promotion to D/E is automatic or on demand.

| Concern | Tier S (pooled) | Tier D (dedicated) | Tier E (enterprise/BYO) |
|---------|-----------------|--------------------|-------------------------|
| **Isolation boundary** | Database + role + RLS + network policy; no superuser; restricted extensions. | Separate Postgres process and volume. | Separate cluster/VPC/account. |
| **Idle cost** | Near-zero (files on disk/object store). | Pod/volume cost unless hibernated. | Reserved capacity. |
| **Noisy-neighbour defence** | Admission control, per-DB limits, statement timeouts, automatic move to Tier D. | Resource requests/limits. | Dedicated. |
| **Branching** | Logical branch (schema + sampled data) or copy to Tier D snapshot. | Copy-on-write snapshot clone. | CoW clone. |
| **Typical use** | Free, hobby, prototypes, small apps, templates. | Production apps, teams. | Regulated, large, or sovereign workloads. |
| **Risk** | Highest cross-tenant blast-radius; needs strongest testing. | Moderate. | Lowest. |

> **Hard launch gate**  
> Tier S is cost-efficient but is the hardest to secure. Gate: no public Tier S launch until the tenant-isolation suite (Section 15) passes with zero known failures, an independent security review is complete, and kill-switches exist to freeze or migrate a tenant within minutes.

#### 8.3.1 Request execution path

```
Client SDK → Edge CDN/TLS → Gateway (keys, limits, caps, trace) → Data API (plan SQL) → Pooler (txn mode) → Postgres (RLS)
```

1. SDK sends JWT (or public key) + request. Edge terminates TLS, serves cached public reads.
2. Gateway resolves project from host, verifies token (cached JWKS), checks limits/caps, starts trace, forwards with signed internal context.
3. API opens txn: SET LOCAL ROLE + claims, runs one planned SQL statement, returns JSON; meters CPU-ms, rows, bytes.

**Figure 3.** Typical authenticated database request. Privileged credentials never reach the client.

### 8.4 Deployment topologies

| Mode | Description | Who | Support level |
|------|-------------|-----|---------------|
| **Managed cloud (multi-tenant)** | Our cloud, Tier S/D, single region at MVP, additional regions later. | Most customers | Full, SLA on paid tiers |
| **Managed dedicated** | Tier D/E in our cloud with private networking. | Growth, regulated | Full |
| **BYO-cloud** | Data plane in customer account; control plane managed by us; customer holds data and keys. | Enterprise, sovereignty | Full, phase 4 |
| **Self-hosted (open-core)** | Helm chart / Compose / single-node installer; community or paid support. | Hobbyists, regulated, on-prem | Feature matrix per ER-CP-003 |
| **Local** | Single binary with embedded or containerised Postgres. | All developers | Full parity suite |

### 8.5 Service boundary contracts

| Boundary | Contract | Failure behaviour |
|----------|----------|-------------------|
| Dashboard/CLI → Control API | Versioned HTTPS; user identity; scoped roles; idempotency keys. | Structured errors; operation state; no partial success without operation record. |
| Gateway → data services | Signed internal context (project, tier, plan, caps, request/trace ID). | Fail closed on auth uncertainty; bounded timeouts; circuit breaker. |
| Data API → Postgres | Pooled connection; least-privilege role; transaction-scoped identity. | Timeout, cancel, release connection, record telemetry. |
| Change stream → Realtime | Ordered position (LSN); event identity. | Backpressure; reconnect from known position. |
| Function → external service | Scoped secrets; egress policy; timeout. | Retry only when safe; redact secrets. |
| Worker → job queue | Lease/claim, idempotency key, attempt state. | Recover expired leases; dead-letter by policy. |
| Control plane → infrastructure | Desired state with reconciled status. | Idempotent retry; expose degraded/provisioning. |
| Gateway → metering (new) | Async event with project, meter, quantity, request ID. | Local buffer; never block the request; bounded overshoot budget for caps. |

---

## 9. Technology stack and language decisions

This section answers: which languages and technologies are cost-efficient, memory-efficient and fast, and which can a small team actually ship? The recommendation optimises three things in order: (1) correctness and security, (2) cost per request and per idle project, (3) speed of delivery.

> **Evidence status**  
> No benchmark numbers are claimed here. Ratings are engineering judgement. Section 9.4 defines the benchmark every critical choice must pass before it is locked.

### 9.1 Language evaluation

Scale: 1 (weak) to 5 (strong). “Fit” is for the stated role in this system.

| Language / runtime | Throughput | Memory footprint | Tail latency | Safety | Hiring & ecosystem | Dev speed | Best role in KESTREL |
|--------------------|------------|------------------|--------------|--------|--------------------|-----------|----------------------|
| **Rust** | 5 | 5 | 5 (no GC) | 5 (memory safety) | 3 | 2–3 | Gateway, data API, auth, realtime, storage API, CLI, policy engine, operator. Hot paths and security-critical code. |
| **Go** | 4 | 4 | 4 (GC pauses small) | 4 | 5 | 4 | Alternative for operators and internal tooling; strong cloud-native ecosystem. Not chosen as primary to limit languages. |
| **Elixir / Erlang (BEAM)** | 3–4 | 3 | 5 (per-process GC) | 4 | 2 | 3 | Excellent for massive connection counts and presence. Use only if reusing an existing open-source realtime server. |
| **TypeScript (Node/Bun/Deno)** | 3 | 2–3 | 3 | 3 | 5 | 5 | Control-plane API, Studio, SDKs, templates, function authoring. Developer-facing code. |
| **Java / Kotlin (JVM)** | 4 | 2 | 3–4 | 4 | 5 | 4 | Heavy enterprise integrations; large RAM per instance harms density. Not chosen. |
| **C++ / Zig** | 5 | 5 | 5 | 2 | 2 | 2 | Only inside dependencies (e.g., Postgres, V8, libvips). Not for new services. |
| **Python** | 2 | 2 | 2 | 3 | 5 | 5 | AI/ML experiments, data tooling, evals. Not on the hot path. |
| **SQL / PL/pgSQL** | n/a | n/a | n/a | 4 | 5 | 4 | Logic that must be transactional with data: policies, queues, outbox, history, advisors. |

### 9.2 Decision: a two-language core

> **Recommendation**  
> **Rust** for everything on the request path and everything that runs per tenant at scale; **TypeScript** for the control plane, Studio, SDKs and developer-facing templates; **SQL** for in-database logic. Python only for offline AI evaluation. No third application language in year one.

| Why Rust on the data plane | Why not Rust everywhere |
|----------------------------|-------------------------|
| No garbage collector: stable p99 latency under load, which matters for gateways and realtime fan-out. Small, predictable memory per connection and per idle project: lower cost and higher density in Tier S. Memory safety removes a major class of vulnerabilities in code that parses untrusted network input (HTTP, JWT, SQL-over-HTTP, multipart). Mature async ecosystem (Tokio, Hyper, Axum/Tower, Rustls, sqlx/tokio-postgres, Pingora for proxies, serde, OpenTelemetry). Single static binaries simplify CLI distribution, local mode and self-hosting. | Slower initial development and a smaller hiring pool than TypeScript/Go; compile times need discipline (workspace layout, incremental builds, caching). The control plane is I/O-bound CRUD with complex business rules, where TypeScript’s speed of change and shared types with Studio and SDKs deliver more value than raw performance. Studio and SDKs must be TypeScript regardless; sharing validation schemas between control API, Studio and SDK reduces defects. |

### 9.3 Full technology stack

| Concern | Choice | Alternatives considered | Rationale / efficiency notes |
|---------|--------|-------------------------|------------------------------|
| **Database** | PostgreSQL (latest two major versions supported) | MySQL, CockroachDB, SQLite/libSQL | Parity target; RLS, extensions, ecosystem. Standard SQL reduces lock-in. |
| **Postgres operation** | Tier S: shared clusters (operator-managed). Tier D: operator-managed (e.g., CloudNativePG-class) or provider-managed. Tier E: any. | Fully managed DB services only; self-built orchestration | Operators give Kubernetes-native HA, backup, failover. Evaluate storage/compute-separated Postgres for branching and scale-to-zero (ADR-004). |
| **Connection pooling** | Transaction-mode pooler (PgBouncer-class first; Rust pooler later) | Session pooling; per-request connections | Pooling is mandatory for serverless and many tenants. Own pooler later to bind tenant context and meters. |
| **Gateway / proxy** | Rust on Pingora/Hyper/Tower; MVP may use Envoy or Caddy with a Rust auth/limits sidecar | Nginx+Lua, Kong, Envoy-only | Per-tenant caps, quotas and tracing need custom logic; Rust avoids GC jitter. |
| **Data API engine** | Rust: catalogue introspection, query parser, SQL planner, prepared-statement cache | PostgREST (Haskell, MIT), Hasura, custom Node | Single-statement JSON-returning SQL, schema cache, bounded depth/cost. MVP may reuse PostgREST-class component behind the gateway. |
| **Auth** | Rust service (argon2, jsonwebtoken-class libs, WebAuthn, OIDC client) | Go auth server reuse, Keycloak, Ory | Security-critical, high-QPS (login storms). Reuse permissive OSS in MVP if licence passes. |
| **Realtime** | Rust: WAL logical decoding consumer, per-project topic fan-out, bounded queues | Elixir/Phoenix, Node/Socket.IO, managed pub/sub | Memory per socket and fan-out CPU dominate cost. Evaluate reuse first. |
| **Event bus** | NATS JetStream (or equivalent) | Kafka, Redis Streams, RabbitMQ | Small footprint, simple ops, subject-based routing for tenants; Kafka only if volume demands. |
| **Queue / outbox** | Postgres-native (SKIP LOCKED, leases) per project | SQS, RabbitMQ, Redis | Transactional with data; no extra service; scales for typical BaaS volumes. |
| **Cache / KV** | Valkey/Redis-compatible | Memcached, in-process only | Atomic counters, locks, rate limits, KV primitive; durability via snapshots or Postgres fallback. |
| **Object store** | S3-compatible (cloud object store; low-egress provider where possible) | Self-hosted store, local disk | Cheapest durable storage; egress cost dominates, so CDN and egress-friendly providers matter. Self-host adapters for portability. |
| **Functions: tier 1** | V8 isolates via an embeddable runtime (Deno core / workerd-class) | Node containers, Lambda-style VMs | Millisecond cold starts, high density, low memory per function. |
| **Functions: tier 2** | Firecracker/gVisor-class sandboxes for containers (any language) | Plain containers | Strong isolation for untrusted arbitrary code. |
| **Functions: tier 3** | WebAssembly components (Wasmtime-class) | Native plugins | Safe plugins/hooks, fast starts, deterministic limits. |
| **Control plane API** | TypeScript (Fastify/Hono or NestJS) on Node or Bun, OpenAPI-first, Postgres | Go, Rust, Rails | Shared types with Studio and SDK; fastest iteration. |
| **Control plane workflows** | Durable job engine on Postgres (same engine as customer workflows) | Temporal, Argo | Dogfooding; fewer systems. Re-evaluate at scale. |
| **Orchestration** | Kubernetes (managed) + custom Rust operator for project resources | Nomad, ECS, bare VMs | Ecosystem, operators, portability for BYO-cloud/self-host. |
| **Observability** | OpenTelemetry everywhere; VictoriaMetrics/Prometheus; ClickHouse for logs and traces; Grafana for internal | Elastic, Datadog (SaaS) | Columnar storage gives low cost per GB of logs; OTel prevents vendor lock-in. |
| **Secrets / keys** | Cloud KMS envelope encryption + Vault/OpenBao-class store | Env vars, DB-stored secrets | Rotation, audit, per-tenant data keys. |
| **Studio (dashboard)** | React + TypeScript, Vite or Next.js, TanStack Query, Tailwind, Monaco editor, Playwright tests | Vue, Svelte | Largest hiring pool and component ecosystem; Monaco for SQL/code editing. |
| **SDKs / CLI** | TypeScript SDK (isomorphic, tiny); Rust CLI (single static binary); other SDKs generated from OpenAPI + hand-tuned | Node-based CLI | CLI start time and installation friction matter for first impressions. |
| **Local mode** | Single Rust binary orchestrating embedded Postgres (WASM or native) or containers | Docker-only stack | Sub-5 s start and low RAM for laptops and CI (to benchmark). |
| **IaC / GitOps** | OpenTofu/Terraform, Helm, Argo CD or Flux | Pulumi, CDK | Standard, auditable, portable. |
| **CI/CD** | GitHub Actions or equivalent; cargo-nextest, pnpm+Turborepo, Testcontainers, Playwright, k6 | Jenkins | Fast feedback; hermetic integration tests. |
| **AI layer** | Provider-agnostic AI gateway in Rust/TypeScript; typed plan DSL; redaction; evals in Python | Direct SDK calls from services | Optionality, cost caps, privacy controls, evaluation harness. |

### 9.4 Benchmark protocol (decision gate)

Before locking a language or component for a hot-path service, run a time-boxed bake-off (1–2 weeks per service) with identical functionality and the following protocol.

| Dimension | Measurement | Pass criterion (initial hypothesis) |
|-----------|-------------|-------------------------------------|
| **Throughput** | Max sustained RPS at p99 ≤ target on a reference 2-vCPU node; mixed read/write; fixed payload sizes | ≥ baseline implementation; document variance (3 runs). |
| **Latency overhead** | p50/p95/p99 gateway + API overhead excluding database time | p95 overhead ≤ 5 ms (API layer) and ≤ 50 ms (end-to-end budget, NFR-PER-001). |
| **Memory** | RSS idle; RSS at 1k, 10k, 100k connections/projects | Linear with documented slope; no unbounded growth across a 24 h soak. |
| **Cost** | Cloud cost per 1M requests and per 1k idle projects at target utilisation | ≤ baseline × 0.7, or justified by safety/features. |
| **Tail behaviour** | Latency under GC/compaction pressure; connection storms; slow clients | No pauses above budget; graceful shedding. |
| **Security** | Fuzzing of parsers; dependency audit; sanitizer builds | No critical findings; fuzz corpus in CI. |
| **Team velocity** | Engineer-days to implement the feature slice; defect count | Within planned estimate; reviewed by two engineers. |

### 9.5 Architecture decision records (ADRs) to open now

| ADR | Decision to make | Default recommendation | Decide by |
|-----|------------------|------------------------|-----------|
| ADR-001 | Languages and two-language rule | Rust + TypeScript + SQL | Week 2 |
| ADR-002 | Reuse vs rewrite per subsystem (Section 4.4) | Reuse in MVP; replace by measured evidence | Week 2 |
| ADR-003 | Tier S isolation model (database-per-project on shared cluster vs schema-per-project) | Database-per-project; separate roles; no shared schemas | Week 3 |
| ADR-004 | Branching and scale-to-zero approach (CoW volumes vs storage/compute-separated Postgres vs logical branches) | MVP: logical branch + CoW snapshots in Tier D; evaluate separated storage at Phase 3 | Week 6 |
| ADR-005 | Function runtime for tier 1 | V8 isolate runtime with Deno-compatible APIs | Week 4 |
| ADR-006 | Object-store provider and egress strategy | S3-compatible store with low egress cost plus CDN | Week 3 |
| ADR-007 | Realtime: reuse vs Rust rewrite | Reuse if licence and quality pass; Rust rewrite if density benchmark fails | Week 8 |
| ADR-008 | Licence model (open-core boundary) | Permissive/AGPL core; commercial governance layer | Week 4 |
| ADR-009 | First cloud and region; BYO-cloud abstraction | One major cloud, one region, adapters from day one | Week 2 |
| ADR-010 | Payments provider and PCI scope | Hosted fields only; SAQ-A scope | Week 10 |

---

## 10. Subsystem design: how it works and how to build it

Each subsystem lists purpose, design, key algorithms, data, failure handling, efficiency levers and the build approach. Code is illustrative and shows the intended shape, not final implementation.

### 10.1 Control plane

- **Responsibility:** organisations, users, projects, environments, plans, keys, deployments, billing, audit, quotas and caps, templates, and the AI/Simple Mode engine.
- **Implementation:** TypeScript service (Fastify/Hono) with an OpenAPI-first contract, Postgres control database, background workers using the durable job engine. Studio and CLI call the same API.
- **State model:** every resource has desired and observed state plus an operation log. A Rust operator reconciles desired state against Kubernetes, Postgres clusters, object stores and DNS, writing observed state back.
- **Isolation:** separate cluster, database, credentials and network from customer data. Customer data is never required by the control plane; metadata only.
- **Idempotency:** every mutating call accepts an idempotency key; every provisioning step is retryable and resumable after crash.
- **Availability:** multi-AZ; the data plane caches project configuration (signed, versioned) so brief control-plane outages do not affect traffic.

### 10.2 Provisioning workflow

| Step | Action | Compensation if failed |
|------|--------|------------------------|
| 1 | Create project record, operation ID, reserve subdomain and project ref. | Mark failed; release subdomain. |
| 2 | Choose tier and cluster by capacity, region and plan; reserve resources. | Release reservation. |
| 3 | Create database, roles (anon, authenticated, service, owner), schemas, extensions from allow-list. | Drop database. |
| 4 | Generate per-project keys (JWT signing key in KMS, public/privileged API keys), per-tenant data key. | Revoke keys. |
| 5 | Publish signed project config (routing, limits, caps, features) to data-plane config cache. | Unpublish. |
| 6 | Create storage namespace and default policies; apply template if any. | Delete namespace. |
| 7 | Run health checks (SQL ping, auth token round trip, storage put/get, realtime subscribe). | Retry or fail and clean up. |
| 8 | Mark ACTIVE; emit audit and usage-start events; return URLs and keys. | n/a |

Target (hypothesis): p95 ≤ 60 s on Tier S dominated by waits; most steps are metadata. Tier S can be pre-warmed with a pool of pre-provisioned empty databases to reach seconds.

### 10.3 Gateway

- **Role:** single entry point. Resolve project by host header (`{ref}.api.example.com` or custom domain); verify API key or JWT locally using cached JWKS; enforce request size, rate limits, caps and quotas; inject a signed internal context header; start trace; forward.
- **Data structures:** lock-free read-mostly project config map (versioned), token buckets per (project, key, route) with local counters synced to Valkey every 1 s, bounded metering ring buffer flushed to the event bus.
- **Cap enforcement:** the gateway holds per-project meter budgets. Cap state arrives by push from the metering service; the gateway may overshoot by a bounded budget (e.g., max of 1 s of traffic or 0.5% of the cap) to avoid synchronous cross-service calls on every request.
- **Failure behaviour:** if the cache is stale but valid, serve; if the project is unknown or the signature fails, reject (fail closed); if metering is down, buffer and apply conservative local caps.
- **Efficiency levers:** HTTP/2 and HTTP/3 termination at the edge; zero-copy forwarding; connection reuse; no per-request heap allocation on the fast path; TLS session resumption; request coalescing for identical public GETs.

### 10.4 Data API engine (REST, RPC, GraphQL)

The engine converts an HTTP request into **one SQL statement** that returns JSON, executed under the caller’s database role so Row-Level Security does the authorisation.

**Execution pattern**

```sql
-- Per request (conceptual); executed in one round trip via the pooler
BEGIN;
SET LOCAL ROLE authenticated;                       -- derived from verified JWT
SELECT set_config('request.jwt.claims', $1, true);  -- claims JSON, txn-local
SELECT set_config('request.id', $2, true);          -- correlation ID for logs
SET LOCAL statement_timeout = '8s';                 -- from plan limits
-- Planned query (prepared & cached by shape):
SELECT coalesce(json_agg(t), '[]') FROM (
  SELECT id, title, author:profiles(id, name)       -- embedded relation
  FROM public.posts
  WHERE status = $3 ORDER BY created_at DESC LIMIT $4 OFFSET $5
) t;
COMMIT;
```

- **Schema cache:** introspect tables, columns, keys, relations, functions, comments and privileges per project; invalidate through DDL event triggers plus NOTIFY; versioned so prepared statements are keyed by (schema_version, query_shape).
- **Parser:** a small, fuzzed grammar for filters, ordering, embeds, aggregates, and pagination (cursor/keyset preferred over offset). Never concatenate user text into SQL; identifiers come only from the schema cache; values are bound parameters.
- **Limits:** maximum depth of embeds, rows, response bytes and planner cost (optionally check EXPLAIN cost estimate above a threshold for Tier S). Violations return structured errors.
- **Mutations:** insert/update/delete/upsert with RETURNING; bulk operations use COPY or unnest arrays; idempotency keys stored in a per-project table.
- **GraphQL (if parity audit confirms):** compile the query to the same planner; enforce depth/cost limits and persisted queries; disable introspection per policy.
- **OpenAPI:** generated from the schema cache (types, filters, relationships); served per project and used by SDK generators.
- **Efficiency:** prepared-statement reuse, a single round trip, streaming JSON for large reads, response compression, ETag, and optional cache for anonymous reads with RLS-safe cache keys.

### 10.5 Authentication service

| Topic | Design |
|-------|--------|
| **Tokens** | Access token: short-lived JWT (default 1 h) signed with EdDSA/ES256; key ID in header; public keys at a JWKS endpoint with overlap during rotation. Refresh token: 256-bit random, stored only as a hash, single-use with rotation and family-based reuse detection. |
| **Claims** | Standard claims plus sub, role, aal (assurance level), amr, session_id, app_metadata (server-controlled) and user_metadata (user-editable; MUST NOT be used for authorisation, lint rule PS-001). |
| **Passwords** | Argon2id with tunable parameters (start from a current OWASP-class minimum, tune to ≈ 50–100 ms on production hardware), per-user salt, pepper in KMS optional, rehash on login, breached-password check by k-anonymity. |
| **Flows** | Password, magic link, OTP (email/SMS), OAuth/OIDC with PKCE and state/nonce, passkeys (WebAuthn), TOTP and recovery codes, anonymous sign-in, identity linking requiring verified email. |
| **Abuse controls** | Per-IP, per-account and per-device rate limits; progressive delays; CAPTCHA hook; disposable-email and credential-stuffing detection; email enumeration protection (uniform responses). |
| **Hooks** | Sandboxed function hooks with strict timeouts (e.g., 2 s) at: before-signup, custom-claims, after-login, send-email. Failure policy configurable (fail open/closed). |
| **Storage** | Per-project auth schema in the project database (users, identities, sessions, refresh_tokens, mfa_factors, audit). Keeps data portable and backed up with the project. |
| **Scale** | Login storms are CPU-bound by hashing; isolate hashing in a bounded worker pool with queue-based back-pressure so API latency is unaffected. |

### 10.6 Realtime service

- **Change feed:** one logical replication slot per active project (pgoutput) read by a Rust consumer. Slot lag is monitored; max_slot_wal_keep_size prevents disk exhaustion; inactive projects drop the slot and resume by snapshot token when re-subscribed.
- **Fan-out:** decoded changes are routed to per-table topics; subscribers join topics with filters. Topic state is sharded by project hash; nodes exchange events through the event bus where a project spans nodes.
- **Authorisation (hard problem):** filtering by RLS per event per subscriber is expensive. Strategy: (1) group subscribers by identical claims/role; (2) evaluate row visibility once per group by running a bounded `SELECT 1 FROM table WHERE pk = $1` under that role in a pooled connection, batching events; (3) cache decisions briefly with invalidation on policy change; (4) tables flagged “public-read” bypass checks. Column filtering applies the subscriber’s column privileges.
- **Broadcast and presence:** in-memory channels with per-channel authorisation rules compiled from policies; presence state is a CRDT (last-writer-wins per key) with heartbeat expiry; cross-node sync through the event bus.
- **Back-pressure:** bounded per-connection queue (e.g., 1–4 MB); policy on overflow: coalesce, drop oldest with a gap marker, or disconnect with reconnect token. Memory per connection is a tracked SLO.
- **Semantics (published):** database changes: at-least-once, ordered per table per project by LSN within a connection, resumable inside a replay window; broadcast: best-effort, ordered per sender per channel; presence: eventually consistent.
- **Efficiency levers:** per-connection state in a few KB; shared immutable payload buffers across subscribers; batching syscalls; binary framing option; idle connections cost near zero CPU.

### 10.7 Storage service

- **Metadata:** `storage.buckets` and `storage.objects` tables in the project database; policies on these tables decide access (same RLS model as data).
- **Data path:** authenticated API issues short-lived presigned or HMAC-signed URLs for direct transfer to the object store (large files bypass our servers); small files may stream through the API. Resumable uploads through the open tus protocol and S3 multipart.
- **Signed URL:** token contains project, bucket, path, operation, expiry, optional IP/content-type constraints, signed with a per-project key; validated at gateway or edge worker.
- **Isolation:** object keys prefixed by project ID; per-project credentials or key-prefix policies; no listing across prefixes; deletion marker for Time Machine.
- **Transformations:** libvips-class worker in a sandbox with CPU/memory/time limits; cache outputs by (object version, parameters); metered.
- **Security:** MIME allow-list and sniffing, size limits, optional malware scanning, Content-Disposition defaults, separate cookieless domain for user content to prevent XSS.
- **Cost levers:** egress dominates; use CDN caching with immutable URLs, region-aware object storage, and show egress cost in Studio; consider storage providers with low or zero egress fees.

### 10.8 Functions runtime

| Tier | Technology | Isolation | Cold start (target) | Use |
|------|------------|-----------|---------------------|-----|
| **1 Isolate** | V8 isolates with Deno-compatible APIs (TS/JS) | V8 sandbox + per-isolate memory/CPU/time limits; no host FS; egress via policy proxy | ≤ 100 ms | HTTP handlers, hooks, webhooks, light jobs |
| **2 MicroVM** | Firecracker/gVisor-class sandbox running OCI image | Hardware virtualisation or user-space kernel; per-VM limits | ≤ 1 s with snapshots | Any language, native deps, heavier tasks (paid) |
| **3 WASM** | Wasmtime-class component model | Capability-based; deterministic limits (fuel) | ≤ 10 ms | Plugins, auth hooks, transforms |

- **Control:** a function manager (Rust) schedules invocations to warm workers, injects secrets decrypted just-in-time, enforces timeouts and concurrency, and streams logs and traces.
- **Build:** source uploaded through CLI/Git; bundled in a sandboxed builder; artefact checksummed and linked to source revision; immutable versions with traffic splitting and instant rollback.
- **Network egress:** default allow-list per project; metadata/IP-range blocks (cloud metadata endpoints, private ranges) always on; DNS rebinding protection.
- **Per-request identity:** the user’s JWT or a scoped service identity is passed so functions can call the Data API with RLS enforced; the privileged key is injected only when explicitly granted.
- **Efficiency:** shared V8 isolates per tenant with snapshotting of the base heap; warm pool sizing by observed demand; scale to zero for unused functions.

### 10.9 Jobs, cron, webhooks and workflows

**Queue claim**

```sql
-- Per-project queue (conceptual)
CREATE TABLE jobs.queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue text NOT NULL, payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'ready',          -- ready|leased|done|failed|dead
  run_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0, max_attempts int NOT NULL DEFAULT 5,
  lease_until timestamptz, idempotency_key text UNIQUE,
  priority int NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now()
);
CREATE INDEX ON jobs.queue (queue, priority DESC, run_at) WHERE state = 'ready';
-- Claim batch (workers):
UPDATE jobs.queue SET state='leased', attempts=attempts+1, lease_until=now()+interval '60 seconds'
WHERE id IN (SELECT id FROM jobs.queue WHERE state='ready' AND run_at<=now() AND queue=$1
             ORDER BY priority DESC, run_at FOR UPDATE SKIP LOCKED LIMIT $2) RETURNING *;
```

- **Outbox:** application writes an event row in the same transaction as business data; a relay publishes to the bus and marks sent; consumers deduplicate by event ID (at-least-once, effectively-once with idempotency).
- **Cron:** a scheduler service reads schedules (timezone-aware, DST-safe using the IANA database), enqueues jobs with a unique (schedule, fire-time) key to prevent duplicates; missed-run policy configurable: skip, run-once, catch-up with cap.
- **Webhooks (outbound):** signed with per-endpoint secret (HMAC-SHA-256 with timestamp), exponential backoff with jitter, delivery log, manual replay, circuit breaker per endpoint.
- **Workflows:** state machine persisted as an append-only event history in Postgres; workers replay history to resume after crashes; timers and external events wake workflows; step handlers are functions with idempotency keys. Studio renders a graph with run history.
- **Scaling:** partition queues by hash for very hot projects; promote to Tier D; backpressure via concurrency keys.

### 10.10 Metering, caps and billing

| Stage | Design | Failure behaviour |
|-------|--------|-------------------|
| **Emit** | Gateway and services emit usage events (project, meter, quantity, time, request ID, source) to a bounded local buffer then the bus. | Buffer overflow drops lowest-priority detail but never drops billing meters (disk spill). |
| **Aggregate** | Stream aggregator sums per project per meter per minute into ClickHouse and Valkey counters. | Replayable from bus; idempotent by event ID. |
| **Enforce** | Cap service compares counters with plan limits and customer caps; pushes state (OK, WARN, THROTTLE, READ_ONLY, SUSPEND_FEATURE) to gateways. | Stale state defaults to conservative limit after TTL. |
| **Bill** | Daily rating job prices usage according to plan, writes invoice lines, syncs to the payment provider. | Reconciliation against provider/cloud invoices; variance alerts. |
| **Explain** | Studio shows meter, driver, endpoint, and forecast; cost per request class. | n/a |

Meters (initial): database compute-seconds or tier hours, database storage, egress GB, storage GB-month, realtime messages and peak connections, function invocations and GB-seconds, auth monthly active users, email/SMS segments, AI tokens, search/embedding operations.

### 10.11 Observability and diagnosis

- **Correlation:** W3C Trace Context accepted and generated at the gateway; trace ID is returned in a response header, propagated into SQL via `set_config('request.id')` and `application_name`, so slow-query logs map to requests.
- **Storage:** OpenTelemetry collectors; tail-based sampling keeps all errors and slow traces; logs and spans in ClickHouse with per-project retention; metrics in a Prometheus-compatible store.
- **Studio:** request explorer (filter by status, route, user, key), waterfall trace across gateway → auth → data API → SQL → function, advisors for performance and security, SLO and alert templates.
- **Explain-this-error:** deterministic rules first (known error catalogue); AI explanation only with cited evidence (ER-DX-003, ER-AI-002).
- **Privacy:** redact tokens, passwords and PII patterns at the collector; payload logging is opt-in and time-limited.

### 10.12 Hibernation, branching and scale-to-zero

- **Tier S hibernation is nearly free:** there is no per-project process. The “wake” is loading the signed project config into the cache and opening a pooled connection (hundreds of milliseconds). Idle cost is storage only.
- **Tier D hibernation:** stop the Postgres pod after an idle period, retain the persistent volume, start on first request through a wake-proxy that holds the request (with a bounded wait) until Postgres is ready. Warm pools of pre-initialised Postgres images reduce wake time.
- **Branching:** Tier D branches use copy-on-write volume snapshots (filesystem or cloud volume snapshots). Tier S branches are logical (schema plus optional sampled/anonymised data) because shared-cluster CoW is not available. A branch can be promoted to D to get full-data cloning.
- **Preview environments:** branch + functions + storage namespace + URL; automatically expire; cost-capped; production secrets are never copied.
- **Long-term option (ADR-004):** storage/compute-separated Postgres (page server + WAL service) would give instant branches and true scale-to-zero for all tiers. Evaluate adopting an open-source implementation versus building; high complexity, high payoff, decision at Phase 3.

### 10.13 Simple Mode and AI planning engine

The engine converts intent into a **typed App Plan** rather than free-form SQL. A deterministic compiler turns the plan into migrations and policies, which reduces hallucination and makes validation possible.

**App Plan (excerpt)**

```json
{ "plan_version": 1,
  "entities": [
    { "name": "orders", "label": "Orders", "owner_field": "customer_id",
      "fields": [ {"name":"item","type":"text","required":true},
                  {"name":"quantity","type":"int","min":1},
                  {"name":"status","type":"choice","options":["new","paid","shipped"]} ] } ],
  "rules": [ {"entity":"orders","who":"owner","can":["read","create"]},
             {"entity":"orders","who":"role:staff","can":["read","update"]} ],
  "automations": [ {"on":"orders.created","do":"email","template":"order_received"} ],
  "samples": 20, "features": ["auth.email","storage.images"] }
```

| Pipeline stage | What happens | Safety property |
|----------------|--------------|-----------------|
| **1 Understand** | LLM maps free text to a plan using a constrained schema (structured output), asking clarifying questions when ambiguous. | Output must validate against plan JSON Schema; no raw SQL accepted from the model. |
| **2 Compile** | Deterministic compiler emits SQL migrations, RLS policies, storage rules, sample data, admin config. | Templates are reviewed and tested; same plan always yields same SQL. |
| **3 Validate** | Parse and lint, dry-run on a throwaway branch, run generated policy tests, estimate cost, compute Safety Score. | No plan reaches the user unvalidated. |
| **4 Explain** | Plain-language summary (who can see what, what it costs, what can be undone) plus technical diff behind a toggle. | Human must understand before approving. |
| **5 Approve and apply** | Human approval; restore point created; apply through the normal migration pipeline; audit entry. | ER-SF-005 / ER-AI-003 enforced; agents cannot self-approve. |
| **6 Learn** | Anonymised, opt-in feedback of accepted/rejected plans feeds evaluation sets (not model training on customer data by default). | Privacy requirements in Section 13. |

### 10.14 Policy engine, linter and simulator

- **Parsing:** use a real Postgres parser (libpg_query-class bindings) so lint rules operate on the actual syntax tree, not regexes.
- **Static rules (initial set):** RLS disabled on an exposed table; policy without WITH CHECK on write; policy referencing user-editable claims; `USING (true)` on non-public tables; SECURITY DEFINER without pinned search_path; grants to PUBLIC/anon on sensitive columns; missing index on columns used in policies; per-row function calls in policies that are not wrapped for planner caching; public bucket without explicit flag.
- **Simulator:** executes in a transaction on a branch or a rollback-only transaction: sets role and claims, runs the operation, returns allowed rows and the policy responsible (using EXPLAIN and policy introspection), then rolls back. Because it runs the real engine, results equal production behaviour.
- **Generated tests:** for each table and policy, produce owner/non-owner/anonymous/staff cases using generated fixtures; run in local and CI; fail deploy on regression.
- **Access-widening diff:** compare before/after effective access matrix (role × table × operation) and require approval if any cell widens.

### 10.15 Backups, PITR and Time Machine

- **Continuous archive:** WAL archiving to an isolated object-store bucket with a separate credential boundary; periodic base backups; backup tools of the pgBackRest/WAL-G class with integrity verification.
- **Restore:** PITR restores to a new instance (never overwrite blindly), verifies, then cut-over or selective merge. Automated restore drills run weekly on a sample and monthly full for Tier D/E; results are reported (ER-SF-006).
- **Row/table recovery:** restore to a temporary branch at time T, compute the diff by primary key against live data, show a preview, apply the selected rows through a transaction (FR-TM-002, FR-TM-006).
- **Row history (opt-in per table):** trigger-based or logical-decoding-based append-only history in a separate schema with compaction and retention caps; respects RLS/masking when read.
- **Trash:** soft-delete views and tombstones for Studio-initiated deletes and storage objects; retention-based purge job.
- **Deletion vs backups:** deletion removes live data immediately and backups after the published retention window; customer documentation states the residual window (NFR-PRI-001).

### 10.16 Security services

- **Secrets:** envelope encryption: per-tenant data keys wrapped by a KMS master key; secrets decrypted only in memory on the node running the invocation; rotation with versioned secrets.
- **Admin access:** just-in-time privileged access with approval and expiry; session recording for production database access; separate break-glass procedure.
- **Network:** default-deny network policies; service-to-service mTLS; private links for Tier E; per-project IP allow-lists.
- **Supply chain:** pinned dependencies, SBOM generation, signed images, provenance attestations, reproducible builds where feasible, scheduled dependency and image scans.
- **Abuse:** automated detection of crypto-mining, spam relay, phishing and bulk-scraping workloads; graduated enforcement (alert, throttle, suspend) with human review and appeal.

---

## 11. Data model, API contracts and developer interfaces

### 11.1 Core platform entities

| Entity | Key fields / concepts | Notes |
|--------|-----------------------|-------|
| **Organization** | organization_id, name, plan, billing profile, policy, default region | Top-level customer boundary. |
| **Membership** | organization_id, user_id, role, status, invited_by, expires_at | Authorisation and audit context. |
| **Project** | project_id, ref, organization_id, region, tier, plan, lifecycle state, cap policy | Stable identity; ref is the public subdomain. |
| **Environment** | environment_id, project_id, type, config version | Local/preview/staging/production mapping. |
| **Resource** | resource_id, project_id, type, desired state, observed state, generation | Reconciled by the operator. |
| **Deployment** | deployment_id, project_id, source revision, artefact checksum, status | Immutable release history. |
| **Migration** | migration_id, project_id, checksum, order, execution state, risk report | Version-controlled schema evolution. |
| **Secret reference** | secret_id, project_id, name, version, policy | Values never in metadata. |
| **Usage event** | event_id, project_id, meter, quantity, timestamp, source, request_id | Append-only metering. |
| **Audit event** | event_id, actor (human/agent/system), delegator, action, target, time, outcome, diff_ref | Signed, controlled retention. |
| **Job / workflow** | job_id, project_id, state, attempt, idempotency key, history | Durable execution. |
| **Change request (new)** | cr_id, project_id, author (human/agent), diff, risk report, approvals, restore point | Approval gate for production changes. |
| **Cap policy (new)** | scope, meter, soft/hard thresholds, action, notify targets | Spend control. |
| **Template (new)** | template_id, version, signature, plan, tests, review status | Gallery and marketplace. |
| **Restore point (new)** | restore_point_id, project_id, time, kind, verified, size | Time Machine. |

### 11.2 Control-plane schema (excerpt)

```sql
CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  plan text NOT NULL DEFAULT 'free', created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  ref text NOT NULL UNIQUE CHECK (ref ~ '^[a-z0-9]{20}$'),
  region text NOT NULL, tier text NOT NULL CHECK (tier IN ('S','D','E')),
  lifecycle text NOT NULL DEFAULT 'provisioning',
  desired jsonb NOT NULL, observed jsonb NOT NULL DEFAULT '{}', generation bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE operations (            -- durable, idempotent state machine log
  id uuid PRIMARY KEY, project_id uuid REFERENCES projects(id), kind text NOT NULL,
  idempotency_key text, state text NOT NULL, step int NOT NULL DEFAULT 0,
  error jsonb, created_at timestamptz DEFAULT now(), UNIQUE (project_id, idempotency_key));

CREATE TABLE cap_policies (
  id uuid PRIMARY KEY, scope text NOT NULL, scope_id uuid NOT NULL, meter text NOT NULL,
  soft_limit numeric, hard_limit numeric NOT NULL,
  action text NOT NULL CHECK (action IN ('throttle','read_only','suspend_feature','notify_only')));

CREATE TABLE change_requests (
  id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects(id),
  author_kind text NOT NULL CHECK (author_kind IN ('human','agent')), author_id uuid NOT NULL,
  diff jsonb NOT NULL, risk jsonb NOT NULL, restore_point_id uuid,
  state text NOT NULL DEFAULT 'open', approved_by uuid, applied_at timestamptz);
```

### 11.3 Per-project database layout

| Schema / role | Purpose | Notes |
|---------------|---------|-------|
| **public** | Customer application tables, views, functions | Exposed to the Data API per allow-list. |
| **auth** | Users, identities, sessions, refresh tokens, MFA factors | Not exposed through the Data API; service role only. |
| **storage** | Buckets, objects metadata, upload sessions | RLS policies define object access. |
| **jobs** | Queue, schedules, workflow history, outbox | Service role only. |
| **kestrel_history / trash** | Row history and soft-deleted rows (opt-in) | RLS-aware access for Studio. |
| **roles** | anon, authenticated, service_role, kestrel_admin (no superuser) | Least privilege; role membership controlled; service_role bypasses RLS but is never exposed to browsers. |

### 11.4 Public API conventions

- Base URL pattern: `https://{ref}.{region}.api.example.com/{service}/v1/...`. Services: rest, graphql, auth, storage, realtime, functions, search, mail, kv.
- Keys (aligned with audited Supabase behaviour, Section 19.2): an opaque **publishable key** (browser-safe; maps to the anonymous or authenticated role and relies on RLS) and one or more opaque **secret keys** (server-only; service role with RLS bypass only when no user token is sent). Keys are not JWTs, are sent in an `apikey` header, are revocable, rotatable and optionally origin/IP-restricted; secrets are shown once.
- All responses include `x-request-id` and `traceparent`. Rate-limited responses return 429 with `retry-after` and a machine-readable reason (limit, cap, abuse).
- Pagination: keyset cursors by default; stable ordering required; page size caps; total counts optional and estimated.
- Versioning: URL major version; additive changes only within a major; deprecation notice ≥ 12 months for GA APIs (to be confirmed) with headers and Studio banners.
- Idempotency: `Idempotency-Key` header on POST/PATCH; 24 h replay window.

**Structured error format**

```http
HTTP/1.1 403 Forbidden
x-request-id: 01J9ZK3Q8W...   traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
{
  "error": {
    "code": "policy_denied",                      // stable machine-readable code
    "message": "You don't have permission to change this order.",   // plain language
    "detail": "Row-level policy 'orders_owner_update' rejected the update (WITH CHECK).",
    "hint": "Sign in as the order's owner, or ask an admin. Simulate: kestrel policy simulate ...",
    "docs": "https://docs.example.com/errors/policy_denied",
    "request_id": "01J9ZK3Q8W...",
    "retryable": false
  }
}
```

### 11.5 JWT claim contract

**Access token**

```json
{ "iss": "https://{ref}.auth.example.com", "aud": "authenticated", "sub": "uuid",
  "role": "authenticated", "aal": "aal1", "amr": [{"method":"password","timestamp":1760000000}],
  "session_id": "uuid", "exp": 1760003600, "iat": 1760000000,
  "app_metadata": { "plan": "pro", "tenant": "org_123" },   // server-controlled; usable in policies
  "user_metadata": { "display_name": "Dana" } }             // user-editable; NEVER use in policies
// Header: { "alg": "EdDSA", "kid": "2026-10-a", "typ": "JWT" }
```

### 11.6 Project configuration as code

```toml
# kestrel.toml  (committed to Git; secrets are references only)
[project]
name = "bakery-app"        region = "eu-west"        tier = "auto"

[limits]
monthly_cap_usd = 25       action_on_cap = "read_only"       alerts = [50, 80, 100]

[api]
exposed_schemas = ["public"]   max_rows = 1000   max_embed_depth = 3   graphql = false

[auth]
providers = ["email", "google"]   mfa = "optional"   passkeys = true   jwt_alg = "EdDSA"

[storage.buckets.photos]
public = false   max_size_mb = 10   allowed_types = ["image/jpeg","image/png","image/webp"]

[functions.send-receipt]
runtime = "isolate"   timeout_s = 10   memory_mb = 128   secrets = ["EMAIL_API_KEY"]   egress = ["api.mail.example.com"]

[approvals]
production_migrations = "required"   destructive = "two-person"   ai_changes = "required"
```

### 11.7 CLI surface (initial)

| Command | Purpose |
|---------|---------|
| `kestrel init / login / link` | Create/link a project; authenticate with device flow; no secrets in shell history. |
| `kestrel dev` | Start the local stack (≤ 5 s warm), seed data, hot reload for functions and policies, local email inbox. |
| `kestrel db diff \| push \| pull \| reset \| lint \| advise` | Migration diff, risk report, deploy, drift pull, reset local, policy/perf linting. |
| `kestrel policy simulate \| test \| explain` | Run the simulator, generated policy tests, explain a decision. |
| `kestrel types gen` | Generate types for TS, Python, Swift, Kotlin, Dart. |
| `kestrel functions new \| serve \| deploy \| logs` | Function lifecycle. |
| `kestrel branch create \| list \| merge \| delete` | Branches and previews. |
| `kestrel restore plan \| apply --at <time> [--table t]` | Time Machine with preview. |
| `kestrel cost estimate \| diff` | Cost estimation for current config and for a change. |
| `kestrel export \| import \| migrate-from supabase\|firebase` | Portability and importers. |
| `kestrel mcp serve` | Local MCP server for AI assistants, scoped and read-only by default. |

### 11.8 Event envelope

```json
{ "id": "evt_01J9...", "type": "db.row.updated", "project": "ref", "time": "2026-10-12T10:15:00Z",
  "source": "realtime|jobs|storage|auth|billing", "lsn": "0/16B3748", "trace_id": "4bf92f35...",
  "subject": "public.orders:123", "data": { "old": {...}, "new": {...} }, "schema_version": 1 }
```

### 11.9 Monorepo layout

```
kestrel/
  crates/                      # Rust workspace (cargo, nextest)
    gateway/  data-api/  auth/  realtime/  storage/  functions-manager/
    policy-engine/  metering/  operator/  pooler/  cli/  local-stack/  common/
  services/
    control-plane/             # TypeScript (Fastify/Hono), OpenAPI-first
    ai-planner/                # plan DSL, compiler, validators, evals
  apps/
    studio/                    # React + TypeScript dashboard
    docs/                      # docs site
  packages/
    sdk-js/  sdk-python/  sdk-swift/  sdk-kotlin/  sdk-dart/   # generated + hand-tuned
    schemas/                   # shared JSON Schema / OpenAPI / plan DSL
    templates/                 # versioned, signed starter templates
  infra/
    tofu/  helm/  argo/  dashboards/  runbooks/
  tests/
    isolation/  contract/  chaos/  load/  e2e/     # blocking suites
  docs/adr/                    # architecture decision records
```

---

## 12. Non-functional requirements and performance budgets

Targets are initial design objectives. They must be validated with representative workloads and must not be advertised as achieved until measured.

### 12.1 Quality attributes

| Category | ID | Requirement / target | Verification | Δ |
|----------|----|----------------------|--------------|---|
| **Availability** | NFR-AVL-001 | Initial managed API target 99.9% monthly for the defined service boundary, documented exclusions only. Dedicated tier target 99.95% (hypothesis). | Synthetic monitoring; monthly SLI report. | REV |
| **Latency** | NFR-PER-001 | Small healthy regional workload: p95 gateway overhead ≤ 50 ms excluding DB execution and network distance (contract). Internal engineering budget in 12.2. | Load test with documented topology. | REV |
| **Scalability** | NFR-SCL-001 | Stateless services scale horizontally; stateful services have documented capacity limits and scaling procedure. | Load tests; capacity review. | |
| **Isolation** | NFR-SEC-001 | No cross-tenant data access under the defined threat model. | Isolation suite and independent review. | |
| **Security** | NFR-SEC-002 | Encrypt in transit (TLS 1.2+, 1.3 preferred) and sensitive data at rest with approved algorithms and managed keys. | Config inspection; security tests. | REV |
| **Security** | NFR-SEC-003 | Privileged actions use least privilege, strong authentication (MFA/hardware keys), and audit logging. | Access review; audit tests. | |
| **Privacy** | NFR-PRI-001 | Data collection, retention, residency, deletion and subprocessors documented and verifiable. | Privacy review; deletion tests. | |
| **Recovery** | NFR-REC-001 | Every plan states RPO/RTO. Proposed managed target RPO ≤ 15 min (PITR tiers: ≤ 5 min), RTO ≤ 4 h (Tier D/E: ≤ 1 h) where architecture supports it. | Scheduled restore/failover drills. | REV |
| **Durability** | NFR-DUR-001 | A successful durable-write response corresponds to the defined persistence guarantee (synchronous commit to durable storage; replicated per tier). | Crash and failover tests. | |
| **Observability** | NFR-OBS-001 | All requests carry a correlation ID; W3C trace propagation end-to-end where supported. | Integration tests; trace review. | |
| **Usability** | NFR-USE-001 | New developer completes protected CRUD in ≤ 15 min; non-technical user completes Describe-your-app in ≤ 20 min (usability tests). | Observed user tests. | REV |
| **Accessibility** | NFR-ACC-001 | Studio conforms to WCAG 2.2 AA for supported workflows, keyboard-complete, screen-reader tested. | Automated and manual audit. | |
| **Portability** | NFR-POR-001 | Schema, migrations, data, object metadata and objects exportable in documented formats; round-trip tested. | Export/import acceptance test. | REV |
| **Maintainability** | NFR-MNT-001 | Every service has owner, runbook, SLO, dependency list, health check, upgrade strategy. | Release readiness checklist. | |
| **Compatibility** | NFR-CMP-001 | Supported browsers, OSs, runtimes, Postgres and SDK versions documented and in CI matrix. | CI matrix. | |
| **Cost** | NFR-CST-001 | Meters reconcile with infrastructure usage within a published tolerance (initial ±2%). | Metering reconciliation test. | REV |
| **Resilience** | NFR-RES-001 | Transient dependencies have bounded retries, timeouts and circuit breaking. | Fault-injection tests. | |
| **Upgradeability** | NFR-UPG-001 | Staged rollouts with health-based abort; tenant-cohort canaries. | Canary/rollback exercise. | |
| **Efficiency (new)** | NFR-EFF-001 | Publish and track memory per idle project, memory per realtime connection, CPU-ms per 1k REST requests, and cost per 1M requests; regressions > 10% block release. | Continuous benchmark in CI. | NEW |
| **Startup (new)** | NFR-EFF-002 | Stateless service start ≤ 1 s to ready; CLI cold start ≤ 100 ms; local stack per FR-DX-020. | Startup benchmarks. | NEW |
| **Fairness (new)** | NFR-FAIR-001 | No single tenant may degrade another tenant’s p95 by more than a defined bound under abuse tests. | Noisy-neighbour tests. | NEW |
| **Data safety (new)** | NFR-SAFE-001 | No hard-delete of customer data without an approved restore point or explicit irreversible confirmation. | Lifecycle tests. | NEW |
| **Sustainability (new)** | NFR-GRN-001 | Report energy/carbon estimate per project where provider data permits; prefer low-carbon regions on request. | Report accuracy review. | NEW |

### 12.2 Engineering performance budgets (hypotheses to benchmark)

| Path / metric | Budget | Notes |
|---------------|--------|-------|
| Gateway overhead (routing, JWT verify, limits, metering) | p95 ≤ 3 ms, p99 ≤ 8 ms same-zone | Asymmetric JWT verification is cached per key; hot path allocation-free. |
| Data API planning and serialisation | p95 ≤ 3 ms for cached plans; ≤ 15 ms cold plan | Excludes Postgres execution time. |
| Pooler checkout | p95 ≤ 1 ms | Transaction-mode pooling; warm connections. |
| End-to-end overhead budget | ≤ 50 ms p95 (contract), ≤ 15 ms internal target | Measured excluding database execution and client network. |
| Auth: password login | p95 ≤ 400 ms (dominated by hashing cost) | Hash cost is a security setting, not a performance defect. |
| Auth: token verify / refresh | p95 ≤ 5 ms / ≤ 30 ms | Refresh requires DB write. |
| Realtime fan-out | p95 ≤ 150 ms commit-to-client within region for typical channels | Excludes RLS-heavy filtered subscriptions (documented separately). |
| Realtime density | ≥ 100k idle connections per 8 vCPU / 16 GB node; ≤ 20 KB per idle connection | Hypothesis; defines whether Rust rewrite is warranted (ADR-007). |
| Storage metadata ops | p95 ≤ 30 ms; signed URL generation ≤ 5 ms | Object transfer excluded. |
| Function cold start | Isolate ≤ 100 ms; microVM ≤ 1 s | With snapshot and warm pools. |
| Idle project memory (Tier S) | ≤ a few MB of cache; no dedicated process | Cache entries evicted LRU. |
| Provisioning | p95 ≤ 60 s (Tier S), seconds with pre-warmed pool | See 10.2. |
| Hibernation wake | Tier S ≤ 500 ms; Tier D ≤ 2 s (p95) | Wake-proxy holds request. |
| Control-plane API | p95 ≤ 300 ms reads, ≤ 1 s writes | Excludes asynchronous provisioning. |

### 12.3 Performance testing assumptions

- Benchmarks state request mix, payload size, region, network conditions, database size, indexes, concurrency and cache state.
- Targets are separate for control plane, API, database queries, realtime, object transfer and functions.
- No performance claim omits whether database execution and client network latency are included.
- Continuous benchmark job runs on dedicated hardware per commit to main and publishes trend charts; budgets are enforced as CI gates (NFR-EFF-001).

---

## 13. Security and privacy requirements

### 13.1 Threat model

| Threat | Required controls |
|--------|-------------------|
| **Cross-tenant data exposure** | Project context validation, per-project credentials/roles, RLS tests, service-level authorisation, tenant-bound object paths, isolation test suite, kill-switch and tenant freeze. |
| **Privilege escalation** | Server-side RBAC, least privilege, MFA/hardware keys for privileged accounts, protected admin APIs, just-in-time access. |
| **Credential leakage** | Secret manager, redaction, key rotation, scanning of frontend bundles, repos and logs, secret-scanning on push, leaked-key auto-revocation (provider programs). |
| **Malicious function code** | Isolates/microVMs, resource limits, restricted egress, host isolation, patched runtimes, no access to metadata endpoints. |
| **SSRF and egress abuse (new)** | Block private/link-local/metadata ranges, DNS pinning, egress proxy with allow-lists and logging. |
| **API abuse / DoS** | Rate limits, quotas, bounded queues, request-size limits, anomaly detection, adaptive shedding, spend caps. |
| **SQL injection / unsafe dynamic SQL** | Bound parameters, identifiers only from schema cache, least-privilege roles, fuzzing of parser. |
| **JWT and session attacks (new)** | Algorithm allow-list, key-ID pinning, short expiry, refresh rotation with reuse detection, audience/issuer checks, clock-skew limits. |
| **Account takeover (new)** | Credential-stuffing detection, MFA/passkeys, verified-email linking, device/session management, breached-password checks. |
| **Replication/realtime DoS (new)** | Slot lag limits, WAL retention caps, connection and subscription quotas, bounded buffers. |
| **Noisy neighbour (new)** | Per-DB limits, admission control, statement timeouts, automatic tenant promotion/migration. |
| **Supply-chain compromise** | Dependency scanning, pinned/reviewed builds, SBOM, signed artefacts and provenance, delayed adoption of brand-new releases. |
| **Backup compromise** | Separate access boundary, encryption, immutable retention, restore tests. |
| **AI data leakage / unsafe changes / prompt injection** | Redaction, minimised context, opt-out, audit, human approval, treat data as untrusted, injection red-team suite. |
| **Billing fraud and abuse (new)** | Card verification, abuse scoring, mining/spam detection, caps, staged limits for new accounts. |
| **Webhook spoofing (new)** | Signature verification, timestamp tolerance, replay protection. |
| **Subdomain/custom-domain takeover (new)** | DNS validation, certificate automation, removal workflows, dangling-record detection. |
| **Insider misuse** | Just-in-time access, separation of duties, session recording, audit review. |

### 13.2 Security acceptance criteria

- No browser-delivered bundle contains database passwords, signing keys or privileged credentials (automated bundle scan in templates and docs examples).
- Cross-project API, database, storage, realtime, function, search, KV and AI-gateway access tests fail closed.
- All privileged operations require explicit authorisation and generate an audit event; audit logs are tamper-evident.
- Authorisation is tested for anonymous, authenticated, owner, non-owner, staff and privileged roles, positive and negative.
- Secrets and personal data are redacted from logs unless an explicitly reviewed diagnostic requires controlled access.
- Incident response covers containment, credential rotation, customer communication, evidence preservation and recovery; exercised twice a year.
- Independent penetration test before Tier S public launch and annually after; bug-bounty programme before general availability.

### 13.3 Privacy and data lifecycle

- Publish data categories, purposes, retention, subprocessors and region behaviour; sign DPAs; honour data-subject requests.
- Provide project export and deletion with clear completion status (FR-IM-002, FR-OP-006).
- Define backup retention separately from live deletion and disclose the residual window.
- Internal access to customer content is least-privilege, time-boxed and logged; customers can view access logs.
- Customer content is not used for model training by default; optional processing requires explicit policy and disclosure.
- AI calls minimise and redact context; region and provider are visible; AI features can be disabled per project/organisation.

### 13.4 Compliance roadmap (plan, not claims)

| Stage | Target | Notes |
|-------|--------|-------|
| **Day 1** | GDPR-ready practices: DPA, subprocessor list, DSR tooling, breach process | No certification claim. |
| **Months 6–9** | Security policies, vendor reviews, access reviews; select auditor | Prerequisite for SOC 2. |
| **Months 9–12** | SOC 2 Type I readiness and audit | Type II requires an observation period. |
| **Months 12–18** | SOC 2 Type II; ISO 27001 scoping; HIPAA-eligible configuration with BAA (enterprise); PCI SAQ-A via hosted payments | Dependent on customer demand. |
| **Later** | Regional programmes (e.g., EU sovereign, FedRAMP-class) via Tier E / BYO-cloud | Partner-led. |

---

## 14. Operations, reliability and cost engineering

### 14.1 Operational readiness

- Every production service has an owner, runbook, health check, dependency map, dashboard, alert policy and upgrade procedure.
- Alerts are actionable and tied to symptoms/SLOs; noisy low-level alerts are ticketed, not paged.
- Severity levels, on-call rotation, escalation, communication templates and post-incident reviews are documented; public status page with per-region and per-service status.
- Control-plane changes are staged and must not interrupt healthy data-plane traffic.
- Capacity planning tracks DB connections, replication lag, object bandwidth, realtime sockets, queue depth, function concurrency, WAL volume and disk growth.
- Fleet upgrades roll out by tenant cohort (internal → free → paid → enterprise) with automatic abort on error-budget burn.

### 14.2 Backup and disaster recovery

| Requirement | Specification |
|-------------|---------------|
| **Backup types** | Automated base backups, continuous WAL/PITR, object-store versioning policy, control-plane DB backups. |
| **Isolation** | Backup credentials and storage separated from production write credentials; cross-account/region copy for Tier D/E. |
| **Validation** | Automated integrity checks; weekly sampled restore; monthly full restore into an isolated environment with report. |
| **RPO/RTO** | Per tier, published before purchase, measured in drills. |
| **Failover** | Documented detection, decision authority, promotion, endpoint update, data-consistency checks; automatic within a region for Tier D HA. |
| **Regional disaster** | Cross-region backup restore runbook (RTO measured); active region failover is out of scope for Phase 1–3. |
| **Customer communication** | Expose backup freshness, restore options, incident state, known limitations. |
| **Deletion** | Document interaction of deletion with backup retention, legal obligations and purge. |

### 14.3 Failure handling

- Bounded retries with jitter; never retry non-idempotent actions blindly.
- Circuit breakers on failing dependencies; degrade gracefully (serve cached config; read-only mode).
- Expose degraded states honestly rather than showing “healthy”.
- Queue consumers recover from crashes without losing claimed jobs; leases expire and requeue.
- Game days for: region outage, DB failover, storage outage, queue backlog, secret-provider failure, cap-service outage, DNS/CDN failure, bad deploy.

### 14.4 Unit economics and FinOps (illustrative model)

> **Assumptions**  
> All figures below are **illustrative**, using rounded public cloud list-price magnitudes: general-purpose compute ≈ $0.04 per vCPU-hour and ≈ $0.005 per GB-RAM-hour, block storage ≈ $0.10 per GB-month, object storage ≈ $0.023 per GB-month, internet egress ≈ $0.05–0.09 per GB on major clouds (near zero on some providers). Replace with negotiated and current prices before any decision.

| Scenario | Calculation | Result (illustrative) |
|----------|-------------|-----------------------|
| **Tier S shared Postgres node** | 8 vCPU + 64 GB RAM = (8×0.04 + 64×0.005) × 730 h ≈ $467; 1 TB block ≈ $100; ×2 for HA replica | ≈ $1,130 / month per node pair |
| **Tier S per-project infra cost** | $1,130 ÷ 2,000 mostly idle projects per node pair (assumed) + $0.10 shared stateless/telemetry overhead | ≈ $0.67 / project / month |
| **Free-tier budget guardrail** | Target ≤ $1.00 per active free project per month; excess triggers throttling or upgrade prompt | Enforced by caps and density |
| **Tier D small project** | 2 vCPU + 4 GB = (2×0.04 + 4×0.005) × 730 ≈ $73; 20 GB volume ≈ $2; HA ×2 ≈ $150; overhead $15 | ≈ $165 / month; price to reach ≥ 70% gross margin |
| **Egress example** | 1 TB/month served: major cloud ≈ $50–90; low-egress object provider + CDN ≈ near zero to low | Largest hidden cost for storage-heavy apps |
| **Realtime density effect** | At 100k connections/node vs 10k/node, node count falls 10× (if CPU permits) | Why connection memory is a tracked SLO |

**Ranked cost levers** (largest first, for a typical BaaS): (1) tenant density and idle cost; (2) database compute right-sizing and pooling; (3) egress and CDN strategy; (4) storage tiering and backup retention; (5) observability data volume (sampling, retention, columnar compression); (6) AI token spend (caching, small models, caps); (7) language/runtime efficiency. Note that choosing Rust mainly improves levers (1), (3–realtime/gateway CPU) and (5), and rarely dominates the bill by itself; architecture and pricing design matter more than language.

**FinOps requirements**

- Cost per project, per tier, per meter and per feature is computed daily and compared with revenue; negative-margin cohorts trigger investigation.
- Cloud commitments (reserved/savings plans) are sized only after 90 days of stable baseline.
- Every new feature has a documented cost model and meter before launch (Definition of Done).
- Abuse and idle-project reclamation policies are published and fair (FR-HB-003).

---

## 15. Testing and acceptance strategy

| Test level | Coverage | Release gate |
|------------|----------|--------------|
| **Unit** | Policy compiler, config validation, state machines, quota/cap maths, SDK serialisation, planner | Required in CI; coverage trends tracked. |
| **Property and fuzz (new)** | Query parser, JWT parser, multipart/tus, SQL linter, App Plan compiler; sanitizer builds for Rust | Continuous fuzzing; crashes block release. |
| **API contract** | Schemas, errors, auth, pagination, idempotency, version compatibility, OpenAPI conformance | Required for all public API changes. |
| **Integration** | Database, auth, storage, realtime, functions, jobs, provider adapters (with fakes and sandboxes) | Required before merge/release. |
| **Tenant isolation** | Cross-project access on every subsystem, every tier; malicious-function suite; replication and search leakage | Blocking gate; zero known failures. |
| **Policy corpus (new)** | Seeded misconfigurations, access-widening diffs, linter true/false-positive corpus, simulator equals execution | Required for policy-engine changes. |
| **Security** | SAST, dependency/secret/container scans, DAST, threat-based tests, independent pen test | Blocking for critical/high findings. |
| **Migration** | Fresh install, upgrade from supported versions, drift, destructive-migration warnings, large-table fixtures | Required before database release. |
| **Performance / load** | Budgets in 12.2; burst, soak (24–72 h), connection storms, queue backlog, noisy neighbour | Required for capacity-affecting changes; CI trend gates. |
| **Resilience / chaos** | Worker restart, dependency outage, network partition, failover, retry storms, clock skew | Required for production readiness. |
| **Backup/restore drills** | Integrity, RTO/RPO, config reconstruction, row-level restore accuracy | Required before production tier claims. |
| **Cost/metering (new)** | Meter reconciliation, cap enforcement under load, overshoot bound, estimate accuracy | Blocking for billing changes. |
| **AI evaluation (new)** | Plan accuracy on benchmark prompts, policy-safety score, injection red-team, redaction/privacy, hallucination rate, cost per plan | Blocking for AI feature releases. |
| **Usability** | First project, error diagnosis, policy authoring, deployment, non-technical flows with real novices | Required for major DX releases. |
| **Accessibility and localisation** | WCAG 2.2 AA audit, RTL layout, translation completeness | Required for Studio releases. |
| **Compatibility** | SDKs, API versions, Postgres versions, deployment modes, browsers, OSs; local equals cloud parity suite | Required for compatibility claims. |

### 15.1 Release acceptance checklist

- All P0 requirements for the release implemented with passing, stored evidence.
- No unresolved critical security defects; high-risk exceptions have documented approval and compensating controls.
- Migrations and recovery procedures tested on a production-like environment.
- Metering, caps, quota behaviour, logs, metrics, alerts and customer-visible status verified.
- Runbooks, API docs, SDK release notes and known limitations published.
- Parity register updated with evidence and explicit gaps; feature matrix per deployment mode updated.
- Cost model and performance budgets updated; no regression above thresholds.

### 15.2 Definition of done (any requirement)

- Owner, priority, implementation notes and linked tests exist.
- Implementation reviewed and merged; security-sensitive code receives specialist review.
- Automated tests pass; acceptance evidence is stored and linked to the requirement ID.
- Docs, metrics, logs, alerts, runbooks and cost meters updated.
- Deployment, rollback/recovery, compatibility and feature-flag behaviour defined.
- Parity register and known-limitations list updated.

---

## 16. Delivery plan: how to build it

### 16.1 Phases

| Phase | Outcome | Scope | Exit criteria |
|-------|---------|-------|---------------|
| **0 Discovery (weeks 0–4)** | Validated spec and frozen baseline | 30+ interviews across the three audiences; dated parity audit (Appendix A); competitor workflow tests; threat model; ADR-001/002/003/009; benchmark bake-offs; wishlist validation; prototype of Describe-your-app plan compiler. | Prioritised problems; baseline frozen; scope approved; top-5 wedge features chosen. |
| **1 Core MVP (weeks 4–16)** | Secure database-backed application, single region | Control plane (orgs/projects), Tier S + D provisioning, Postgres + RLS, auth (password, magic link, OAuth), Data API, Gateway with rate limits and spend caps, CLI + local mode, TypeScript SDK, logs/metrics, migrations with risk report, policy linter, Studio basics (table editor, SQL, auth, logs, usage), exports. | Protected CRUD works locally and in one managed region; isolation suite passes; p95 budget met; first 20 design partners. |
| **2 Differentiation (weeks 16–28)** | Safer, easier workflow | Preview branches, policy simulator and generated tests, Time Machine (PITR, trash, table restore), hibernation, Simple Mode (Describe-your-app, templates, rules builder, spreadsheet editor, admin generator), trace correlation, email primitive, MCP server and agent sandboxes, importers (Supabase, CSV, Firebase). | User tests beat baseline workflow; non-technical cohort ships an app in ≤ 20 min; public beta. |
| **3 Full backend (weeks 28–46)** | Broader parity and primitives | Storage with signed/resumable uploads, Realtime (changes, broadcast, presence), Functions (isolate tier), jobs/cron/webhooks, durable workflows, search (hybrid), payments/entitlements, flags, billing, backup drills, SDKs (Python, Swift, Kotlin, Dart), OpenAPI/GraphQL. | Feature acceptance and operational readiness pass; independent pen test; GA of Tier S/D. |
| **4 Scale / enterprise (weeks 46–68)** | Isolation, portability, governance | Tier E, BYO-cloud, SSO/SAML/SCIM, audit export, customer-managed keys, read replicas, regional strategy, marketplace, compliance programme, offline sync, microVM and WASM function tiers. | Capacity, DR, security review and support processes validated; first enterprise contracts. |

### 16.2 Phase 0 validation programme

- Interview 10 developers, 10 no-code/low-code builders, 10 non-technical owners/creators; use a fixed script on current pain, switching reasons, and willingness to pay.
- Task benchmark: have participants create a protected CRUD backend with two competitor products; record time, errors, confusion points.
- Analyse public issue trackers, forums and review sites for recurring complaints; tag by wishlist item (W01–W18).
- Score each differentiator by Reach × Impact × Confidence ÷ Effort (Appendix B); keep only those above threshold for Phase 1–2.
- Run a fake-door test for Simple Mode and spend caps on a landing page to estimate demand.

### 16.3 MVP build order (Phase 1, week by week)

| Weeks | Deliverable | Done when |
|-------|-------------|-----------|
| 4–5 | Repo, CI/CD, IaC baseline, one Kubernetes cluster, secrets, observability skeleton; ADRs accepted. | Hello-world service deploys through the pipeline with traces. |
| 5–7 | Control-plane API + schema; project provisioning (Tier S) with pre-warmed database pool. | Create project via API; DB reachable; keys issued. |
| 6–9 | Gateway (reuse proxy + Rust auth/limits), Data API (reuse or Rust), pooler; request tracing. | REST CRUD under RLS with traces and meters. |
| 7–10 | Auth service (password, magic link, OAuth, sessions, rotation), email adapter, local fake inbox. | Auth conformance and abuse tests pass. |
| 8–11 | CLI + local mode (single binary), migrations, risk report v1, type generation, policy linter v1. | New developer reaches protected CRUD ≤ 15 min. |
| 9–13 | Metering and caps (gateway → bus → aggregator → enforcement), usage UI, billing integration (invoice or card), plan limits. | Cap-hit test: traffic throttled within overshoot bound. |
| 10–14 | Studio v1: table editor, SQL editor, auth users, logs, usage, API docs, onboarding sandbox. | Usability test passes. |
| 12–16 | Isolation suite, load tests, backup/PITR, restore drill, export, security review, status page, docs, private beta. | Launch gate checklist (Section 15.1) satisfied. |

### 16.4 Team plan

| Role | Count (months 0–6) | Count (6–12) | Focus |
|------|--------------------|--------------|-------|
| Founding head of engineering / architect | 1 | 1 | Architecture, security model, hiring bar, ADRs, incident leadership. |
| Rust systems engineers | 2 | 3–4 | Gateway, data API, auth, realtime, storage, CLI/local stack. |
| TypeScript full-stack engineers | 2 | 3 | Control plane, Studio, SDKs, templates, docs tooling. |
| Infrastructure/SRE engineer | 1 | 2 | Kubernetes, Postgres operations, observability, DR, FinOps. |
| Product designer | 1 | 1–2 | Studio, Simple Mode, onboarding, plain-language UX. |
| Security engineer | 0.5 (advisor) | 1 | Threat model, isolation suite, pen-test coordination, compliance. |
| Developer relations / docs | 0.5 | 1–2 | Docs, examples, community, feedback loop. |
| Support / success | 0 | 1 | Non-technical customer support, concierge restore. |

Team heuristics: one owner per subsystem; two reviewers on security-critical code; weekly demos; a “dogfood” rule that the company’s own site and tools run on the product by month 6.

### 16.5 Engineering practices

- Trunk-based development, feature flags, small PRs, mandatory CI gates (lint, tests, fuzz smoke, SAST, dependency scan, benchmark trend).
- Contract-first: OpenAPI and plan-DSL schemas generate clients, validators and docs; breaking-change detection in CI.
- Hermetic integration tests using Testcontainers/ephemeral clusters; seeded data fixtures; deterministic time.
- ADRs for every irreversible decision; quarterly architecture review; written post-incident reviews.
- Security by default: threat-model every new service; secrets never in repos; dependency updates automated with a minimum-age rule.
- Cost by default: each service ships with a cost model and meters; weekly cost review.

### 16.6 Success metrics

| Metric | Definition | Early target (hypothesis) |
|--------|------------|---------------------------|
| **North star** | Weekly active projects with production traffic that are within caps and backed up | Growth ≥ 10% week-over-week during beta |
| **Activation** | % of new signups reaching a working authenticated read/write within 24 h | ≥ 50% developers, ≥ 35% non-developers |
| **Time to first backend** | Median minutes from signup to protected CRUD | ≤ 15 (dev), ≤ 20 (non-technical) |
| **Retention** | Week-8 retention of activated projects | ≥ 40% |
| **Safety** | % projects with Safety Score ≥ 90; incidents of data exposure | ≥ 80%; 0 exposures |
| **Bill shock** | Overages above cap; support tickets about unexpected bills | 0; ≤ 1% of accounts |
| **Reliability** | Monthly availability by tier; error-budget burn | ≥ 99.9%; < 50% burn |
| **Efficiency** | Infra cost per active project; gross margin on paid | ≤ $1 free; ≥ 70% paid |
| **Support** | Median first response; self-serve resolution | ≤ 1 h business hours; ≥ 70% |

---

## 17. Business model, pricing principles and go-to-market

### 17.1 Pricing principles

- **Predictable:** every plan includes a hard cap by default; overages are opt-in, never default.
- **Understandable:** prices explained in outcomes (users, storage, emails) as well as units.
- **Fair free tier:** generous enough to build and launch small apps; hibernation instead of deletion; abuse controls are transparent.
- **Align cost and price:** meters map to real cost drivers (egress, compute-seconds, storage, messages); bundled primitives priced at a small premium to adapter cost with BYO-provider discount.
- **Value-based upgrades:** Time Machine retention, branches, dedicated tier, SSO, compliance packs, regional pinning, support SLAs.

| Plan (illustrative) | Target customer | Highlights |
|---------------------|-----------------|------------|
| **Free** | Learners, prototypes, portfolios | Tier S, spend cap $0, hibernation, limited Time Machine, community support. |
| **Pro** | Solo builders, small businesses | Always-warm option, higher limits, 30-day Time Machine, email primitive, branches, email support. |
| **Team** | Startups, agencies | Tier D, preview environments, approvals, roles, SLA option, analytics, flags. |
| **Business** | Growing companies | Read replicas, PITR extended, SSO, audit export, regional pinning, priority support. |
| **Enterprise** | Regulated / large | Tier E/BYO-cloud, customer-managed keys, custom SLA, dedicated support, compliance assistance. |

### 17.2 Go-to-market

- **Developer-led growth:** excellent docs, templates, CLI-first onboarding, open-source core, benchmark transparency, migration tools (“switch in an afternoon”).
- **AI-builder channel:** official integrations/MCP for popular AI coding assistants and no-code builders; “safe backend for AI-built apps” as a distinct message.
- **Non-technical channel:** templates for specific professions, agencies and freelancers as resellers, video tutorials, community support.
- **Trust marketing:** publish uptime, incident reports, security reviews, cost calculators, and honest compatibility matrix.
- **Enterprise:** design partners from regulated industries for Tier E; partner with system integrators.

### 17.3 Legal and trust considerations

- Do not use the Supabase name, logo or trade dress; describe compatibility factually and only where tested.
- Review every reused open-source component’s licence and obligations; maintain a third-party notices file and SBOM.
- Terms of service and acceptable-use policy covering abuse, resale, prohibited content and AI usage; DMCA/takedown process for storage and hosted content.
- Data-processing addendum, subprocessor list and breach-notification commitments before taking customer data.
- Export-control and sanctions screening; tax handling for global billing.

---

## 18. Risks and mitigations

| # | Risk | Impact | Likelihood | Mitigation | Owner |
|---|------|--------|------------|------------|-------|
| R1 | Trying to achieve all parity before launch | Long delay | High | Frozen baseline; vertical slices; MVP scope gate; “preview” label. | CEO/Head Eng |
| R2 | Incorrect claim of 100% Supabase compatibility | Broken expectations, migrations fail, legal exposure | Medium | Capability-level tests; public compatibility matrix; no blanket claims. | Product |
| R3 | Tenant isolation flaw (esp. Tier S) | Severe data exposure; company-ending | Medium | Threat model; isolation suite; hardened roles; independent review; kill-switch; staged rollout. | Security |
| R4 | Function sandbox escape | Platform compromise | Low–Med | Isolates + microVMs; egress controls; patching; bounty. | Security |
| R5 | Operational complexity overwhelms team | Unreliable service | High | Single region; managed K8s; reuse OSS; automation; limit languages. | Head Eng |
| R6 | Unsustainable unit economics (free tier) | Cash burn | High | Density; hibernation; caps; abuse detection; cost dashboards from day one. | Head Eng/CEO |
| R7 | AI-generated unsafe changes | Data loss, escalation | Medium | Typed plans; validation pipeline; approvals; agent sandboxes; no direct prod writes. | AI lead |
| R8 | Provider dependence (cloud, email, payments, AI) | Outage, lock-in | Medium | Adapters; multi-provider fallback; export; documented exit plans. | Platform |
| R9 | Scope creep from requests | Roadmap instability | High | RICE scoring; quarterly planning; explicit non-goals. | Product |
| R10 | Rust hiring/velocity | Slower delivery | Medium | Reuse in MVP; mentoring; clear module boundaries; contractors for spikes; TypeScript for non-hot paths. | Head Eng |
| R11 | Open-source licence conflicts or upstream changes | Legal/forking burden | Medium | Licence gate; permissive-only for linked code; vendor forks with upstream tracking. | Legal/Eng |
| R12 | Realtime RLS filtering cost | Latency, CPU blow-up | Medium | Group evaluation, batching, public-read flag, documented limits. | Realtime owner |
| R13 | WAL/replication-slot growth causing disk exhaustion | Outage | Medium | Slot lag limits, retention caps, auto-drop, alerts. | SRE |
| R14 | Spend-cap overshoot or false throttling | Trust loss | Medium | Bounded overshoot design; staging soak; clear status; customer override. | Billing owner |
| R15 | Abuse (mining, spam, phishing hosting) | Cost, reputation, IP blocklists | High | Signup friction, scoring, egress limits, mail reputation controls, takedown process. | Trust & Safety |
| R16 | Hibernation wake-time too slow | Poor first impression | Medium | Warm pools; Tier S design; wake-proxy; measure. | Platform |
| R17 | Postgres extension or version compatibility | Upgrade failures | Medium | Compatibility matrix in CI; branch rehearsals. | DB owner |
| R18 | Incumbent response / price cuts | Margin pressure | Medium | Differentiate on trust, safety, cost certainty, Simple Mode; lower unit cost. | CEO |
| R19 | Non-technical users create insecure apps despite guardrails | Reputational harm | Medium | Safety Score; blocking checks; defaults; human support. | Product |
| R20 | Compliance burden before revenue | Distraction | Medium | Plan stages; use partners and automation; avoid premature claims. | Security |
| R21 | Key-person dependency | Continuity | Medium | ADRs, runbooks, pair ownership, documentation. | Head Eng |
| R22 | Supply-chain compromise via dependency | Compromise | Medium | SBOM, pinning, minimum-age updates, provenance. | Security |
| R23 | Billing/payment errors | Revenue loss, disputes | Medium | Reconciliation, sandbox tests, invoice audit trail. | Billing owner |
| R24 | Data loss through bug in Time Machine or restore | Severe | Low–Med | Restore into new instance first; verification; drills; preview before apply. | DB owner |

---

## 19. Evidence-based Supabase parity audit (batch 1)

> **Scope and honesty note**  
> This section replaces assumption with evidence for the areas actually read. **Batch 1 covers nine documentation pages** (architecture, API keys, Row Level Security, Auth, Realtime, Storage, Edge Functions, Branching, Self-hosting) plus the Getting Started index. It is **not** a complete audit: reference pages, limits, pricing, CLI details, migrations, GraphQL, queues/cron, platform add-ons and the Management API are listed in 19.8 as the next batch. Treat every row below as dated **12 Oct 2026** and re-verify before freezing scope.

### 19.1 How Supabase is actually built (from its Architecture page)

| Component | Role | Language / licence (as stated by Supabase) | Implication for us |
|-----------|------|--------------------------------------------|--------------------|
| **Postgres** | Core; users get full-privilege access; not abstracted | C / PostgreSQL licence | Parity means real Postgres with elevated access on dedicated instances. Our Tier S (no superuser) is a deliberate divergence, see 19.5. |
| **Envoy** | API gateway in front of all services | C++ / Apache 2.0 | Validates our MVP choice: reuse a proven proxy, add custom Rust logic for caps and quotas. |
| **GoTrue (Auth)** | JWT-based user management; integrates with RLS | Go / MIT | Candidate to reuse in MVP (verify repo licence); replace only if benchmarks or features demand. |
| **PostgREST** | Turns Postgres into a REST API | Haskell / MIT | Candidate to reuse in MVP; Rust rewrite is a Phase 2+ decision, not a day-one need. |
| **pg_graphql** | GraphQL via Postgres extension | Rust extension | GraphQL is confirmed in the baseline: PA-005 moves to required (P1). |
| **Realtime** | WebSockets: presence, broadcast, database changes | Elixir / Apache 2.0 | Reuse candidate (ADR-007). Supabase chose Elixir for connection density, supporting our density-benchmark gate. |
| **Storage API** | S3-compatible object storage; metadata in Postgres | Node.js/TypeScript / Apache 2.0 | Matches our design: object store plus metadata in the project database. |
| **Edge Runtime (Deno)** | TypeScript functions | TypeScript/Rust / MIT | Matches our tier-1 isolate runtime; Deno compatibility keeps functions portable. |
| **postgres-meta** | REST API to manage Postgres (tables, roles, queries) | Node.js/TypeScript / Apache 2.0 | Equivalent to our control-plane DB-management layer. |
| **Supavisor** | Multi-tenant Postgres connection pooler | Elixir / Apache 2.0 | Confirms pooler is a first-class component; we start with a standard pooler. |
| **Studio** | Open-source dashboard | TypeScript / Apache 2.0 | Confirms Studio is the differentiation surface; we build ours. |

**Seven product principles stated by Supabase and our stance:** (1) each product works in isolation, ideally with only Postgres – adopt; (2) everything integrates via API and webhooks – adopt; (3) extend existing tools rather than add niche ones – partly diverge: our built-in primitives (email, payments, search, flags) add surface, so each must remain an optional adapter-based module; (4) portability via standards such as pg_dump and CSV – adopt; (5) support upstream rather than fork Postgres – adopt; (6) build for developers – extend to non-developers through Simple Mode; (7) support existing tools and communities – adopt.

### 19.2 API keys and roles (confirmed behaviour)

| Fact observed | Spec impact |
|---------------|-------------|
| Four key types exist: publishable (`sb_publishable_...`), secret (`sb_secret_...`), and legacy JWT keys `anon` and `service_role`. Publishable and secret keys are short opaque strings, not JWTs. Legacy keys are being deprecated by end of 2026. | KESTREL issues only opaque prefixed keys (publishable and secret). No long-lived JWT API keys in the new product. Supabase-compatibility mode (FR-IM-004) targets the new key format only. (FR-API-013) |
| Keys identify the application component; Auth identifies the user. Keys map to Postgres roles: publishable + no user = anon; publishable + signed-in user = authenticated; secret = service_role (has BYPASSRLS). | Replicate the key-to-role mapping exactly; document the separation of “what” and “who”. (FR-API-014) |
| A secret key bypasses RLS only when the request carries no user access token; with a user token the request runs under that user’s RLS even if the client was built with a secret key. | Replicate and test this precise rule; it is a common source of confusion and bugs. (FR-API-014) |
| Keys travel in the `apikey` header, not as Bearer tokens. Secret keys are rejected when the request looks like it comes from a browser (User-Agent match, HTTP 401). A project may have several secret keys, one per backend component. | Support multiple named secret keys per project, per-key revocation and last-used tracking; add browser rejection as defence in depth only (documented as non-security-boundary). (FR-API-013) |
| Edge Functions must authorise API keys in code; the platform JWT check alone does not authenticate a caller that sends only an API key. A helper SDK performs this verification. | Ship a server-side verification SDK and per-function verification settings. (FR-FN-011) |
| Public Realtime connections last at most 24 hours unless upgraded to user-level authentication. | Set and document an equivalent maximum lifetime for anonymous realtime sessions. (FR-RT-011) |
| Rotation guidance: create new key, replace everywhere, verify, then delete the old key; deleting a secret key cannot be undone, while deactivating legacy keys is reversible. | Our Studio rotation wizard follows this order and adds a usage-based “safe to delete” check (no calls for N days). (FR-API-011 REV) |

### 19.3 Row Level Security and secure-by-default findings

The RLS guide is the single most important parity source because it shows where users get hurt. Key behaviours and the resulting requirements:

| Fact observed | Our response |
|---------------|--------------|
| On existing projects, new tables in the exposed schema start with all privileges granted to anon, authenticated and service_role. Enabling policies does not remove those grants; users must revoke them. A table without RLS is open to any role with a grant. | Improve on parity: new tables get RLS enabled automatically (event trigger) and no default grants to client roles. Opening a table is an explicit, approved, audited act. (FR-SD-001) |
| Grants are checked first, then policies. A missing grant raises error 42501 even before any policy runs; a policy that filters everything simply returns zero rows; a WITH CHECK violation raises 42501. | The simulator and plain-language errors must distinguish “no grant”, “policy filtered rows” and “WITH CHECK rejected”, since they look different. (FR-PS-003 REV) |
| Views bypass RLS by default because they are created by a privileged user; Postgres 15+ supports `security_invoker = true`. | Views created through Studio/CLI default to security-invoker; linter flags any exposed view without it. (FR-SD-002) |
| Policies should name their role with a TO clause, be written per operation (select/insert/update/delete), and an UPDATE requires a matching SELECT policy. | Linter rules for missing TO clause, FOR ALL policies, and UPDATE without SELECT. (FR-PS-009) |
| Wrapping helper calls as `(select auth.uid())` lets the planner evaluate once per statement; policy filter columns need an index, and only the leading column of a composite index counts. | Linter and advisor check both rules; auto-suggest the missing index. (FR-PS-001, FR-DB-011) |
| `auth.uid()` is null for unauthenticated requests, so equality checks silently fail; `user_metadata` is user-editable and unsafe for authorisation, `app_metadata` is not; JWT claims can be stale until refresh. | Lint for null-unsafe comparisons and user_metadata usage; docs and Studio explain claim staleness; offer short-lived tokens for sensitive claims. (FR-PS-001, FR-PS-009) |
| Security-definer functions must pin an empty search_path, must not live in an exposed schema, and can break mutually recursive policies (error 42P17). | Linter detects recursion cycles between policies and suggests the private-schema security-definer pattern. (FR-PS-009) |
| Restrictive policies can require a second authentication factor (assurance level 2) for sensitive operations. | Include as a ready-made policy template in the rules builder. (FR-SM-006) |
| Supabase documents a test workflow using pgTAP and a CLI test command for allow/deny cases per table, and an event trigger to auto-enable RLS. | Generated policy tests (FR-PS-004) emit pgTAP-compatible SQL so teams can reuse existing tooling; add `kestrel test db`. (FR-PS-010) |

### 19.4 Capability findings by domain

| Domain | Confirmed capabilities (batch 1) | Delta vs v2.0 spec |
|--------|----------------------------------|--------------------|
| **Database** | Extensions list includes pg_cron, pg_net, pgmq (queues), pgvector, PostGIS, pg_graphql, pg_jsonschema, pgTAP, pg_stat_statements, index_advisor, HypoPG, pg_plan_filter, pg_repack, PGAudit, pg_partman, postgres_fdw, wrappers (foreign data wrappers). Vault for secrets, database webhooks, event triggers, partitioning, column-level security, Database Advisors, Supavisor pooling. Deprecated or pending deprecation: plv8, pgjwt, timescaledb, pgsodium. Newer items: OrioleDB, Multigres, database replication pipelines. | Adopt the active extension list as our allow-list target; do not implement deprecated ones. Queues may use pgmq-compatible semantics. Add replication pipelines and column-level security. (FR-DB-015..019) |
| **Auth** | Password, magic link/OTP, phone (Twilio, MessageBird, Vonage), 19 social providers, custom OAuth/OIDC, anonymous, Web3 (Ethereum, Solana), passkeys, SAML 2.0 SSO, TOTP and phone MFA, identity linking. Also: an OAuth 2.1 server (with MCP authentication), third-party auth (Clerk, Firebase Auth, Auth0, Cognito, WorkOS), auth hooks as Postgres functions, email templates, redirect-URL allow-list, custom SMTP, rate limits, CAPTCHA, audit logs, JWT signing keys, SSR helper packages, published error codes. Pricing by MAU, third-party MAU, SSO MAU, advanced phone MFA. | v2.0 missed OAuth 2.1 server, third-party JWT acceptance, Web3, redirect allow-list, SSR packages and error catalogue. Added FR-AU-016..021. Meters now include third-party MAU and SSO MAU. |
| **Realtime** | Broadcast, Presence, Postgres Changes; authorisation page; settings; limits; pricing; published protocol and benchmarks; realtime reports; globally distributed. | Add authorisation by policy, published protocol/limits/benchmarks, reports. (FR-RT-010..012) |
| **Storage** | File buckets (S3-compatible, REST, TUS resumable), global CDN, on-the-fly image transforms, RLS-based policies. Analytics buckets (Apache Iceberg tables, queryable from Postgres via foreign tables) and Vector buckets (HNSW indexes, metadata filtering). | Analytics and vector buckets were absent from the v1.0 parity register. Added as PA-025/PA-026 and FR-ST-011..013. |
| **Functions** | Deno-based edge runtime; Dashboard, CLI and MCP deployment; secrets; per-function configuration; routing; background tasks; ephemeral file storage; WebSockets; Wasm modules; AI model inference; regional invocation; recursive-call handling; logging, testing and error codes; scheduling; many integration examples (Stripe webhooks, bots, push, MCP server). | Add background tasks, WebSockets, ephemeral storage, regional invocation, nested-call guard. (FR-FN-011..014) |
| **Branching and deployment** | Each branch is a separate instance with its own API credentials, cloned from the main project including functions and configuration; data-less by default (seed file or include-data option); preview branches are ephemeral, persistent branches are not auto-paused or deleted; GitHub integration and dashboard branching (beta); deploy-on-merge workflow as a dependency graph: clone, pull, health (waits up to 2 minutes), configure, migrate (plus vault secrets), seed, deploy; failed parents skip children. Terraform provider; shared-responsibility model, maturity model, production checklist, SOC 2 doc; CI recipes for type generation, testing and backups. | Our “logical branch” idea for Tier S is weaker than parity: every branch must get its own isolated database and credentials. Adopt the deployment DAG. (FR-BR-001..003) |
| **Self-hosting** | Docker Compose recommended; Kubernetes is community-maintained; single project only (no multi-org Studio); unavailable when self-hosted: branching, advanced metrics, managed backups/PITR, analytics and vector buckets, ETL, Management API; guides for Postgres 17 upgrade, removing superuser access, S3 storage, MCP, SAML, passkeys; no telemetry from self-hosted services; local CLI stack is not production-hardened; customer owns HA, backups and security. | We publish an equivalent matrix (ER-CP-003) and improve on it: first-party Helm chart/operator and multi-project self-host. (FR-SH-001..003) |
| **Getting started and AI** | Quickstarts for about 20 frameworks and languages (React, Next.js, Vue, Svelte, Flutter, Swift, Kotlin, Expo, Flask, Laravel, Ruby on Rails, Spring Boot and more); AI tools page covering plugins, MCP and skills; docs offer copy-as-Markdown and ask-an-AI links; Rails, Laravel and Spring quickstarts connect directly to Postgres. | Add framework quickstart programme (FR-DX-030) and agent-friendly docs (FR-AG-009). |

### 19.5 Deliberate divergences and why

| Area | Supabase behaviour (observed) | KESTREL stance | Parity risk |
|------|-------------------------------|----------------|-------------|
| **Privilege level** | Full privileges on the project’s own Postgres. | Tier D/E: same. Tier S: no superuser, allow-listed extensions, restricted roles. | Some Supabase-specific scripts (extensions, superuser ops) will not run on Tier S; flagged by the assessment tool (ER-CP-005). |
| **New-table grants** | Existing projects grant client roles on new tables by default. | No default grants; RLS auto-enabled. | Imported schemas may need explicit grants; importer generates them with review. |
| **Branching on small tier** | Separate instance per branch. | Separate database per branch on shared cluster for Tier S; full instance for Tier D. | Branch performance differs; documented. |
| **Self-host Kubernetes** | Community-maintained. | First-party. | Higher support burden; gated to paid self-host support. |
| **Built-in primitives** | Prefers extending existing tools over new products. | Optional adapter-based modules. | Surface-area growth; kept behind feature flags and licensing boundary. |

### 19.6 New and revised requirements from the audit

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-SD-001 | New tables created by any path (SQL, Studio, CLI, migrations) MUST have RLS enabled automatically and MUST NOT receive default grants to client roles; widening access requires an explicit, audited, approved change. | P0 | Fixture: create table via 4 paths; anon/authenticated denied until granted. | NEW |
| FR-SD-002 | Views created through platform tooling MUST default to security-invoker semantics; exposed views without it MUST raise a blocking lint. | P0 | View-leak fixture fails closed. | NEW |
| FR-PS-009 | The linter MUST detect: mutually recursive policies; missing TO clause; FOR ALL policies; UPDATE without SELECT policy; null-unsafe uid comparison; user-editable claims in policies; unwrapped helper calls; composite-index leading-column misses. | P1 | Lint corpus includes each rule with true/false positives. | NEW |
| FR-PS-010 | Generated policy tests MUST be emitted in a pgTAP-compatible format and runnable with a single CLI command locally and in CI. | P1 | Generated suite runs under pgTAP unchanged. | NEW |
| FR-API-013 | Keys MUST be opaque, prefixed, non-JWT strings (publishable and secret) sent in an apikey header; multiple named secret keys per project; browser-origin rejection of secret keys as defence in depth. | P0 | Key-lifecycle and browser-rejection tests. | NEW |
| FR-API-014 | Key-to-role mapping MUST match: publishable without user = anonymous role; publishable with user = authenticated role; secret = service role with RLS bypass only when no user token is present. | P0 | Matrix test of key × token × role. | NEW |
| FR-AU-016 | The platform SHOULD act as an OAuth 2.1 / OIDC provider so customer apps and AI agents can authenticate users against it, including MCP authentication. | P2 | Conformance tests; MCP client flow demo. | NEW |
| FR-AU-017 | The platform MUST accept third-party JWTs (Clerk, Firebase, Auth0, Cognito, WorkOS-class) with configured issuers and JWKS, mapped to database roles. | P2 | Per-provider integration tests. | NEW |
| FR-AU-018 | Phone authentication and phone-based MFA MUST be supported via at least two SMS providers with failover and abuse limits. | P1 | Provider failover test. | NEW |
| FR-AU-019 | Wallet-based (Ethereum, Solana) sign-in MAY be supported. | P3 | Signature-verification tests. | NEW |
| FR-AU-020 | Auth configuration MUST include redirect-URL allow-list, email templates, custom SMTP, CAPTCHA integration, per-endpoint rate limits and an audit log. | P1 | Config and abuse tests. | NEW |
| FR-AU-021 | Auth MUST publish a stable error-code catalogue and server-side helper packages for SSR frameworks. | P1 | Catalogue coverage; sample apps. | NEW |
| FR-RT-010 | Realtime channel access MUST be authorised by database policies and documented. | P1 | Policy-based channel tests. | NEW |
| FR-RT-011 | Anonymous realtime connections MUST have a documented maximum lifetime and upgrade path to user-level authentication. | P1 | Expiry/upgrade test. | NEW |
| FR-RT-012 | Realtime wire protocol, limits and benchmark methodology MUST be published. | P1 | Docs review; reproducible benchmark. | NEW |
| FR-ST-011 | Analytics buckets: open-table-format (Iceberg-compatible) storage queryable from Postgres via foreign tables. | P3 | Query round trip. | NEW |
| FR-ST-012 | Vector buckets: embedding storage with HNSW indexing, distance metrics and metadata filtering. | P3 | Recall/latency test. | NEW |
| FR-ST-013 | Storage MUST support CDN delivery with cache-control, purge and signed access for private objects. | P2 | CDN behaviour tests. | NEW |
| FR-FN-011 | Per-function configuration MUST control platform JWT verification; a server-side SDK MUST verify publishable/secret keys and user tokens inside functions. | P1 | Auth-matrix tests. | NEW |
| FR-FN-012 | Functions SHOULD support background tasks after response, WebSockets, ephemeral file storage and Wasm modules. | P2 | Feature tests. | NEW |
| FR-FN-013 | Functions SHOULD support regional invocation and MUST guard against unbounded recursive/nested invocation. | P2 | Recursion-limit test. | NEW |
| FR-DB-015 | The extension allow-list MUST target the active Supabase-documented extension set; deprecated extensions MUST NOT be offered. | P1 | Allow-list CI check. | NEW |
| FR-DB-016 | Database webhooks, event triggers and a managed secrets vault MUST be supported. | P1 | Trigger/vault tests. | NEW |
| FR-DB-017 | Column-level security tooling and replication/ETL pipelines to external destinations SHOULD be supported. | P2 | Column-grant and replication tests. | NEW |
| FR-DB-018 | Partitioning guidance and automation (pg_partman-class) SHOULD be offered for large tables. | P3 | Partition fixture. | NEW |
| FR-DB-019 | Supported-operations policy per tier MUST state which privileged operations are unavailable on Tier S. | P0 | Feature-matrix review. | NEW |
| FR-BR-001 | Every branch MUST be an isolated database with its own API credentials, cloned configuration and functions, data-less by default with seed and include-data options; persistent branches MUST NOT be auto-paused or deleted. | P1 | Isolation and lifecycle tests. | NEW |
| FR-BR-002 | Deployment on merge MUST run as an ordered workflow with health wait, configuration, migration, seed and function-deploy steps; failure of a step MUST skip dependents and report clearly. | P1 | Failure-injection tests per step. | NEW |
| FR-BR-003 | Git-connected deployment of the main branch MUST be available on every plan. | P1 | Pipeline demo. | NEW |
| FR-SH-001 | Docker Compose self-hosting MUST be supported; a first-party Kubernetes chart/operator SHOULD be provided. | P1 | Install and upgrade tests. | NEW |
| FR-SH-002 | Self-hosted deployments SHOULD support multiple projects and organisations in Studio. | P2 | Multi-project test. | NEW |
| FR-SH-003 | Self-hosted services MUST NOT send telemetry; CLI telemetry MUST be opt-out and documented. | P0 | Network-egress test. | NEW |
| FR-DX-030 | Quickstarts MUST exist for at least 15 frameworks/languages including React, Next.js, Vue, Svelte, Astro, Expo, Flutter, Swift, Kotlin, Python, Ruby on Rails, Laravel and Spring Boot. | P1 | Each quickstart verified in CI. | NEW |
| FR-API-011 | Key rotation wizard MUST create, migrate, verify and only then retire keys, and show last-used timestamps to confirm a key is safe to delete. | P1 | Rotation test. | REV |
| FR-PS-003 | The simulator MUST distinguish missing grant, row filtered by policy, and WITH CHECK rejection, and show the responsible object. | P1 | Explanation matches execution. | REV |
| PA-005 | GraphQL is confirmed in the baseline architecture (pg_graphql); implementation is required, not conditional. | P1 | GraphQL contract tests. | REV |

### 19.7 Updated parity register rows

| ID | Capability | Evidence | Status |
|----|------------|----------|--------|
| PA-001 | Project/org management, API keys | API keys page; branching billing/integrations nav | Partly audited |
| PA-002 | Postgres, SQL editor, roles, grants, RLS | Architecture and RLS pages read in full | Audited (batch 1) |
| PA-003 | Extensions and versions | Extension list in Database nav | Audited at name level; versions pending |
| PA-004 | REST (PostgREST) and RPC | Architecture page | Audited at architecture level; filter/operator semantics pending |
| PA-005 | GraphQL | Architecture page (pg_graphql) | Confirmed required |
| PA-006/007 | Auth methods, MFA, hooks, JWT keys | Auth overview and nav | Audited at feature level; flows and limits pending |
| PA-008 | Realtime | Realtime overview and nav | Audited at feature level; protocol/limits/authorisation pending |
| PA-009 | Storage | Storage overview and nav | Audited at feature level; policy and S3 compat details pending |
| PA-010 | Edge Functions | Functions overview and nav | Audited at feature level; limits pending |
| PA-011/019 | Backups, PITR, branching, deployment | Branching page read; backup docs pending | Branching audited; backups pending |
| PA-012 | CLI, local stack, migrations, types | Local-dev nav, RLS test commands | Partially audited |
| PA-015 | Cron, queues, webhooks | Extension list (pg_cron, pgmq, pg_net), DB webhooks nav | Name-level only |
| PA-020 | Self-hosting | Self-hosting page read | Audited |
| PA-025 (new) | Storage: analytics buckets (Iceberg) | Storage overview | Added; P3 |
| PA-026 (new) | Storage: vector buckets | Storage overview | Added; P3 |
| PA-027 (new) | OAuth 2.1 server and MCP authentication | Auth nav | Added; P2 |
| PA-028 (new) | Third-party auth (Clerk, Firebase, Auth0, Cognito, WorkOS) | Auth nav | Added; P2 |
| PA-029 (new) | AI tooling: plugins, MCP, skills; hosted MCP and self-hosted MCP | Getting Started and self-hosting nav | Added; P1 |
| PA-030 (new) | Terraform provider and Management API | Deployment nav; self-hosting limitations | Added; P1 (details pending) |
| PA-031 (new) | Production readiness: shared-responsibility model, maturity model, checklist, SOC 2 documentation | Deployment nav | Added; P1 (content pending) |
| PA-032 (new) | Multigres and OrioleDB | Database nav | Added; P3 (watch) |

### 19.8 Batch 2: what still has to be read before “100% parity” can be claimed

| # | Area (not yet audited) | Why it matters |
|---|------------------------|----------------|
| 1 | REST API reference: filter operators, embedding, upsert, headers, error shapes, pagination | Client SDK compatibility depends on exact semantics. |
| 2 | Client SDK reference (JavaScript first, then other languages) | Compatibility mode must match method behaviour and error objects. |
| 3 | Auth flows in detail: sessions, refresh, MFA, hooks signatures, JWT fields, rate-limit values, SSO setup | Security-critical details. |
| 4 | Realtime: authorisation model, limits, protocol, settings, Postgres-changes behaviour | Capacity design and delivery semantics. |
| 5 | Storage: policy schema, S3 compatibility surface, upload limits, transformation limits, CDN behaviour | Object API compatibility. |
| 6 | Edge Functions: limits, architecture, regional invocation, secrets, background tasks | Runtime sizing and sandbox rules. |
| 7 | Platform: compute add-ons, read replicas, PITR/backups, custom domains, network restrictions, SSL, log drains, usage and pricing, spend cap behaviour | Commercial parity and our cost-cap differentiation. |
| 8 | CLI and local development reference; migrations and seeding; Management API; Terraform provider | Developer workflow parity. |
| 9 | Cron, queues (pgmq), database webhooks, vector/AI toolkit, Data API security guide, MCP server | Jobs and AI parity. |
| 10 | Security and compliance pages (SOC 2, HIPAA, shared responsibility), production checklist, maturity model | Enterprise requirements. |
| 11 | Changelog since baseline date; open-source licences in each repository | Drift detection and licence gate. |

**Recommended method:** one engineer per row, reproduce each documented behaviour in a scratch project, record the result and test case in the parity register, and re-run monthly (PA-024).

---

## 20. Agent-era amendments (from the Rails World 2026 keynote)

> **Evidence status**  
> Source note: this section is based on the summary you pasted of David Heinemeier Hansson’s Rails World 2026 keynote. I have not watched the keynote and cannot verify the specific figures, model names or anecdotes in it, so they are used here only as directional signals, not facts. The decisions below stand on their own engineering merit.

### 20.1 Signals and our response

| Signal in the keynote summary | What it implies for a BaaS | Decision / requirement |
|-------------------------------|----------------------------|------------------------|
| Agents now write most code; hand-written code is the exception. | The primary “user” of a backend is increasingly an agent acting for a person. Agents generate apps faster than people can secure them. | Make safety the wedge: secure-by-default (FR-SD-001/002), approvals, restore points, agent sandboxes (FR-AG-002..005). |
| “Bring your own AI butler”; every app needs a CLI by next Friday; users reject embedded chatbots. | Everything must be controllable programmatically; the vendor’s own AI is optional. | FR-AG-007: every Studio action available via CLI and API with JSON output, enforced by a CI parity check. FR-AG-010: Studio AI is optional; external agents are first-class. |
| Native apps return because code is cheap; the web still serves ephemeral users. | Mobile and desktop SDK quality moves up; both clients need the same backend. | Mobile SDKs stay P1 (FR-OF-001); quickstarts for Swift, Kotlin, Flutter, Expo (FR-DX-030); offline sync moves from Phase 4 to Phase 3 candidate. |
| Agents write the Rust; humans need not read it; large CPU/memory savings, small hardware. | Supports our Rust data-plane choice and the efficiency pillar. The risk: unread code in security-critical paths. | Keep Rust (ADR-001). Add rule: no security-critical module (auth, isolation, crypto, policy engine, signing) merges without a qualified human review plus fuzzing and property tests; agent-written code is allowed everywhere else under the same CI gates. |
| Abstractions and DRY matter less when thousands of agent processes mutate an app. | Backends must tolerate concurrent, automated, sometimes careless writers. | Idempotency keys, optimistic concurrency, rate limits per agent identity, dry-run/plan modes, and Time Machine become core, not extras (FR-AG-012). |
| Concept search over old unstructured archives. | Semantic search is a baseline expectation. | FR-SRCH-001/002 stay P1; add one-click embeddings for any text column with caps. |
| Software cost trends toward zero; Jevons paradox; small, fast, tiny binaries. | Many more apps will be built; each needs a backend; efficiency becomes a competitive feature. | NFR-EFF-003: publish a reference benchmark (a real application’s peak load on a small VM); track binary sizes and idle memory per release. |
| Optimism and acceleration. | Speed of shipping is a moat, but speed without safety is the failure mode. | Compress build time with agents where evidence supports it; never shorten the isolation, security and restore gates (Section 15). |

### 20.2 New requirements

| ID | Requirement | Pri | Acceptance evidence | Δ |
|----|-------------|-----|---------------------|---|
| FR-AG-007 | Every action available in Studio MUST be available through the CLI and public API with structured (JSON) output, stable exit codes and non-interactive mode; a CI check MUST fail the build if a Studio action lacks an API/CLI equivalent. | P0 | Parity check in CI. | NEW |
| FR-AG-008 | The platform MUST provide a hosted MCP server and an installable self-hosted MCP server, plus official agent skills/plugins for major coding assistants, with per-tool scopes and read-only production default. | P1 | MCP conformance and scope tests. | NEW |
| FR-AG-009 | Documentation MUST be available in agent-friendly form (clean Markdown per page, an index file for agents, copy-as-Markdown) and versioned with the product. | P2 | Docs build produces agent index; link check. | NEW |
| FR-AG-010 | Studio-embedded AI features MUST be optional; no feature may require the platform’s own assistant. | P1 | Disabled-AI mode test. | NEW |
| FR-AG-011 | Error responses MUST include a machine-readable code and a deterministic remediation hint from a published catalogue, so agents can self-correct without guessing. | P1 | Catalogue coverage ≥ 95% of observed errors. | NEW |
| FR-AG-012 | Mutating CLI/API operations MUST support dry-run (plan) mode, idempotency keys and optimistic concurrency, and report exactly what would change. | P0 | Dry-run equals applied-diff tests. | NEW |
| FR-AG-013 | Per-identity rate limits and spend budgets MUST apply to agent credentials separately from human credentials, with automatic suspension on anomalous behaviour. | P1 | Runaway-agent simulation. | NEW |
| NFR-EFF-003 | A public reference benchmark MUST show a representative application’s peak load on a small, named VM; release notes MUST report idle memory, CLI/binary size and cost per 1M requests deltas. | P1 | Benchmark runs per release. | NEW |

### 20.3 Agent-assisted engineering policy for building KESTREL

- **Specification and tests are the product.** Humans own this document, the acceptance evidence and the test suites; agents implement against them.
- **Where agents may write code freely:** Studio UI, SDK generation, templates, docs tooling, CLI scaffolding, internal tooling, glue code, benchmarks.
- **Where a qualified human must review every change:** authentication and token code, tenant isolation, policy engine, cryptography and key handling, metering/cap enforcement, backup/restore, function sandbox, anything touching production data.
- **Mandatory gates regardless of author:** fuzzing on parsers, tenant-isolation suite, policy corpus, dependency minimum-age rule, independent penetration test before Tier S launch.
- **Measure, do not assume:** track defect rate, review time and rework for agent-authored versus human-authored changes; adjust the policy with data.
- **Schedule effect (hypothesis):** agent assistance may compress Phase 1 build effort, but discovery, security review and operational readiness do not compress by the same factor; keep Phase 1 at 12 weeks until measured otherwise.

---

## Appendix A. Supabase feature-parity audit register

v2.1: batch-1 evidence and eight new rows are in Section 19.7; batch-2 reading list is in 19.8. This is the mandatory audit checklist for the “same as Supabase” objective. For every row, verify current availability, limitations, plan/regional/provider dependency, APIs, SDK support and self-hosted support. “Target” does not mean implemented. v2.0 adds the licence/reuse and our-approach columns.

| ID | Capability to verify | Domain | Pri | Spec ref | Our approach |
|----|----------------------|--------|-----|----------|--------------|
| PA-001 | Project/org management, teams, roles, invitations, API keys | Control plane | P0 | 6.1, 7.7 | Build |
| PA-002 | Postgres database, SQL editor, roles, grants, RLS | Database | P0 | 6.2, 10.4 | Reuse Postgres; build editor |
| PA-003 | Extensions and version management | Database | P1 | FR-DB-007 | Allow-list + matrix |
| PA-004 | REST API generation and RPC | API | P0 | 6.4, 10.4 | Reuse then Rust |
| PA-005 | GraphQL support and limitations | API | P1 | FR-API-005 | Confirm in audit |
| PA-006 | Auth: email/password, magic link/OTP, OAuth, OIDC, sessions | Auth | P0 | 6.3, 10.5 | Reuse then Rust |
| PA-007 | MFA, identity linking, recovery, hooks/custom claims | Auth | P1 | FR-AU-004/013/014 | Build |
| PA-008 | Realtime: database changes, broadcast, presence | Realtime | P1 | 6.5, 10.6 | Reuse or Rust (ADR-007) |
| PA-009 | Storage: buckets, policies, signed URLs, uploads, transformations | Storage | P1 | 6.6, 10.7 | Build on S3-compatible store |
| PA-010 | Edge/serverless functions, deployment, secrets, logs | Compute | P1 | 6.7, 10.8 | Reuse isolate runtime |
| PA-011 | Backups, PITR, restore, branching/preview | Operations | P0 | FR-DB-008/009, 10.12, 10.15 | Reuse backup tooling |
| PA-012 | CLI, local stack, Docker workflows, migrations, type generation | DX | P0 | 6.9, 7.3, 11.7 | Build (Rust CLI) |
| PA-013 | SDKs and framework integrations | DX | P1 | FR-DX-008 | Build + generate |
| PA-014 | Logs, metrics, query diagnostics, alerts, usage reporting | Operations | P1 | 6.10, 10.11 | Build on OTel/ClickHouse |
| PA-015 | Cron/scheduling, queues, webhooks, DB functions/triggers | Jobs | P1 | 6.8, 10.9 | Postgres-native |
| PA-016 | Vector/AI-related database capabilities and integrations | Extensions | P2 | FR-DB-014, FR-SRCH | Extension + hybrid search |
| PA-017 | Billing, quotas, compute tiers, limits, overage behaviour | Commercial | P0 | ER-CP-010..015, 10.10 | Build (caps differentiate) |
| PA-018 | Custom domains, TLS, networking, IP restrictions | Networking | P1 | FR-API-011 | Build |
| PA-019 | Git integration, branching, previews, deployment workflows | DX | P1 | FR-DX-006/023 | Build |
| PA-020 | Self-hosted deployment, upgrades, feature differences | Portability | P1 | 8.4, ER-CP-003 | Open-core |
| PA-021 | Enterprise SSO, governance, audit, support, compliance | Enterprise | P2 | FR-AU-008/015, FR-CO | Build |
| PA-022 | Import/export, migration paths, lifecycle and deletion | Portability | P1 | 7.6 | Build |
| PA-023 | Current official API behaviour, SDK compatibility, error semantics | Compatibility | P0 | FR-IM-004 | Test-driven |
| PA-024 | Any newly launched Supabase feature after baseline date | All | Triage | n/a | Monthly re-audit |

**Audit evidence required per row**

- Official documentation URL and retrieval date; observed availability and restrictions by plan, region and deployment mode.
- API/SDK behaviour or reproducible test case; licence of any relevant upstream component.
- Our status: Not started / In progress / Implemented / Verified / Excluded; known differences, migration notes, acceptance tests.
- Re-audit monthly during build and before each release; changes recorded in the parity register changelog.

---

## Appendix B. Prioritised wishlist backlog (scoring template)

Scores are 1–5 starting estimates from the author, to be replaced by Phase 0 research. RICE-style priority = (Reach × Impact × Confidence) ÷ Effort.

| ID | Item | Reach | Impact | Conf. | Effort | RICE | Target |
|----|------|-------|--------|-------|--------|------|--------|
| W01 | Hard spend caps and budgets | 5 | 5 | 4 | 2 | 50 | Phase 1 |
| W02 | Hibernation (no pausing) | 5 | 4 | 3 | 3 | 20 | Phase 2 |
| W03 | Time Machine (undo, row/table restore) | 5 | 5 | 3 | 4 | 19 | Phase 2 |
| W04 | Policy linter, simulator, builder | 4 | 5 | 4 | 3 | 27 | Phase 1–2 |
| W05 | Instant local start | 4 | 4 | 4 | 3 | 21 | Phase 1 |
| W06 | Built-in email / payments / search / flags | 4 | 4 | 3 | 4 | 12 | Phase 2–3 |
| W07 | Describe-your-app (Simple Mode) | 5 | 5 | 2 | 4 | 13 | Phase 2 |
| W08 | Spreadsheet editor, forms, admin generator | 5 | 4 | 4 | 3 | 27 | Phase 1–2 |
| W09 | Plain-language errors and one-click fixes | 5 | 4 | 4 | 2 | 40 | Phase 1 |
| W10 | Request trace with cost | 3 | 4 | 4 | 3 | 16 | Phase 2 |
| W11 | Branches/previews and agent sandboxes | 4 | 5 | 3 | 4 | 15 | Phase 2 |
| W12 | Offline-first sync | 3 | 4 | 2 | 5 | 5 | Phase 4 |
| W13 | Importers/exporters | 4 | 4 | 4 | 3 | 21 | Phase 1–2 |
| W14 | Compliance tooling (DSR, PII, residency) | 3 | 4 | 3 | 3 | 12 | Phase 3 |
| W15 | Index/performance advisor | 4 | 3 | 4 | 2 | 24 | Phase 2 |
| W16 | Multi-language SDKs, OpenAPI | 4 | 3 | 5 | 3 | 20 | Phase 2–3 |
| W17 | Non-engineer roles and masked views | 3 | 4 | 4 | 3 | 16 | Phase 2 |
| W18 | Human support and concierge restore | 3 | 4 | 4 | 2 | 24 | Phase 2 |

Formula check example: W01 = (5 × 5 × 4) ÷ 2 = 50. Effort is 1 (days) to 5 (many months).

---

## Appendix C. Requirement-to-section traceability (summary)

| Wishlist / goal | Requirement families | Subsystem design | Primary tests |
|-----------------|----------------------|------------------|---------------|
| Cost certainty (W01) | ER-CP-010..015, FR-OP-004, NFR-CST-001 | 10.10 | Cost/metering suite; cap overshoot test |
| No pausing (W02) | FR-HB-001..004 | 10.12, 8.3 | Wake latency; lifecycle tests |
| Undo (W03) | FR-TM-001..008, ER-SF-008, NFR-SAFE-001 | 10.15 | Restore drills; row-restore accuracy |
| Policy safety (W04) | FR-PS-001..008, ER-SF-003/004 | 10.14 | Policy corpus; simulator equals execution |
| Instant local (W05) | FR-DX-020..022, NFR-EFF-002 | 11.7, 9.3 | Reference-laptop benchmark; parity suite |
| Batteries included (W06) | FR-EM, FR-PAY, FR-SRCH, FR-FLG, FR-AN, FR-KV, FR-WF | 10.9, 10.7 | Adapter conformance; sandbox flows |
| Simple Mode (W07–W09) | FR-SM-001..053 | 10.13 | Usability tests; plan accuracy evals |
| Agents and AI (W11) | FR-AG-001..006, ER-AI-001..006 | 10.13, 10.12 | Injection red-team; approval tests |
| Offline (W12) | FR-OF-001..006 | n/a (Phase 4) | Partition and conflict tests |
| Portability (W13) | FR-IM-001..004, ER-CP-003..005, NFR-POR-001 | 10.15 | Round-trip CI |
| Compliance (W14) | FR-CO-001..007, NFR-PRI-001 | 10.16, 13 | DSR end-to-end; residency report |
| Isolation and security | NFR-SEC-001..003, FR-RT-004/009, FR-FN-006 | 8.3, 10.16 | Tenant-isolation suite (blocking) |
| Performance and cost efficiency | NFR-PER-001, NFR-EFF-001, FR-FN-008 | 9.4, 12.2 | Benchmark protocol; CI trend gates |

---

## Appendix D. Glossary

| Term | Meaning |
|------|---------|
| **BaaS** | Backend-as-a-Service: managed backend primitives exposed through APIs and tools. |
| **Control plane / data plane** | Management system vs system serving application traffic. |
| **RLS** | Row-Level Security: database policies restricting rows a role can read or write. |
| **CDC** | Change Data Capture: pipeline observing committed database changes. |
| **WAL / LSN** | Write-Ahead Log / Log Sequence Number: Postgres durability log and position. |
| **PITR** | Point-in-Time Recovery: restore to any moment within a retention window. |
| **RPO / RTO** | Recovery Point / Time Objective: acceptable data loss and recovery time. |
| **SLO / SLI** | Service Level Objective / Indicator. |
| **Outbox pattern** | Persist an event in the same transaction as data, then publish asynchronously. |
| **Idempotency** | Repeating an operation with the same key does not repeat side effects. |
| **Tier S / D / E** | Pooled / Dedicated / Enterprise-BYO isolation tiers (Section 8.3). |
| **App Plan** | Typed plan produced by Simple Mode and compiled deterministically into migrations and policies. |
| **Time Machine** | Undo, trash, row history and point-in-time recovery feature family. |
| **Safety Score** | 0–100 plain-language security and resilience rating with fixes. |
| **MCP** | Model Context Protocol: standard way for AI assistants to use tools and data sources. |
| **Isolate** | Lightweight V8 execution context used for fast, dense function execution. |
| **MicroVM** | Minimal virtual machine (e.g., Firecracker-class) for strong isolation of untrusted code. |
| **Parity register** | Versioned list of reference-product capabilities and evidence of compatible implementation. |
| **ADR** | Architecture Decision Record. |
| **RICE** | Reach × Impact × Confidence ÷ Effort prioritisation score. |

---

## Appendix E. Open questions and next actions

| # | Question / action | Owner | By |
|---|-------------------|-------|-----|
| 1 | Confirm product name, trademark clearance and domain; replace codename. | CEO | Week 2 |
| 2 | Run dated Supabase parity audit (Appendix A) and attach evidence. | Product + Eng | Week 3 |
| 3 | Licence review for candidate reuse components; decide open-core boundary (ADR-008). | Legal + Eng | Week 4 |
| 4 | Run benchmark bake-offs for gateway, data API, and realtime density (Section 9.4). | Head Eng | Weeks 3–8 |
| 5 | Choose first cloud/region and object-store provider; negotiate startup credits. | CEO + SRE | Week 3 |
| 6 | Design-partner outreach: 20 developers, 10 no-code builders, 10 non-technical owners. | Product | Weeks 1–4 |
| 7 | Threat model workshop and isolation-suite design for Tier S. | Security | Week 4 |
| 8 | Prototype App Plan compiler and evaluation set for Describe-your-app. | AI lead | Weeks 2–6 |
| 9 | Pricing hypothesis and cost model validated against bake-off results. | CEO + Head Eng | Week 8 |
| 10 | Decide payments/email/SMS providers and sandbox accounts. | Product | Week 6 |

---

## Appendix F. Reference sources for the parity audit

Verify at the time the baseline is frozen. URLs are starting points; this document does not claim an exhaustive, real-time audit.

- Supabase documentation: https://supabase.com/docs
- Product overview: https://supabase.com/docs/guides/getting-started
- Self-hosting: https://supabase.com/docs/guides/self-hosting
- CLI: https://supabase.com/docs/reference/cli
- Database migrations: https://supabase.com/docs/guides/deployment/database-migrations
- Branching: https://supabase.com/docs/guides/deployment/branching
- Auth: https://supabase.com/docs/guides/auth
- Realtime: https://supabase.com/docs/guides/realtime
- Storage: https://supabase.com/docs/guides/storage
- Edge Functions: https://supabase.com/docs/guides/functions
- Database security / RLS: https://supabase.com/docs/guides/database/postgres/row-level-security
- Also review: PostgreSQL documentation (RLS, logical decoding, PITR), OWASP ASVS and Password Storage Cheat Sheet, W3C Trace Context, tus resumable upload protocol, Model Context Protocol specification, and the licences of every reused component.

> **Final note**  
> This specification is a comprehensive planning and architecture baseline. It does not substitute for detailed API specifications, a formal threat model, a verified capability audit, legal review, or a production-readiness review. Before coding, freeze the supported parity scope and attach testable acceptance criteria to every feature.
