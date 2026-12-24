# Roadmap

KESTREL is built in phases. The authoritative technical plan is the phase
files in `docs/phases/` and the requirement IDs in
`docs/spec/SRS_v2.1.md`. This roadmap is the friendly summary.

Status values: **Shipped**, **In progress**, **Next**, **Planned**.

## Phase 0 - Discovery

- [x] Initial architecture, security, and coding standards
- [x] ADR set drafted and accepted (some legal countersigns outstanding)
- [ ] Dated parity register and benchmark evidence

## Phase 1 - Core MVP

Goal: protected CRUD locally and in one managed region, with tenant
isolation and measured latency.

| Area | Status | Track |
|---|---|---|
| Repo, CI, and IaC skeleton | In progress | `label:infrastructure` |
| Control plane, keys, audit | In progress | `label:control-plane` |
| Gateway and data API planner | In progress | `label:gateway`, `label:data-api` |
| Auth service | Next | `label:auth` |
| CLI and migrations | In progress | `label:cli`, `label:migrate` |
| Tenant isolation gate | Next | `label:security`, `label:testing` |

## Phase 2 - Differentiation

Goal: public beta with branches, Time Machine, Simple Mode, and safe agents.

- Branches and deploy DAG
- Policy simulator and generated tests
- Time Machine and hibernation
- Simple Mode plan compiler
- MCP server and scoped agent sandboxes

## Phase 3 - Full backend

Goal: GA for Tier S/D with storage, realtime, functions, jobs, and SDKs.

- Storage buckets and signed URLs
- Realtime policy-authorised channels
- Functions sandbox and triggers
- Jobs, cron, and workflows
- Python, Swift, Kotlin, and Dart SDKs

## Phase 4 - Scale and enterprise

Goal: enterprise contracts with SSO, compliance evidence, and multi-region.

- Tier E and BYO-cloud
- SAML/SCIM, audit export, customer-managed keys
- Read replicas and partitioning
- Retention, DSR tooling, and compliance evidence
- Marketplace and enterprise support processes

## How to help

Pick an issue matching your experience level or open a design discussion for
a roadmap gap. See [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/GOOD-FIRST-ISSUES.md](docs/GOOD-FIRST-ISSUES.md).
