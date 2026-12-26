# Frequently asked questions

## What is KESTREL?

KESTREL is a Postgres native backend as a service aiming for Supabase class capability parity, plus features requested by developers, no code builders and non technical creators. KESTREL is a working name.

## What does Phase 1 cover?

Phase 1 is described as a shippable end to end backend as a service. Check `ROADMAP.md` and the documentation in `docs` for the current phase scope, what is implemented and what is still planned.

## How does KESTREL relate to Postgres?

Postgres is the database foundation. That means data modelling, migrations and access rules should be planned with Postgres behaviour in mind, rather than treating the database as a generic document store.

## Where should I look for setup instructions?

Start with the README, then check `docs`, `infra` and the service or package you are running. Configuration can differ between local development, self hosting and hosted environments, so use the guide that matches your deployment.

## What should I include in a bug report?

Include the KESTREL version or commit, the app, service or package involved, relevant configuration with secrets removed, steps to reproduce the problem, expected behaviour, actual behaviour and useful logs or error messages.

## How can I contribute or get support?

Read `CONTRIBUTING.md` before opening a pull request and `SUPPORT.md` for support routes. Keep changes focused and update tests and documentation when user visible behaviour changes.
