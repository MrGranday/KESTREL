/**
 * PgIdempotencyStore integration test (needs a real Postgres).
 *
 * Proves the durable idempotency contract (SRS §11.4) over the
 * `idempotency_keys` table: start/complete/replay, hash conflict, in-flight,
 * expiry takeover, abort, scope independence and expired-row pruning. Skipped
 * without DATABASE_URL; the dedicated Postgres CI job runs it.
 */

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { InputError } from "../src/errors.ts";
import { runMigrations } from "../src/migrations.ts";
import { PgIdempotencyStore } from "../src/pg-idempotency.ts";

const dsn = process.env["DATABASE_URL"];
const integration = dsn === undefined || dsn.length === 0 ? describe.skip : describe;
const connectionString = dsn ?? "";

const NOW = 1_700_000_000_000;

await integration("PgIdempotencyStore (integration, P1-E02-T01)", async () => {
  const pool = new Pool({ connectionString });

  before(async () => {
    await runMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE idempotency_keys");
  });

  after(async () => {
    await pool.end();
  });

  function store(windowMs = 1000): PgIdempotencyStore {
    return new PgIdempotencyStore({ pool, windowMs });
  }

  await it("srs_11_4__start_complete_and_replay", async () => {
    const s = store();
    assert.deepEqual(await s.begin("orgs.create", "k1", "h1", NOW), { kind: "started" });
    assert.equal(await s.complete("orgs.create", "k1", "resp-1", NOW + 1), true);
    assert.deepEqual(await s.begin("orgs.create", "k1", "h1", NOW + 2), {
      kind: "replay",
      response: "resp-1",
    });
  });

  await it("srs_11_4__same_key_different_hash_conflicts", async () => {
    const s = store();
    await s.begin("a", "k", "h1", NOW);
    assert.deepEqual(await s.begin("a", "k", "h2", NOW + 1), { kind: "conflict" });
  });

  await it("srs_11_4__in_flight_key_is_in_progress", async () => {
    const s = store();
    assert.deepEqual(await s.begin("a", "k", "h1", NOW), { kind: "started" });
    assert.deepEqual(await s.begin("a", "k", "h1", NOW + 1), { kind: "in_progress" });
  });

  await it("srs_11_4__expired_key_is_taken_over", async () => {
    const s = store(1000);
    await s.begin("a", "k", "h1", NOW);
    await s.complete("a", "k", "old", NOW);
    // Exactly on the deadline is expired (window is half-open).
    assert.deepEqual(await s.begin("a", "k", "h1", NOW + 1000), { kind: "started" });
    assert.equal(await s.complete("a", "k", "new", NOW + 1000), true);
    assert.deepEqual(await s.begin("a", "k", "h1", NOW + 1001), {
      kind: "replay",
      response: "new",
    });
    assert.deepEqual(await s.begin("a", "k", "h2", NOW + 1001), { kind: "conflict" });
  });

  await it("srs_11_4__complete_after_expiry_and_unknown_is_false", async () => {
    const s = store(1000);
    await s.begin("a", "k", "h1", NOW);
    assert.equal(await s.complete("a", "k", "x", NOW + 5000), false);
    assert.equal(await s.complete("a", "never-begun", "x", NOW), false);
  });

  await it("fr_pl_003__abort_releases_only_in_flight_unexpired", async () => {
    const s = store();
    await s.begin("a", "k", "h1", NOW);
    assert.equal(await s.abort("a", "k", NOW + 1), true);
    assert.deepEqual(await s.begin("a", "k", "h1", NOW + 2), { kind: "started" });
    await s.complete("a", "k", "resp", NOW + 3);
    assert.equal(await s.abort("a", "k", NOW + 4), false);
    assert.deepEqual(await s.begin("a", "k", "h1", NOW + 5), {
      kind: "replay",
      response: "resp",
    });
    assert.equal(await s.abort("missing", "k", NOW + 5), false);
  });

  await it("srs_11_4__scopes_are_independent", async () => {
    const s = store();
    assert.deepEqual(await s.begin("a", "k", "h", NOW), { kind: "started" });
    assert.deepEqual(await s.begin("b", "k", "h", NOW), { kind: "started" });
  });

  await it("sec_code_07__expired_rows_are_pruned_on_the_next_claim", async () => {
    const s = store(1000);
    await s.begin("a", "old", "h", NOW);
    await s.begin("a", "new", "h", NOW + 5000);
    const remaining = await pool.query<{ n: string }>("SELECT count(*) AS n FROM idempotency_keys");
    assert.equal(remaining.rows[0]?.n, "1");
  });

  await it("sec_code_08__invalid_inputs_fail_closed", async () => {
    const s = store();
    await assert.rejects(s.begin("", "k", "h", NOW), InputError, "empty scope");
    await assert.rejects(s.begin("a", "k".repeat(129), "h", NOW), InputError, "long key");
    await assert.rejects(s.begin("a", "k", "h", -1), InputError, "negative now");
    await assert.rejects(s.complete("a", "k", 42, NOW), InputError, "non-string response");
    await assert.rejects(s.abort("a", "k", Number.NaN), InputError, "NaN now");
    assert.throws(() => new PgIdempotencyStore({ pool, windowMs: 0 }), InputError);
  });
});
