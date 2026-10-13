# ADR-012 — Platform-user authentication (Studio/CLI users)

- **Status:** PROPOSED (human decision required; blocks control-plane auth routes)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** Platform identities (humans using Studio/CLI) are separate from application end users (SRS FR-AU-005; ARCHITECTURE.md §7). Privileged platform roles require MFA/hardware keys and step-up auth (SECURITY SEC-AUTHN-04, SEC-AUTHZ-05). The SRS does not prescribe a provider, so this ADR frames the choice without inventing one.
- **Options:**
  1. **Vetted external IdP (OIDC).** Less custom auth code to get wrong; MFA/WebAuthn/passkeys and session management come from a reviewed implementation. Trade-offs: vendor dependency + cost (SSO MAU meters, FR-AU-008); provider JWTs must be validated with issuer/audience/JWKS checks (SEC-AUTHN-05); exit plan needed.
  2. **Dogfood our own auth service.** Validates the product and avoids a vendor. Trade-offs: bootstrapping paradox (the auth service must exist before the control plane that provisions it); delays P1-E02; the highest-risk code (auth) ships before it has protected anything.
  3. **Deferral (current state).** Control-plane auth routes, Studio sessions, and CLI login stay unbuilt.
- **Decision:** None yet — awaiting human choice. Either way: MFA for privileged roles, short-lived asymmetric tokens via JWKS (SEC-SESS-01/02), uniform auth responses (SEC-AUTHN-03), full audit events (SEC-LOG-02).
- **Consequences:** Until Accepted: P1-E02-T01 auth routes, P1-E07 Studio sessions, and FR-PL-001 (platform account lifecycle) stay blocked. No session/token code beyond the already-scoped SDK header transport.
- **Verification:** Auth conformance + abuse-test suites (SRS §15) against the chosen option; MFA/step-up flows demonstrated before any production use.
