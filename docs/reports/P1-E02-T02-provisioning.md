# P1-E02-T02 - Tier S provisioning report

Status: draft (latency numbers recorded from the `node-integration` job; see below)
Scope: FR-PL-009 (project creation within the published target), FR-DB-001
(per-project database), FR-SD-001 (secure defaults); SRS 10.2.

## What a project gets

- A dedicated Postgres database named `kestrel_project_<ref>`, derived
  deterministically from the 20-char project ref, so cross-tenant isolation is
  structural (FR-DB-001).
- The secure defaults from `db/project-template/001_secure_defaults.sql`: PUBLIC
  loses `CREATE` on `public` and all rights on the database; `anon`,
  `authenticated` and `service_role` exist with no table grants; a DDL event
  trigger enables RLS on every new `public` table (FR-SD-001).

## How provisioning works

Cold path (`ProjectDatabaseProvisioning.provision`): if the database is absent,
`CREATE DATABASE` it; then a dedicated connection applies the template
(idempotent). Re-running is a no-op for the create and re-applies the idempotent
template, so provisioning is resumable after a crash (SRS 10.2).

Warm path (`TierSWarmDatabasePool`): reserves refs up front (SRS 10.2 step 1
"reserve ... project ref"), provisions each `kestrel_project_<ref>`, and hands
out a ready ref on `acquire`. The only work left at project creation is the
control-plane record. `warm()` tops the reserve back up; `close()` destroys the
databases that were never handed out.

## Control-plane wiring

The durable composition root (`buildRuntime`) constructs the pool over the
Postgres project database provisioner, pre-warms it at startup, exposes it as
`projectDatabasePool`, and closes it before the shared pool. `POST /v1/projects`
uses the pool only for tier S requests without an explicit `ref`: it validates
the org/region first (so invalid requests cannot drain the reserve), acquires a
lease, and creates the project with the leased ref. If the store create fails,
the lease is discarded; a successful create triggers a background `warm()`
top-up. Idempotent replays never acquire, and non-tier-S or explicit-ref
requests bypass the pool. `TierSWarmDatabasePool.discard` destroys only refs it
handed out, and `close()` waits for in-flight reservations before destroying
unclaimed reserves.

## Measured latency

Recorded from the `node-integration` job
(`srs_fr_pl_009__provisioning_latency_is_within_the_tier_s_target`, the
`t.diagnostic` line), ubuntu-latest + postgres:16, single sample per run:

| Path | Operation | Latency |
|------|-----------|---------|
| Cold | create database + apply template | PENDING_CI |
| Warm | acquire a pre-provisioned database | PENDING_CI |

Target (FR-PL-009): p95 <= 60 s for the shared tier. The warm path removes the
`CREATE DATABASE` (the dominant cost) from the request path, which is the SRS
10.2 hypothesis ("seconds with a pre-warmed pool").

## Follow-ups

- Reconcile `desired`/`observed` project database state against the pool
  reserve.
- Collect a real p95 over N samples; the current job records a single sample.
