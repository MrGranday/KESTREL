/**
 * Project database provisioning over real Postgres (P1-E02-T02) - needs a
 * database server. Proves FR-DB-001 (each project gets its own database, so
 * tenants are isolated by construction) and FR-SD-001 (the secure-defaults
 * template is applied: new public tables get RLS automatically and carry no
 * default grants to client roles). Also proves SRS 10.2 resumability.
 *
 * Skipped without DATABASE_URL (local dev and the Windows CI job); run by the
 * `node-integration` job (ubuntu + postgres:16).
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { TierSWarmDatabasePool } from "../src/project-database-pool.ts";
import {
  PgProjectDatabaseAdmin,
  ProjectDatabaseProvisioning,
  pgProjectDatabaseConnector,
  projectDatabaseName,
  type ProjectDatabaseConnection,
} from "../src/project-database.ts";
import { readProjectTemplate } from "../src/project-template.ts";

const dsn = process.env["DATABASE_URL"];
const integration = dsn === undefined || dsn.length === 0 ? describe.skip : describe;
const connectionString = dsn ?? "";

const REF_A = "aaaaaaaaaaaaaaaaaaaa";
const REF_B = "bbbbbbbbbbbbbbbbbbbb";
const REF_C = "cccccccccccccccccccc";
const REF_D = "dddddddddddddddddddd";
const CLEANUP_REFS = [REF_A, REF_B, REF_C, REF_D];

async function rows<T extends object>(conn: ProjectDatabaseConnection, sql: string): Promise<T[]> {
  const result = (await conn.query(sql)) as { rows: T[] };
  return result.rows;
}

await integration("project database provisioning (integration, P1-E02-T02)", async () => {
  const pool = new Pool({ connectionString });
  const connect = pgProjectDatabaseConnector(pool);
  const admin = new PgProjectDatabaseAdmin(pool);
  let provisioner: ProjectDatabaseProvisioning;

  before(async () => {
    provisioner = new ProjectDatabaseProvisioning({
      admin,
      connect,
      template: await readProjectTemplate(),
    });
    for (const ref of CLEANUP_REFS) {
      await provisioner.destroy(ref).catch(() => undefined);
    }
  });

  after(async () => {
    for (const ref of CLEANUP_REFS) {
      await provisioner.destroy(ref).catch(() => undefined);
    }
    await pool.end();
  });

  await it("srs_fr_db_001__projects_receive_separate_databases", async () => {
    const a = await provisioner.provision(REF_A);
    const b = await provisioner.provision(REF_B);
    assert.equal(a.name, projectDatabaseName(REF_A));
    assert.equal(b.name, projectDatabaseName(REF_B));
    assert.notEqual(a.name, b.name);
    assert.equal(a.created, true);
    assert.equal(b.created, true);

    const connA = await connect(a.name);
    const connB = await connect(b.name);
    try {
      await connA.query("CREATE TABLE public.widgets (id int PRIMARY KEY, label text)");
      await connA.query("INSERT INTO public.widgets (id, label) VALUES (1, 'a-only')");

      const inA = await rows<{ n: number }>(connA, "SELECT count(*)::int AS n FROM public.widgets");
      assert.equal(inA[0]?.n, 1);

      // A different ref is a different database: the table simply is not there.
      const absent = await rows<{ t: string | null }>(
        connB,
        "SELECT to_regclass('public.widgets') AS t",
      );
      assert.equal(absent[0]?.t, null);
    } finally {
      await connA.end();
      await connB.end();
    }
  });

  await it("srs_fr_sd_001__secure_defaults_are_applied_to_every_database", async () => {
    const conn = await connect(projectDatabaseName(REF_A));
    try {
      await conn.query("CREATE TABLE public.secrets (id int)");

      // RLS enabled automatically by the event trigger.
      const rls = await rows<{ enabled: boolean }>(
        conn,
        "SELECT relrowsecurity AS enabled FROM pg_class WHERE oid = 'public.secrets'::regclass",
      );
      assert.equal(rls[0]?.enabled, true);

      // No default grants to client roles.
      const priv = await rows<{ anon: boolean; auth: boolean; svc: boolean }>(
        conn,
        `SELECT
           has_table_privilege('anon', 'public.secrets', 'SELECT') AS anon,
           has_table_privilege('authenticated', 'public.secrets', 'SELECT') AS auth,
           has_table_privilege('service_role', 'public.secrets', 'SELECT') AS svc`,
      );
      assert.equal(priv[0]?.anon, false);
      assert.equal(priv[0]?.auth, false);
      assert.equal(priv[0]?.svc, false);

      const roles = await rows<{ rolname: string }>(
        conn,
        "SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')",
      );
      assert.equal(roles.length, 3);

      const schema = await rows<{ nspname: string }>(
        conn,
        "SELECT nspname FROM pg_namespace WHERE nspname = 'kestrel_private'",
      );
      assert.equal(schema.length, 1);
    } finally {
      await conn.end();
    }
  });

  await it("srs_10_2__provisioning_is_idempotent_and_resumable", async () => {
    const again = await provisioner.provision(REF_A);
    assert.equal(again.created, false);
    assert.equal(again.name, projectDatabaseName(REF_A));
    assert.equal(await admin.exists(projectDatabaseName(REF_A)), true);
  });

  await it("srs_10_2__destroy_removes_the_database", async () => {
    await provisioner.provision(REF_C);
    assert.equal(await admin.exists(projectDatabaseName(REF_C)), true);
    await provisioner.destroy(REF_C);
    assert.equal(await admin.exists(projectDatabaseName(REF_C)), false);
  });

  await it("srs_fr_pl_009__warm_pool_hands_out_ready_databases", async () => {
    const warmPool = new TierSWarmDatabasePool({ provisioner, capacity: 2 });
    try {
      await warmPool.warm();
      assert.equal(warmPool.ready(), 2);

      const first = await warmPool.acquire();
      const second = await warmPool.acquire();
      assert.equal(first.warm, true);
      assert.equal(second.warm, true);
      assert.notEqual(first.ref, second.ref);
      assert.equal(await admin.exists(projectDatabaseName(first.ref)), true);
      assert.equal(await admin.exists(projectDatabaseName(second.ref)), true);

      // Claimed databases belong to their projects and survive pool.close();
      // only unclaimed reservations are destroyed.
      await warmPool.close();
      assert.equal(await admin.exists(projectDatabaseName(first.ref)), true);
      assert.equal(await admin.exists(projectDatabaseName(second.ref)), true);

      await provisioner.destroy(first.ref);
      await provisioner.destroy(second.ref);
    } finally {
      await warmPool.close();
    }
  });

  await it("srs_fr_pl_009__provisioning_latency_is_within_the_tier_s_target", async (t) => {
    // Cold: create a brand-new database and apply the secure defaults.
    const coldStart = Date.now();
    await provisioner.provision(REF_D);
    const coldMs = Date.now() - coldStart;

    // Warm: hand out an already-provisioned database from the reserve.
    const warmPool = new TierSWarmDatabasePool({ provisioner, capacity: 1 });
    try {
      await warmPool.warm();
      const acquireStart = Date.now();
      const lease = await warmPool.acquire();
      const warmMs = Date.now() - acquireStart;

      t.diagnostic(`tier S provisioning: cold=${coldMs}ms warm-acquire=${warmMs}ms`);

      // FR-PL-009: Tier S creation target is p95 <= 60 s (here a single sample).
      assert.ok(coldMs < 60_000, `cold provisioning ${coldMs}ms exceeds the 60 s Tier S target`);
      await provisioner.destroy(lease.ref);
    } finally {
      await warmPool.close();
    }
  });
});
