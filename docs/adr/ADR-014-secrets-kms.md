# ADR-014 — Secret manager and KMS

- **Status:** PROPOSED (concrete KMS product follows the ADR-009 cloud decision)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** SRS §9.3 prescribes cloud KMS envelope encryption plus a Vault/OpenBao-class store; SECURITY mandates secrets only via the secret-manager interface (SEC-SEC-01), redaction by type (SEC-SEC-02), rotation procedures (SEC-SEC-03), and per-tenant data keys wrapped by KMS master keys (SEC-CRYPTO-02). The codebase already assumes this interface (`crates/common` config/redaction docs reference it).
- **Options:**
  1. **Documented stance (recommended): cloud KMS (envelope) + Vault/OpenBao-class store behind a secret-manager interface; per-tenant data keys; rotation runbooks.** Matches §9.3 and SECURITY §6 exactly.
  2. **Env-var / DB-stored secrets.** Rejected: violates SEC-SEC-01 and audit/rotation requirements; acceptable only for local dev with synthetic values.
- **Decision (proposed, pending acceptance):** Option 1, concretised by ADR-009 (AWS): AWS KMS for envelope encryption with per-tenant data keys wrapped by KMS master keys. The secrets-store product (Secrets Manager vs Vault/OpenBao-class) is still open — named at implementation time with a cost/audit comparison.
- **Consequences:** Easier: rotation, audit, per-tenant keys from day one. Harder: every service must integrate the interface before handling real secrets — no shortcuts (SECURITY §15 prohibitions).
- **Verification:** Rotation tests for JWT keys, API keys, DB credentials (SEC-SEC-03); secret-scan in CI (SEC-SEC-01); no secret material in logs/bundles (tests/security/secrets).
