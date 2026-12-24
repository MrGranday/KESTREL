# ADR-012 — Platform-user authentication (Studio/CLI users)

- **Status:** ACCEPTED 2026-10-13 (IdP first, selective dogfood; IdP product still open)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** Platform identities (humans using Studio/CLI) are separate from application end users (SRS FR-AU-005; docs/architecture/ARCHITECTURE.md §7). Privileged platform roles require MFA/hardware keys and step-up auth (SECURITY SEC-AUTHN-04, SEC-AUTHZ-05). Human decision (2026-10-13): **external IdP first; dogfood our own auth service selectively** (non-critical surfaces only, after the auth service is proven).
- **Options:**
  1. **External IdP first, selective dogfooding (human-chosen).** Platform login via a vetted OIDC IdP from day one; own auth service adopted only for selected low-risk surfaces after it passes conformance + abuse suites. Trade-offs: vendor dependency + cost (SSO MAU meters, FR-AU-008); provider JWTs validated with issuer/audience/JWKS checks (SEC-AUTHN-05); exit plan needed.
  2. **Dogfood first.** Rejected as default: bootstrapping paradox (auth service must exist before the control plane that provisions it); delays P1-E02.
- **Decision (proposed, pending acceptance):** Option 1. Non-negotiable either way: MFA for privileged roles, short-lived asymmetric tokens via JWKS (SEC-SESS-01/02), uniform auth responses (SEC-AUTHN-03), full audit events (SEC-LOG-02). The specific IdP product is still open — named at implementation time with licence/cost review.
- **Consequences:** On acceptance: P1-E02-T01 auth routes unblock against the chosen IdP; dogfood surfaces proposed case-by-case (each needs its own threat review). No session/token code beyond the already-scoped SDK header transport until then.
- **Verification:** Auth conformance + abuse-test suites (SRS §15) against the chosen IdP; MFA/step-up flows demonstrated before any production use.
