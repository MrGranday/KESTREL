/**
 * Control-plane schema integration test (needs a real Postgres).
 *
 * Runs `runMigrations` against DATABASE_URL, then asserts the schema enforces
 * the SRS §11.2 invariants (types, defaults, CHECK allow-lists, FKs, uniqueness)
 * — defence in depth behind the API validation. Skipped when DATABASE_URL is
 * unset (local dev / the Windows CI job); the dedicated Postgres CI job runs it.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { runMigrations } from "../src/migrations.ts";

const dsn = process.env["DATABASE_URL"];
const integration = dsn === undefined || dsn.length === 0 ? describe.skip : describe;
const connectionString = dsn ?? "";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function expectPgCode(
  run: () => Promise<unknown>,
  code: string,
  label: string,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    assert.equal((error as { code?: string }).code, code, `${label}: expected ${code}`);
    return;
  }
  assert.fail(`${label}: expected a Postgres error ${code}`);
}

await integration("control-plane schema (integration)", async () => {
  const pool = new Pool({ connectionString });
  let orgId = "";

  before(async () => {
    await runMigrations(pool);
    await pool.query(
      "TRUNCATE project_api_key_material, idempotency_keys, operations, audit_events, project_api_keys, projects, organizations RESTART IDENTITY CASCADE",
    );
    const org = await pool.query<{ id: string }>(
      "INSERT INTO organizations (name) VALUES ($1) RETURNING id",
      ["Acme"],
    );
    orgId = org.rows[0]?.id ?? "";
  });

  after(async () => {
    await pool.end();
  });

  await it("fr_db_005__migrations_are_idempotent", async () => {
    const applied = await runMigrations(pool);
    assert.deepEqual(applied, []);
  });

  await it("srs_11_2__organization_defaults_and_shape", async () => {
    const created = await pool.query<{ id: string; plan: string; created_at: Date }>(
      "INSERT INTO organizations (name) VALUES ($1) RETURNING id, plan, created_at",
      ["Beta"],
    );
    const row = created.rows[0];
    assert.match(row?.id ?? "", UUID);
    assert.equal(row?.plan, "free");
    assert.ok(row?.created_at instanceof Date);
  });

  await it("srs_11_2__organization_constraints_reject_bad_rows", async () => {
    await expectPgCode(
      () => pool.query("INSERT INTO organizations (id, name) VALUES ($1, $2)", [orgId, "Dup"]),
      "23505",
      "duplicate id",
    );
    await expectPgCode(
      () => pool.query("INSERT INTO organizations (name) VALUES ($1)", ["x".repeat(129)]),
      "23514",
      "name too long",
    );
  });

  await it("srs_11_2__project_defaults_and_uuid", async () => {
    const created = await pool.query<{
      id: string;
      lifecycle: string;
      generation: string;
      desired: unknown;
    }>(
      `INSERT INTO projects (org_id, ref, name, region, tier)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, lifecycle, generation, desired`,
      [orgId, "abcdefghij0123456789", "Proj", "eu-central-1", "S"],
    );
    const row = created.rows[0];
    assert.match(row?.id ?? "", UUID);
    assert.equal(row?.lifecycle, "provisioning");
    assert.equal(row?.generation, "1");
    assert.deepEqual(row?.desired, {});
  });

  await it("srs_11_2__project_constraints_reject_bad_rows", async () => {
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO projects (org_id, ref, name, region, tier) VALUES ($1,$2,$3,$4,$5)",
          [
            "00000000-0000-4000-8000-000000000000",
            "abcdefghij012345678a",
            "Proj",
            "eu-central-1",
            "S",
          ],
        ),
      "23503",
      "unknown org",
    );
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO projects (org_id, ref, name, region, tier) VALUES ($1,$2,$3,$4,$5)",
          [orgId, "SHORT", "Proj", "eu-central-1", "S"],
        ),
      "23514",
      "bad ref shape",
    );
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO projects (org_id, ref, name, region, tier) VALUES ($1,$2,$3,$4,$5)",
          [orgId, "abcdefghij012345678a", "Proj", "eu-central-1", "X"],
        ),
      "23514",
      "bad tier",
    );
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO projects (org_id, ref, name, region, tier) VALUES ($1,$2,$3,$4,$5)",
          [orgId, "abcdefghij0123456789", "Proj", "eu-central-1", "D"],
        ),
      "23505",
      "duplicate ref",
    );
  });

  await it("srs_11_2__key_constraints_and_project_fk", async () => {
    const project = await pool.query<{ id: string }>(
      `INSERT INTO projects (org_id, ref, name, region, tier)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [orgId, "abcdefghij012345678b", "Keys", "eu-central-1", "D"],
    );
    const projectId = project.rows[0]?.id ?? "";
    await expectPgCode(
      () =>
        pool.query("INSERT INTO project_api_keys (project_id, kind, name) VALUES ($1,$2,$3)", [
          projectId,
          "master",
          "default",
        ]),
      "23514",
      "bad kind",
    );
    await expectPgCode(
      () =>
        pool.query("INSERT INTO project_api_keys (project_id, kind, name) VALUES ($1,$2,$3)", [
          "00000000-0000-4000-8000-000000000000",
          "secret",
          "default",
        ]),
      "23503",
      "unknown project",
    );
    const created = await pool.query<{ status: string }>(
      "INSERT INTO project_api_keys (project_id, kind, name) VALUES ($1,$2,$3) RETURNING status",
      [projectId, "secret", "default"],
    );
    assert.equal(created.rows[0]?.status, "active");
  });

  await it("srs_11_1__audit_status_check_and_outcome_default", async () => {
    const created = await pool.query<{ outcome: string }>(
      "INSERT INTO audit_events (actor, action, target) VALUES ($1,$2,$3) RETURNING outcome",
      ["system", "org.created", orgId],
    );
    assert.equal(created.rows[0]?.outcome, "success");
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO audit_events (actor, action, target, to_status) VALUES ($1,$2,$3,$4)",
          ["system", "project.transition", orgId, "bogus"],
        ),
      "23514",
      "bad to_status",
    );
  });

  await it("srs_11_2__operations_idempotency_pair_is_unique", async () => {
    const project = await pool.query<{ id: string }>(
      `INSERT INTO projects (org_id, ref, name, region, tier)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [orgId, "abcdefghij012345678c", "Ops", "eu-central-1", "E"],
    );
    const projectId = project.rows[0]?.id ?? "";
    await pool.query(
      "INSERT INTO operations (project_id, kind, idempotency_key, state) VALUES ($1,$2,$3,$4)",
      [projectId, "provision", "idem_x", "pending"],
    );
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO operations (project_id, kind, idempotency_key, state) VALUES ($1,$2,$3,$4)",
          [projectId, "provision", "idem_x", "pending"],
        ),
      "23505",
      "duplicate idempotency key",
    );
  });

  await it("fr_api_013__key_material_hash_is_hex_and_one_per_key", async () => {
    const project = await pool.query<{ id: string }>(
      `INSERT INTO projects (org_id, ref, name, region, tier)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [orgId, "abcdefghij012345678e", "Material", "eu-central-1", "S"],
    );
    const projectId = project.rows[0]?.id ?? "";
    const key = await pool.query<{ id: string }>(
      "INSERT INTO project_api_keys (project_id, kind, name) VALUES ($1,$2,$3) RETURNING id",
      [projectId, "publishable", "web"],
    );
    const keyId = key.rows[0]?.id ?? "";
    const hash = "a".repeat(64);
    await pool.query("INSERT INTO project_api_key_material (key_hash, key_id) VALUES ($1,$2)", [
      hash,
      keyId,
    ]);
    await expectPgCode(
      () =>
        pool.query("INSERT INTO project_api_key_material (key_hash, key_id) VALUES ($1,$2)", [
          "b".repeat(64),
          keyId,
        ]),
      "23505",
      "one material row per key",
    );
    await expectPgCode(
      () =>
        pool.query("INSERT INTO project_api_key_material (key_hash, key_id) VALUES ($1,$2)", [
          "not-hex",
          keyId,
        ]),
      "23514",
      "non-hex hash",
    );
    await expectPgCode(
      () =>
        pool.query("INSERT INTO project_api_key_material (key_hash, key_id) VALUES ($1,$2)", [
          "c".repeat(64),
          "00000000-0000-4000-8000-000000000000",
        ]),
      "23503",
      "unknown key",
    );
  });

  await it("srs_11_4__idempotency_keys_pk_and_nullable_response", async () => {
    const expires = new Date(1_700_086_400_000);
    await pool.query(
      "INSERT INTO idempotency_keys (scope, key, request_hash, response, expires_at) VALUES ($1,$2,$3,$4,$5)",
      ["orgs.create", "k1", "h1", null, expires],
    );
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO idempotency_keys (scope, key, request_hash, response, expires_at) VALUES ($1,$2,$3,$4,$5)",
          ["orgs.create", "k1", "h2", "r", expires],
        ),
      "23505",
      "duplicate (scope, key)",
    );
    await expectPgCode(
      () =>
        pool.query(
          "INSERT INTO idempotency_keys (scope, key, request_hash, expires_at) VALUES ($1,$2,$3,$4)",
          ["", "k", "h", expires],
        ),
      "23514",
      "empty scope",
    );
  });
});
