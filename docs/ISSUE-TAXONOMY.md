# Issue Taxonomy

Every issue should carry at least one label from the experience, type,
priority, and area groups. Untagged issues are labeled `triage`.

## Experience

| Label | Meaning |
|---|---|
| `beginner` | Small, well-scoped; docs, tests, CLI polish |
| `intermediate` | One crate or service, with tests and clear acceptance |
| `advanced` | Cross-service, security, performance, or architecture |

## Type

| Label | Meaning |
|---|---|
| `bug` | Something is broken |
| `enhancement` | New feature or improvement |
| `documentation` | Docs-only change |
| `test` | Test coverage or harness work |
| `refactor` | No external behavior change |
| `chore` | Build, tooling, maintenance |
| `performance` | Speed, memory, load |
| `security` | Security hardening or vulnerability |

## Priority

`priority: critical`, `priority: high`, `priority: medium`, `priority: low`.

## Area

`gateway`, `data-api`, `control-plane`, `sdk`, `policy-linter`, `migrate`,
`cli`, `studio`, `test-kit`, `schemas`, `infrastructure`, `observability`,
`reliability`, `privacy`, `auth`, `realtime`, `storage`, `billing`, `ai`,
`accessibility`, `database`, `sql`, `rust`, `typescript`, `release`, `ci`,
`dependencies`, `dx`, `community`, `enterprise`.

## Status

| Label | Meaning |
|---|---|
| `good first issue` | Curated for a first contribution |
| `help wanted` | Maintainers want outside help |
| `triage` | Not yet classified |
| `epic` | Tracks a multi-issue workstream |

## Milestones

- Contributor Experience
- Phase 1 - Core MVP
- Phase 2 - Differentiation
- Phase 3 - Full backend
- Phase 4 - Scale and Enterprise

## What makes a good issue

- A problem statement, not only a solution.
- Bounded acceptance criteria.
- The files or areas likely involved.
- The tests expected.
- Security notes when the change touches a sensitive path.
- A clear experience level and priority.
