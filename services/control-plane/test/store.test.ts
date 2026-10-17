import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { ControlStore } from "../src/store.ts";
import type { ControlStoreOptions } from "../src/store.ts";

const NOW = 1_700_000_000_000;

function store(options: ControlStoreOptions = {}): ControlStore {
  let n = 0;
  let r = 0;
  return new ControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
    ...options,
  });
}

await describe("control-plane in-memory store (P1-E02-T01)", async () => {
  await it("fr_pl_001__create_org_and_project", () => {
    const s = store();
    const org = s.createOrg({ name: "acme" }, NOW);
    assert.equal(org.plan, "free");
    assert.equal(org.createdAt, NOW);
    const project = s.createProject(
      { orgId: org.id, name: "shop", region: "eu-central-1", tier: "D" },
      NOW + 1,
    );
    assert.equal(project.ref.length, 20);
    assert.equal(project.status, "provisioning");
    assert.equal(project.generation, 1);
    assert.equal(project.tier, "D");
    assert.equal(project.region, "eu-central-1");
    assert.equal(s.getProjectByRef(project.ref)?.id, project.id);
    assert.equal(s.getOrg(org.id)?.name, "acme");
  });

  await it("fr_pl_001__project_requires_existing_org", () => {
    const s = store();
    assert.throws(
      () => s.createProject({ orgId: "missing", name: "shop", tier: "S" }, NOW),
      InputError,
    );
  });

  await it("fr_pl_001__caller_supplied_ref_must_be_unique", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const ref = "a".repeat(20);
    s.createProject({ orgId: org.id, name: "1", ref, tier: "S" }, NOW);
    assert.throws(
      () => s.createProject({ orgId: org.id, name: "2", ref, tier: "S" }, NOW),
      InputError,
    );
  });

  await it("fr_pl_001__default_ref_is_valid_and_unique", () => {
    const s = new ControlStore();
    const org = s.createOrg({ name: "a" }, NOW);
    const a = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const b = s.createProject({ orgId: org.id, name: "2", tier: "S" }, NOW);
    assert.match(a.ref, /^[a-z0-9]{20}$/);
    assert.notEqual(a.ref, b.ref);
  });

  await it("fr_pl_002__transition_bumps_generation_and_audits", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const p = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const active = s.transition(p.ref, "active", "op_1", NOW + 10);
    assert.equal(active.record.status, "active");
    assert.equal(active.record.generation, 2);
    assert.equal(active.event?.action, "project.active");
    assert.equal(s.getProjectByRef(p.ref)?.status, "active");
    assert.deepEqual(s.listAudit().at(-1), {
      actor: "op_1",
      action: "project.active",
      target: p.id,
      at: NOW + 10,
      from: "provisioning",
      to: "active",
    });
  });

  await it("fr_pl_002__idempotent_replay_is_silent", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const p = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    s.transition(p.ref, "active", "op_1", NOW + 1);
    const before = s.listAudit().length;
    const gen = s.getProjectByRef(p.ref)?.generation;
    const replay = s.transition(p.ref, "active", "op_2", NOW + 2);
    assert.equal(replay.event, null);
    assert.equal(replay.record.generation, gen);
    assert.equal(s.listAudit().length, before);
  });

  await it("fr_pl_002__illegal_and_unknown_transitions_rejected", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const p = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    assert.throws(() => s.transition(p.ref, "deleted", "op", NOW + 1), InputError);
    assert.throws(() => s.transition("b".repeat(20), "active", "op", NOW + 1), InputError);
    assert.throws(() => s.transition(p.ref, "active", "", NOW + 1), InputError);
    assert.throws(() => s.transition("nope", "active", "op", NOW + 1), InputError);
  });

  await it("fr_pl_010__deleted_is_terminal", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const p = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    s.transition(p.ref, "active", "op", NOW + 1);
    s.transition(p.ref, "deleting", "op", NOW + 2);
    assert.equal(s.transition(p.ref, "deleted", "op", NOW + 3).record.status, "deleted");
    assert.throws(() => s.transition(p.ref, "active", "op", NOW + 4), InputError);
  });

  await it("fr_dx_001__list_orgs_pages_with_keyset_cursor", () => {
    const s = store();
    const ids = [0, 1, 2].map((i) => s.createOrg({ name: `org${i}` }, NOW + i).id);
    const first = s.listOrgs(2);
    assert.deepEqual(
      first.items.map((o) => o.id),
      ids.slice(0, 2),
    );
    assert.equal(first.nextCursor, ids[1]);
    const second = s.listOrgs(2, first.nextCursor);
    assert.deepEqual(
      second.items.map((o) => o.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);
    assert.throws(() => s.listOrgs(2, "missing"), InputError);
  });

  await it("sec_code_07__validation_matrix_fails_closed", () => {
    const s = store();
    for (const bad of [
      null,
      {},
      { name: "" },
      { name: "x".repeat(129) },
      { name: "a", plan: "BAD" },
    ]) {
      assert.throws(() => s.createOrg(bad, NOW), InputError, JSON.stringify(bad));
    }
    assert.throws(() => s.createOrg({ name: "a" }, -1), InputError);
    const org = s.createOrg({ name: "a" }, NOW);
    for (const bad of [
      { orgId: org.id, name: "n", tier: "X" },
      { orgId: org.id, name: "n", tier: "S", region: "EU" },
      { orgId: org.id, name: "", tier: "S" },
      { orgId: org.id, name: "n", tier: "S", ref: "short" },
    ]) {
      assert.throws(() => s.createProject(bad, NOW), InputError, JSON.stringify(bad));
    }
    assert.throws(() => s.getOrg(""), InputError);
    assert.throws(() => s.getProjectByRef("bad"), InputError);
  });

  await it("sec_code_07__capacity_fails_closed", () => {
    const s = store({ maxOrgs: 1, maxProjects: 1 });
    const org = s.createOrg({ name: "a" }, NOW);
    assert.throws(() => s.createOrg({ name: "b" }, NOW), InputError);
    s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    assert.throws(() => s.createProject({ orgId: org.id, name: "2", tier: "S" }, NOW), InputError);
  });

  await it("sec_log_02__audit_log_is_bounded", () => {
    const s = store({ maxAudit: 1 });
    const org = s.createOrg({ name: "a" }, NOW);
    const p = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    s.transition(p.ref, "active", "op", NOW + 1);
    const audit = s.listAudit();
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.action, "project.active");
  });

  await it("fr_pl_001__list_projects_pages_with_keyset_cursor_scoped_to_org", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const other = s.createOrg({ name: "b" }, NOW);
    const ids = [0, 1, 2].map(
      (i) => s.createProject({ orgId: org.id, name: `p${i}`, tier: "S" }, NOW + i).id,
    );
    // A project in a different org must never appear in this org's page.
    s.createProject({ orgId: other.id, name: "foreign", tier: "S" }, NOW + 3);

    const first = s.listProjects(org.id, 2);
    assert.deepEqual(
      first.items.map((p) => p.id),
      ids.slice(0, 2),
    );
    assert.equal(first.nextCursor, ids[1]);

    const second = s.listProjects(org.id, 2, first.nextCursor);
    assert.deepEqual(
      second.items.map((p) => p.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);

    const empty = s.listProjects(s.createOrg({ name: "c" }, NOW).id, 10);
    assert.deepEqual(empty, { items: [], nextCursor: null });
  });

  await it("sec_code_07__list_projects_rejects_unknown_org_and_foreign_cursor", () => {
    const s = store();
    const org = s.createOrg({ name: "a" }, NOW);
    const other = s.createOrg({ name: "b" }, NOW);
    const mine = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    const foreign = s.createProject({ orgId: other.id, name: "2", tier: "S" }, NOW);
    assert.throws(() => s.listProjects("missing", 10), InputError);
    assert.throws(() => s.listProjects("", 10), InputError);
    assert.throws(() => s.listProjects(org.id, 0), InputError);
    // A cursor that names a project from another org is not a valid position.
    assert.throws(() => s.listProjects(org.id, 10, foreign.id), InputError);
    assert.throws(() => s.listProjects(org.id, 10, "nope"), InputError);
    // The org's own project id is a valid cursor (empty following page).
    assert.deepEqual(s.listProjects(org.id, 10, mine.id), { items: [], nextCursor: null });
  });
});
