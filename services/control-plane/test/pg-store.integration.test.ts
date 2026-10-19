/**
 * PgControlStore integration test (needs a real Postgres).
 *
 * Proves the async `ControlStore` contract is implemented faithfully against
 * the migrated schema — the same behaviours the in-memory stand-in is unit
 * tested for, now backed by the database. Skipped without DATABASE_URL (local
 * dev and the Windows CI job); the dedicated Postgres CI job runs it.
 */

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { InputError } from "../src/errors.ts";
import { runMigrations } from "../src/migrations.ts";
import { PgControlStore } from "../src/pg-store.ts";

const dsn = process.env["DATABASE_URL"];
const integration = dsn === undefined || dsn.length === 0 ? describe.skip : describe;
const connectionString = dsn ?? "";

const NOW = 1_700_000_000_000;

await integration("PgControlStore (integration, P1-E02-T01)", async () => {
  const pool = new Pool({ connectionString });
  let bench = 0;
  function store(): PgControlStore {
    let n = 0;
    let r = 0;
    bench += 1;
    const prefix = `pg${bench}`;
    return new PgControlStore({
      pool,
      newId: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`,
      newRef: () => `${prefix}${String((r += 1)).padStart(20 - prefix.length, "0")}`,
    });
  }

  before(async () => {
    await runMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE operations, audit_events, project_api_keys, projects, organizations RESTART IDENTITY CASCADE",
    );
  });

  after(async () => {
    await pool.end();
  });

  await it("fr_pl_001__create_org_and_project_persist", async () => {
    const s = store();
    const org = await s.createOrg({ name: "acme" }, NOW);
    assert.match(org.id, /^[0-9a-f-]{36}$/);
    assert.equal(org.plan, "free");
    assert.equal(org.createdAt, NOW);
    const project = await s.createProject(
      { orgId: org.id, name: "shop", region: "eu-central-1", tier: "D" },
      NOW + 1,
    );
    assert.match(project.ref, /^[a-z0-9]{20}$/);
    assert.equal(project.status, "provisioning");
    assert.equal(project.generation, 1);
    assert.equal(project.tier, "D");
    assert.equal((await s.getProjectByRef(project.ref))?.id, project.id);
    assert.equal((await s.getOrg(org.id))?.name, "acme");
  });

  await it("fr_pl_001__project_requires_existing_org", async () => {
    const s = store();
    await assert.rejects(
      s.createProject(
        { orgId: "00000000-0000-4000-8000-000000000000", name: "shop", tier: "S" },
        NOW,
      ),
      InputError,
    );
  });

  await it("fr_pl_001__caller_supplied_ref_must_be_unique", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const ref = "a".repeat(20);
    await s.createProject({ orgId: org.id, name: "1", ref, tier: "S" }, NOW);
    await assert.rejects(
      s.createProject({ orgId: org.id, name: "2", ref, tier: "S" }, NOW),
      InputError,
    );
  });

  await it("fr_pl_002__transition_bumps_generation_and_audits", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const p = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const active = await s.transition(p.ref, "active", "op_1", NOW + 10);
    assert.equal(active.record.status, "active");
    assert.equal(active.record.generation, 2);
    assert.equal(active.event?.action, "project.active");
    assert.equal((await s.getProjectByRef(p.ref))?.status, "active");
    assert.deepEqual((await s.listAudit()).at(-1), {
      actor: "op_1",
      action: "project.active",
      target: p.id,
      at: NOW + 10,
      from: "provisioning",
      to: "active",
    });
  });

  await it("fr_pl_002__idempotent_replay_is_silent", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const p = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    await s.transition(p.ref, "active", "op_1", NOW + 1);
    const before = (await s.listAudit()).length;
    const gen = (await s.getProjectByRef(p.ref))?.generation;
    const replay = await s.transition(p.ref, "active", "op_2", NOW + 2);
    assert.equal(replay.event, null);
    assert.equal(replay.record.generation, gen);
    assert.equal((await s.listAudit()).length, before);
  });

  await it("fr_pl_002__illegal_and_unknown_transitions_rejected", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const p = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    await assert.rejects(s.transition(p.ref, "deleted", "op", NOW + 1), InputError);
    await assert.rejects(s.transition("b".repeat(20), "active", "op", NOW + 1), InputError);
    await assert.rejects(s.transition(p.ref, "active", "", NOW + 1), InputError);
    await assert.rejects(s.transition("nope", "active", "op", NOW + 1), InputError);
  });

  await it("fr_dx_001__list_orgs_pages_with_keyset_cursor", async () => {
    const s = store();
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push((await s.createOrg({ name: `org${i}` }, NOW + i)).id);
    }
    const first = await s.listOrgs(2);
    assert.deepEqual(
      first.items.map((o) => o.id),
      ids.slice(0, 2),
    );
    assert.equal(first.nextCursor, ids[1]);
    const second = await s.listOrgs(2, first.nextCursor);
    assert.deepEqual(
      second.items.map((o) => o.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);
    await assert.rejects(s.listOrgs(2, "missing"), InputError);
  });

  await it("fr_pl_001__list_projects_scoped_to_org_with_cursor", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const other = await s.createOrg({ name: "b" }, NOW);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push(
        (await s.createProject({ orgId: org.id, name: `p${i}`, tier: "S" }, NOW + 10 + i)).id,
      );
    }
    await s.createProject({ orgId: other.id, name: "foreign", tier: "S" }, NOW + 20);

    const first = await s.listProjects(org.id, 2);
    assert.deepEqual(
      first.items.map((p) => p.id),
      ids.slice(0, 2),
    );
    const second = await s.listProjects(org.id, 2, first.nextCursor);
    assert.deepEqual(
      second.items.map((p) => p.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);
    // A cursor that names a project in another org is not a valid position.
    const foreign = (await s.listProjects(other.id, 10)).items[0];
    assert.ok(foreign);
    await assert.rejects(s.listProjects(org.id, 10, foreign.id), InputError);
  });

  await it("fr_api_011__key_lifecycle_persists_and_idempotent_revoke", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const project = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const key = await s.createKey(
      { projectId: project.id, kind: "secret", name: "server" },
      NOW + 2,
    );
    assert.equal(key.status, "active");
    assert.equal(await s.isKeyUsable(key.id, NOW + 3), true);

    const retiring = await s.rotateKey(key.id, "op_1", NOW + 10, 60_000);
    assert.equal(retiring.status, "retiring");
    assert.equal(retiring.graceUntil, NOW + 10 + 60_000);
    assert.equal(await s.isKeyUsable(key.id, NOW + 10 + 60_000), true);
    assert.equal(await s.isKeyUsable(key.id, NOW + 10 + 60_001), false);
    // Double rotation fails closed (status is no longer active).
    await assert.rejects(s.rotateKey(key.id, "op_1", NOW + 20, 1_000), InputError);

    const revoked = await s.revokeKey(key.id, "op_1", NOW + 30);
    assert.equal(revoked.status, "revoked");
    assert.equal(await s.isKeyUsable(key.id, NOW + 31), false);
    const auditAfter = (await s.listAudit()).length;
    const replay = await s.revokeKey(key.id, "op_2", NOW + 32);
    assert.equal(replay.status, "revoked");
    assert.equal((await s.listAudit()).length, auditAfter);
  });

  await it("fr_api_013__key_hash_persists_and_resolves_once", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const project = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const hash = "d".repeat(64);
    const key = await s.createKey(
      { projectId: project.id, kind: "publishable", name: "web", keyHash: hash },
      NOW + 2,
    );
    assert.equal((await s.getKeyByHash(hash))?.id, key.id);
    assert.equal(await s.getKeyByHash("e".repeat(64)), undefined);
    await assert.rejects(
      s.createKey({ projectId: project.id, kind: "secret", name: "dup", keyHash: hash }, NOW + 3),
      InputError,
    );
  });

  await it("fr_api_011__list_keys_scoped_to_project_with_cursor", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const project = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const other = await s.createProject({ orgId: org.id, name: "2", tier: "S" }, NOW);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push(
        (await s.createKey({ projectId: project.id, kind: "secret", name: `k${i}` }, NOW + 10 + i))
          .id,
      );
    }
    await s.createKey({ projectId: other.id, kind: "secret", name: "foreign" }, NOW + 20);

    const first = await s.listKeys(project.id, 2);
    assert.deepEqual(
      first.items.map((k) => k.id),
      ids.slice(0, 2),
    );
    const second = await s.listKeys(project.id, 2, first.nextCursor);
    assert.deepEqual(
      second.items.map((k) => k.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);
    await assert.rejects(s.listKeys("00000000-0000-4000-8000-000000000000", 10), InputError);
  });

  await it("p1_e02_t01__audit_page_walks_the_whole_log", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    for (let i = 0; i < 3; i += 1) {
      await s.createProject({ orgId: org.id, name: `p${i}`, tier: "S" }, NOW + 10 + i);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const page: { items: readonly { action: string }[]; nextCursor: string | null } =
        cursor === null ? await s.listAuditPage(2) : await s.listAuditPage(2, cursor);
      for (const item of page.items) seen.push(item.action);
      cursor = page.nextCursor;
      guard += 1;
      assert.ok(guard < 20, "pagination must terminate");
    } while (cursor !== null);
    // org.created + 3 project.created (oldest first).
    assert.deepEqual(seen, [
      "org.created",
      "project.created",
      "project.created",
      "project.created",
    ]);
    await assert.rejects(s.listAuditPage(2, "not-a-cursor"), InputError);
  });
});
