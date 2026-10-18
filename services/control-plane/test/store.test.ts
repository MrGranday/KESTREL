import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { InMemoryControlStore } from "../src/store.ts";
import type { ControlStoreOptions } from "../src/store.ts";

const NOW = 1_700_000_000_000;

function store(options: ControlStoreOptions = {}): InMemoryControlStore {
  let n = 0;
  let r = 0;
  return new InMemoryControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
    ...options,
  });
}

await describe("control-plane in-memory store (P1-E02-T01)", async () => {
  await it("fr_pl_001__create_org_and_project", async () => {
    const s = store();
    const org = await s.createOrg({ name: "acme" }, NOW);
    assert.equal(org.plan, "free");
    assert.equal(org.createdAt, NOW);
    const project = await s.createProject(
      { orgId: org.id, name: "shop", region: "eu-central-1", tier: "D" },
      NOW + 1,
    );
    assert.equal(project.ref.length, 20);
    assert.equal(project.status, "provisioning");
    assert.equal(project.generation, 1);
    assert.equal(project.tier, "D");
    assert.equal(project.region, "eu-central-1");
    assert.equal((await s.getProjectByRef(project.ref))?.id, project.id);
    assert.equal((await s.getOrg(org.id))?.name, "acme");
  });

  await it("fr_pl_001__project_requires_existing_org", async () => {
    const s = store();
    await assert.rejects(
      s.createProject({ orgId: "missing", name: "shop", tier: "S" }, NOW),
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

  await it("fr_pl_001__default_ref_is_valid_and_unique", async () => {
    const s = new InMemoryControlStore();
    const org = await s.createOrg({ name: "a" }, NOW);
    const a = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const b = await s.createProject({ orgId: org.id, name: "2", tier: "S" }, NOW);
    assert.match(a.ref, /^[a-z0-9]{20}$/);
    assert.notEqual(a.ref, b.ref);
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

  await it("fr_pl_010__deleted_is_terminal", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const p = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    await s.transition(p.ref, "active", "op", NOW + 1);
    await s.transition(p.ref, "deleting", "op", NOW + 2);
    assert.equal((await s.transition(p.ref, "deleted", "op", NOW + 3)).record.status, "deleted");
    await assert.rejects(s.transition(p.ref, "active", "op", NOW + 4), InputError);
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

  await it("sec_code_07__validation_matrix_fails_closed", async () => {
    const s = store();
    for (const bad of [
      null,
      {},
      { name: "" },
      { name: "x".repeat(129) },
      { name: "a", plan: "BAD" },
    ]) {
      await assert.rejects(s.createOrg(bad, NOW), InputError, JSON.stringify(bad));
    }
    await assert.rejects(s.createOrg({ name: "a" }, -1), InputError);
    const org = await s.createOrg({ name: "a" }, NOW);
    for (const bad of [
      { orgId: org.id, name: "n", tier: "X" },
      { orgId: org.id, name: "n", tier: "S", region: "EU" },
      { orgId: org.id, name: "", tier: "S" },
      { orgId: org.id, name: "n", tier: "S", ref: "short" },
    ]) {
      await assert.rejects(s.createProject(bad, NOW), InputError, JSON.stringify(bad));
    }
    await assert.rejects(s.getOrg(""), InputError);
    await assert.rejects(s.getProjectByRef("bad"), InputError);
  });

  await it("sec_code_07__capacity_fails_closed", async () => {
    const s = store({ maxOrgs: 1, maxProjects: 1 });
    const org = await s.createOrg({ name: "a" }, NOW);
    await assert.rejects(s.createOrg({ name: "b" }, NOW), InputError);
    await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    await assert.rejects(s.createProject({ orgId: org.id, name: "2", tier: "S" }, NOW), InputError);
  });

  await it("sec_log_02__audit_log_is_bounded", async () => {
    const s = store({ maxAudit: 1 });
    const org = await s.createOrg({ name: "a" }, NOW);
    const p = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    await s.transition(p.ref, "active", "op", NOW + 1);
    const audit = await s.listAudit();
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.action, "project.active");
  });

  await it("fr_pl_001__list_projects_pages_with_keyset_cursor_scoped_to_org", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const other = await s.createOrg({ name: "b" }, NOW);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push((await s.createProject({ orgId: org.id, name: `p${i}`, tier: "S" }, NOW + i)).id);
    }
    // A project in a different org must never appear in this org's page.
    await s.createProject({ orgId: other.id, name: "foreign", tier: "S" }, NOW + 3);

    const first = await s.listProjects(org.id, 2);
    assert.deepEqual(
      first.items.map((p) => p.id),
      ids.slice(0, 2),
    );
    assert.equal(first.nextCursor, ids[1]);

    const second = await s.listProjects(org.id, 2, first.nextCursor);
    assert.deepEqual(
      second.items.map((p) => p.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);

    const fresh = await s.createOrg({ name: "c" }, NOW);
    const empty = await s.listProjects(fresh.id, 10);
    assert.deepEqual(empty, { items: [], nextCursor: null });
  });

  await it("sec_code_07__list_projects_rejects_unknown_org_and_foreign_cursor", async () => {
    const s = store();
    const org = await s.createOrg({ name: "a" }, NOW);
    const other = await s.createOrg({ name: "b" }, NOW);
    const mine = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const foreign = await s.createProject({ orgId: other.id, name: "2", tier: "S" }, NOW);
    await assert.rejects(s.listProjects("missing", 10), InputError);
    await assert.rejects(s.listProjects("", 10), InputError);
    await assert.rejects(s.listProjects(org.id, 0), InputError);
    // A cursor that names a project from another org is not a valid position.
    await assert.rejects(s.listProjects(org.id, 10, foreign.id), InputError);
    await assert.rejects(s.listProjects(org.id, 10, "nope"), InputError);
    // The org's own project id is a valid cursor (empty following page).
    assert.deepEqual(await s.listProjects(org.id, 10, mine.id), { items: [], nextCursor: null });
  });
});
