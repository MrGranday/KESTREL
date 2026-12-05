# Contributing to KESTREL

Thank you for considering a contribution. KESTREL is a Postgres-based
backend-as-a-service built in the open. We want this to be a place where a
first-time contributor can land a documentation fix and an experienced
engineer can help design tenant isolation, the data plane, or the control
plane.

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
For vulnerability reports, follow [SECURITY.md](SECURITY.md) and do not open a
public issue.

## Ways to contribute

- **Good first issues**: small, bounded docs, tests, CLI, and developer
  experience work. Start here if this is your first PR.
- **Intermediate**: one service or crate, with tests and a clear acceptance
  checklist.
- **Advanced**: cross-service architecture, security, performance, and
  platform work. Open an ADR or design note before writing large code.
- **Docs and examples**: runbooks, crate READMEs, SDK examples, and tutorials
  are first-class work.
- **Reviews**: thoughtful review of another contributor's PR is a valuable
  contribution.

Every issue carries `beginner`, `intermediate`, or `advanced`, plus type,
area, and priority labels. The full taxonomy is in
[docs/ISSUE-TAXONOMY.md](docs/ISSUE-TAXONOMY.md).

## Before you start

1. Read [SECURITY.md](SECURITY.md), [CODING_STANDARDS.md](CODING_STANDARDS.md),
   and the relevant phase file in `docs/phases/`.
2. Pick an issue and comment with your plan. Wait for a maintainer to assign
   it so two people do not duplicate work.
3. For a new dependency, service, data store, protocol, or public API shape,
   open an ADR from `docs/adr/ADR-000-template.md` first.

## Setup

Prerequisites:

- Rust stable, pinned by `rust-toolchain.toml` (includes `rustfmt` and
  `clippy`).
- Node from `.nvmrc` (currently 24.19.0).
- PostgreSQL 16 for integration tests (optional locally; CI provides it).
- `make` is optional on Windows. Every Makefile target lists the direct
  command in the README.

```sh
git clone https://github.com/YOUR_USERNAME/KESTREL.git
cd KESTREL

# Rust
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo check --workspace --all-targets
cargo test --workspace

# TypeScript (per package)
cd packages/sdk-js
npm ci
npm run typecheck
npm run lint
npm run format:check
npm test
```

Or use the wrappers:

```sh
make check   # format, lint, typecheck, unit tests
make ci      # check + security placeholders
```

## Branch and commit rules

- Branch from the latest `origin/main`: `task/<ID>-<short-slug>`.
  Examples: `task/P1-E03-T02-rls-tests`, `task/DOCS-contributor-guide`.
- Never commit directly to `main`.
- One task or issue per PR. Keep PRs focused and reviewable.
- Use Conventional Commits with the task ID:
  `feat(data-api): execute planned selects (P1-E03-T02)`.
- Do not force-push a branch under review without telling reviewers.

## Tests are the specification

- Write failing tests first, then implement the smallest change that passes.
- Every behavior change needs tests; docs-only changes need a link check.
- Mandatory cases for a new endpoint or feature are listed in
  [TESTING.md](TESTING.md) section 3: happy path, validation, authn, authz
  (including wrong tenant), limits, idempotency, concurrency, failure
  injection, observability, and backward compatibility where relevant.
- Never delete, skip, or weaken a test to make CI pass.
- Security-critical code (auth, tenancy, crypto, keys, billing, restore)
  requires a qualified human reviewer. AI-assisted review is not enough.

## Security

- Answer the per-change questions in SECURITY.md section 3 in every PR.
- No secrets, tokens, or production data in code, tests, logs, URLs, or
  screenshots.
- Do not add a dependency without checking licence, maintenance, and security
  history. Pin exact versions and wait at least 14 days after release.
- Do not invent cryptographic designs. Stop and ask.

## Pull request process

1. Fill in the PR template.
2. Link the issue with `Closes #<number>`.
3. State the commands you ran and their results.
4. List what is not tested, not measured, or deliberately deferred.
5. Answer the security questions and note any new dependency or permission.
6. Keep CI green. A red or flaky required check blocks merge.
7. Squash merge with a Conventional Commit title when approved.

Review expectations and response targets are in
[docs/REVIEW-POLICY.md](docs/REVIEW-POLICY.md).

## AI-assisted contributions

AI tools are welcome. You remain responsible for every line. If you use an
assistant:

- Read and understand the code before opening the PR.
- Run the tests yourself and report the real output.
- Do not paste unreviewed generated code, fake test results, or invented
  library/API behavior.
- Explain the change in your own words when a reviewer asks.

Low-effort or unexplained generated PRs may be closed.

## Recognition

Contributors are credited in release notes. Sustained, high-quality
contributions can lead to reviewer or maintainer responsibilities; see
[GOVERNANCE.md](GOVERNANCE.md).

## License

By contributing you agree that your contribution is licensed under
Apache-2.0, as described in [LICENSE](LICENSE).
