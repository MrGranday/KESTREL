# ADR-011 — Control-plane framework

- **Status:** PROPOSED (human acceptance required before building P1-E02; AGENT.md §7)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** The control plane (orgs, projects, keys, billing, audit) is TypeScript per SRS §9.2. SRS §9.3 lists "Fastify/Hono or NestJS"; SRS §10.1 narrows to **Fastify/Hono**, OpenAPI-first, Postgres. Constraints: contract-first OpenAPI (§16.5), allow-list schema validation at every boundary (SEC-CODE-01), shared types with Studio/SDK, fastest iteration (§9.3).
- **Options:**
  1. **Fastify (recommended).** Schema-first: JSON-schema validation built into routing (directly implements SEC-CODE-01 + reject-unknown-fields); mature OpenAPI/plugin ecosystem; long release history. Registry 2026-10-13: `fastify@5.12.5` (2026-09-16, 27d old, MIT; latest 5.12.6 released today, rejected per 14-day rule); ~300 releases, actively maintained.
  2. **Hono.** Minimal, edge-portable, fast. But validation/OpenAPI come from companion middleware rather than the core routing contract; smaller fit to "OpenAPI-first" as specified. Registry 2026-10-13: `hono@4.13.10` (2026-09-28, 15d old, MIT; 4.13.13 is 9d old, rejected); ~412 releases, actively maintained.
  3. **NestJS (rejected).** Allowed by §9.3 but dropped in §10.1; heavier DI/magic contradicts "keep the control plane simple" (A-08) for a seed team.
- **Decision:** Fastify, because its schema-first routing is the closest match to the documented OpenAPI-first + boundary-validation requirements. Choice of minor/patch re-verified at implementation time (14-day rule).
- **Consequences:** Easier: contract-first dev, shared schemas with SDK/Studio, boundary validation for free. Harder: must still add OpenAPI generation + breaking-change detection in CI (§16.5); framework bump policy needed.
- **Verification:** `npm view` facts above (re-check at build time); P1-E02-T01 contract tests generated from OpenAPI; benchmark gate §9.4 does not apply (control plane is not a hot path).
