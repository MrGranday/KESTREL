# Contributor Guide

This is the deeper, step-by-step path from "I want to help" to "my PR is
merged". If you only read one document, read
[CONTRIBUTING.md](../CONTRIBUTING.md) first; this guide expands it.

## 1. Pick your path

| If you are... | Start with | Labels |
|---|---|---|
| New to open source | Docs, tests, small CLI fixes | `good first issue`, `beginner` |
| Comfortable with Rust | Gateway, data API, migrations | `beginner`, `intermediate`, `rust` |
| Comfortable with TypeScript | Control plane, SDK, Studio, linter | `beginner`, `intermediate`, `typescript` |
| Interested in security | Threat models, isolation tests, auth | `security`, `intermediate`, `advanced` |
| Interested in infrastructure | OpenTofu, CI, releases, observability | `infrastructure`, `ci`, `release` |

Browse live filters:

- Beginner issues
- Intermediate issues
- Advanced issues
- Good first issues

## 2. Claim the issue

Comment with a short plan:

> I'd like to work on this. I plan to add the parser tests first, then wire
> the rule into the existing dispatcher. I will run `make check` and the
> package tests.

A maintainer will assign it. Do not start a large PR on an issue someone else
has claimed.

## 3. Set up the workspace

```sh
git clone https://github.com/YOUR_USERNAME/KESTREL.git
cd KESTREL
git remote add upstream https://github.com/MrGranday/KESTREL.git
git fetch upstream
git merge --ff-only upstream/main

# Rust gates
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# TypeScript gate for the package you touch
cd services/control-plane
npm ci
npm run typecheck
npm run lint
npm test
```

For integration tests, set `DATABASE_URL` to a PostgreSQL 16 database. The
suite skips cleanly when it is absent.

## 4. Write the tests first

- Name tests with the requirement or task ID.
- Cover the happy path plus the mandatory cases in TESTING.md section 3.
- For data paths, add a cross-tenant negative test.
- For parsers, add adversarial and fuzz-style cases.
- Never weaken a test to pass.


## Live issue filters

These links open the live issue list filtered by label, so they stay current as issues are opened and closed:

- [Beginner issues](https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Abeg)
- [Intermediate issues](https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Aintermediate)
- [Advanced issues](https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3Aadvanced)
- [Good first issues](https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
- [Unassigned good first issues](https://github.com/MrGranday/KESTREL/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+no%3Aassignee)

New to the project vocabulary? Start with the [glossary](GLOSSARY.md), then come back here and claim an issue.

## 5. Implement in small steps

- Keep the public surface typed and bounded.
- Fail closed on invalid state.
- Do not add a dependency without an ADR and licence check.
- Update `ARCHITECTURE.md`, `MEMORY.md`, and runbooks when reality changes.

## 6. Open the PR

Use the PR template. Include:

- the linked issue (`Closes #...`);
- the exact commands you ran and their pass/fail output;
- the security questions answered;
- what is not tested or deferred;
- screenshots for Studio changes.

## 7. Respond to review

- Push fixes as new commits while review is active.
- Ask questions when feedback is unclear.
- If a reviewer asks for a design change, discuss it before rewriting.
- Do not merge your own PR unless you are a maintainer and the policy allows
  it.

## 8. After merge

- Delete the branch.
- Watch CI on `main`.
- Help triage the next issue or review someone else's PR.

## Getting unstuck

- Re-read the relevant phase task and `AGENT.md` stop-and-ask conditions.
- Ask in the issue with the exact command and error.
- If a gate is wrong, open an issue; do not bypass hooks.
