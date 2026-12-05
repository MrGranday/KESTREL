# Governance

KESTREL is an open-source project licensed under Apache-2.0. This document
describes how decisions are made and how contributors earn responsibility.

## Principles

1. **Security and tenant isolation are non-negotiable.** A feature that
   weakens them does not ship.
2. **Tests are the specification.** Behavior without a test is not done.
3. **Boring, explicit decisions.** New dependencies, services, stores,
   protocols, and public API shapes need an ADR.
4. **Honest claims.** We do not claim certification, compliance, or "zero
   vulnerabilities" before evidence exists.
5. **Respectful, inclusive collaboration.** The Code of Conduct applies to
   every space.

## Roles

| Role | Responsibilities |
|---|---|
| Contributor | Opens issues and PRs, writes tests, reviews when asked |
| Reviewer | Reviews PRs in an area, helps triage, mentors newcomers |
| Maintainer | Merges, manages releases and security reports, sets roadmap |
| Security reviewer | Reviews auth, tenancy, crypto, keys, billing, and restore changes |

Current maintainers are listed in [MAINTAINERS.md](MAINTAINERS.md).

## Decision making

- **Routine changes** (bug fixes, docs, tests, small features): lazy
  consensus. A maintainer approves and CI passes.
- **Architecture and public contracts**: an ADR is opened, discussed, and
  marked Accepted by a maintainer before implementation.
- **Security-critical changes**: at least one qualified human reviewer, in
  addition to CI. The author cannot self-approve.
- **Roadmap and releases**: maintainers decide in public issues, using the
  phase plans and project priorities.

If consensus cannot be reached, the maintainers make the final decision and
record the rationale in the issue or ADR.

## Becoming a reviewer or maintainer

Sustained, high-quality contributions and reviews are the path. A contributor
may be invited after:

- multiple merged PRs that follow the standards and include tests;
- thoughtful reviews of other contributors' work;
- reliable communication and adherence to the Code of Conduct.

A maintainer nomination is made by an existing maintainer and accepted by
lazy consensus of the maintainers. Security reviewer status additionally
requires demonstrated security judgment in the relevant area.

## Releases and compatibility

- Public APIs, SDKs, configuration keys, and error codes are versioned.
- Breaking changes require a deprecation period and a documented migration.
- Release notes credit contributors and link to the relevant issues.

## Changes to this document

Open a PR with the proposed change and rationale. Governance changes require
maintainer approval.
