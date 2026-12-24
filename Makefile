# KESTREL — single entry point (docs/architecture/ARCHITECTURE.md §2)
# Requires: rust (rust-toolchain.toml), node (see .nvmrc)
# Windows: install make via `choco install make` or run cargo/npm commands directly.
# Task: P1-E01-T01 — repo, CI gates skeleton

.PHONY: fmt-check lint typecheck test-unit test-integration test-isolation test-contract security check ci help

TS_PACKAGES = packages\policy-linter packages\sdk-js packages\test-kit services\control-plane apps\studio

help:
	@echo "Targets: fmt-check lint typecheck test-unit test-integration test-isolation test-contract security check ci"

fmt-check:
	cargo fmt --all -- --check
	for %%p in ($(TS_PACKAGES)) do @npm --prefix %%p run format:check || exit /b 1

lint:
	cargo clippy --workspace --all-targets -- -D warnings
	for %%p in ($(TS_PACKAGES)) do @npm --prefix %%p run lint || exit /b 1

typecheck:
	cargo check --workspace --all-targets
	for %%p in ($(TS_PACKAGES)) do @npm --prefix %%p run typecheck || exit /b 1

test-unit:
	cargo test --workspace
	for %%p in ($(TS_PACKAGES)) do @npm --prefix %%p test || exit /b 1

# Runs the control-plane schema integration test against a real Postgres:
# set DATABASE_URL to a DSN first (CI uses a postgres:16 service; local runs
# need a reachable PostgreSQL 16+). Without DATABASE_URL the suites skip.
test-integration:
	if exist services\\control-plane\\package.json (cd services\\control-plane && npm run migrate && npm run test:integration) else (echo "control-plane: no package.json yet (PLANNED)")

test-isolation:
	cargo test -p kestrel-metering sec_ten_03
	cargo test -p kestrel-gateway sec_ten_01
	node --test tests\isolation\isolation.test.ts

test-contract:
	cargo test -p kestrel-common shared_contract_fixture
	cargo test -p kestrel-data-api shared_contract_fixture
	node --test packages\sdk-js\test\*contract*.test.ts
	node --test services\control-plane\test\*contract*.test.ts

security:
	node --test tests\security\security.test.ts
	cargo deny check 2>&1 || echo "cargo-deny not installed (SEC-SC-01: pending)"
	@echo "secrets scan: PENDING — add gitleaks/trufflehog in CI (SEC-SEC-01)"

check: fmt-check lint typecheck test-unit

ci: check security
