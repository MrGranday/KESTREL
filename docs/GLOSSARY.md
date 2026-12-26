# Glossary

Plain language definitions for the terms used across KESTREL documentation. This page is a reading aid only. [ARCHITECTURE.md](architecture/ARCHITECTURE.md) is authoritative, and each entry links to the section that defines the term properly. If a definition here and the architecture document ever disagree, the architecture document wins.

Terms are listed in the same order as [ARCHITECTURE.md section 16](architecture/ARCHITECTURE.md#16-glossary).

## Canonical document

The single authoritative version of a piece of information. When several documents mention the same thing, one of them is canonical and the others link to it instead of restating it, so the facts cannot drift apart. See [section 16](architecture/ARCHITECTURE.md#16-glossary).

## Control plane

The part of the system that decides what should happen: policy, scheduling, configuration and coordination. It does not do the work itself. See [section 3](architecture/ARCHITECTURE.md#3-high-level-architecture).

## Data plane

The part of the system that does the work: moving, storing and processing data under the control plane's direction. See [section 3](architecture/ARCHITECTURE.md#3-high-level-architecture).

## Provider

An external service or backend that KESTREL talks to through a defined interface, so one provider can be swapped for another without changing the rest of the system. See [section 4](architecture/ARCHITECTURE.md#4-component-boundaries).

## Capability

A single thing a component or provider is able to do, declared explicitly so callers can check for it instead of assuming it. See [section 4](architecture/ARCHITECTURE.md#4-component-boundaries).

## Adapter

A small component that translates between KESTREL's own interface and a provider's interface, keeping provider specific details in one place. See [section 4](architecture/ARCHITECTURE.md#4-component-boundaries).

## Policy

A rule that governs what the system may do, for example who may perform an action or which provider may be used. Policy is checked before an action runs, not after. See [section 6](architecture/ARCHITECTURE.md#6-data-flow).

## Trust boundary

A line in the architecture where data or control passes from a more trusted area to a less trusted one, or the reverse. Anything crossing a trust boundary is validated. See [section 7](architecture/ARCHITECTURE.md#7-security-architecture).

## Threat model

A written account of what the system protects, who might attack it, and how, used to decide which defences are worth building. See [section 7](architecture/ARCHITECTURE.md#7-security-architecture).

## ADR

Architecture Decision Record. A short document recording one significant decision, the alternatives considered, and the consequences, kept under `docs/adr/`. See [section 16](architecture/ARCHITECTURE.md#16-glossary).

## Gate

A check that must pass before work can proceed, for example a test suite, a lint run or a review requirement before merge. See [CONTRIBUTOR-GUIDE.md](CONTRIBUTOR-GUIDE.md).

## Phase

A planned stage of the project with a defined scope and exit criteria, documented under `docs/phases/`. See [section 16](architecture/ARCHITECTURE.md#16-glossary).

## Spec

A specification document under `docs/spec/` describing intended behaviour precisely enough to implement and test against. See [section 16](architecture/ARCHITECTURE.md#16-glossary).

## Invariant

A property that must always hold, no matter what input arrives. Invariants are stated explicitly so tests can assert them and reviewers can check them. See [section 6](architecture/ARCHITECTURE.md#6-data-flow).

## Idempotent

An operation that can be safely repeated: running it twice has the same effect as running it once. This matters whenever a request might be retried. See [section 6](architecture/ARCHITECTURE.md#6-data-flow).

## Fail closed

When something goes wrong, the system denies or stops rather than allowing the action through. The safe outcome is the default outcome. See [section 7](architecture/ARCHITECTURE.md#7-security-architecture).
