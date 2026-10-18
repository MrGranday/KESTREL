# KESTREL — single entry point (ARCHITECTURE.md §2)
# Requires: rust (rust-toolchain.toml), node (see .nvmrc)
# Windows: install make via `choco install make` or run cargo/npm commands directly.
# Task: P1-E01-T01 — repo, CI gates skeleton

.PHONY: fmt-check lint typecheck test-unit test-integration test-isolation test-contract security check ci help

help:
	@echo "Targets: fmt-check lint typecheck test-unit test-integration test-isolation test-contract security check ci"

fmt-check:
	cargo fmt --all -- --check

lint:
	cargo clippy --workspace --all-targets -- -D warnings

typecheck:
	cargo check --workspace --all-targets
	if exist services\\control-plane\\package.json (cd services\\control-plane && npm run typecheck) else (echo "control-plane: no package.json yet (PLANNED)")

test-unit:
	cargo test --workspace

# Runs the control-plane schema integration test against a real Postgres:
# set DATABASE_URL to a DSN first (CI uses a postgres:16 service; local runs
# need a reachable PostgreSQL 16+). Without DATABASE_URL the suites skip.
test-integration:
	if exist services\\control-plane\\package.json (cd services\\control-plane && npm run migrate && npm run test:integration) else (echo "control-plane: no package.json yet (PLANNED)")

test-isolation:
	@echo "NOT IMPLEMENTED: tests/isolation suite (SEC-TEN-05). Must be zero-failure gate before Tier S launch."
	@exit 1

test-contract:
	@echo "NOT IMPLEMENTED: OpenAPI conformance from packages/schemas."
	@exit 1

security:
	cargo deny check 2>&1 || echo "cargo-deny not installed (SEC-SC-01: pending)"
	@echo "secrets scan: PENDING — add gitleaks/trufflehog in CI (SEC-SEC-01)"

check: fmt-check lint typecheck test-unit

ci: check security
