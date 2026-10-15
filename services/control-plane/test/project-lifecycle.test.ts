import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { createProject, transitionProject } from "../src/project-lifecycle.ts";
import type { ProjectRecord } from "../src/project-lifecycle.ts";

const NOW = 1_700_000_000_000;

function record(): ProjectRecord {
  return createProject({ id: "prj_1", orgId: "org_1", name: "shop" }, NOW);
}

await describe("project lifecycle (FR-PL-001..008)", async () => {
  await it("fr_pl_001__create_starts_provisioning", () => {
    const project = record();
    assert.equal(project.status, "provisioning");
    assert.equal(project.createdAt, NOW);
    assert.equal(project.updatedAt, NOW);
    assert.throws(() => createProject({ id: "", orgId: "o", name: "n" }, NOW), InputError);
    assert.throws(() => createProject(null, NOW), InputError);
    assert.throws(() => createProject({ id: "p", orgId: "o", name: "n" }, -1), InputError);
  });

  await it("fr_pl_001__happy_path_to_active_then_suspend_resume", () => {
    const moved = transitionProject(record(), "active", "op_1", NOW + 1);
    assert.equal(moved.record.status, "active");
    assert.equal(moved.record.updatedAt, NOW + 1);
    assert.deepEqual(moved.event, {
      actor: "op_1",
      action: "project.active",
      target: "prj_1",
      at: NOW + 1,
      from: "provisioning",
      to: "active",
    });
    const suspended = transitionProject(moved.record, "suspended", "op_1", NOW + 2);
    assert.equal(suspended.record.status, "suspended");
    assert.equal(suspended.event?.action, "project.suspended");
    const resumed = transitionProject(suspended.record, "active", "op_1", NOW + 3);
    assert.equal(resumed.record.status, "active");
  });

  await it("fr_pl_009__failed_retries_or_deletes", () => {
    const failed = transitionProject(record(), "failed", "op_1", NOW + 1);
    assert.equal(failed.record.status, "failed");
    const retried = transitionProject(failed.record, "provisioning", "op_1", NOW + 2);
    assert.equal(retried.record.status, "provisioning");
    const culled = transitionProject(failed.record, "deleting", "op_1", NOW + 2);
    const gone = transitionProject(culled.record, "deleted", "op_1", NOW + 3);
    assert.equal(gone.record.status, "deleted");
    assert.equal(gone.event?.action, "project.deleted");
  });

  await it("fr_op_001__illegal_transitions_rejected", () => {
    const active = transitionProject(record(), "active", "op_1", NOW + 1).record;
    for (const to of ["provisioning", "failed", "deleted", "nope", "", 42]) {
      assert.throws(
        () => transitionProject(active, to, "op_1", NOW + 2),
        InputError,
        JSON.stringify(to),
      );
    }
    const gone = transitionProject(
      transitionProject(active, "deleting", "op_1", NOW + 2).record,
      "deleted",
      "op_1",
      NOW + 3,
    ).record;
    for (const to of ["active", "provisioning", "suspended", "deleting"]) {
      assert.throws(() => transitionProject(gone, to, "op_1", NOW + 4), InputError, to);
    }
  });

  await it("fr_op_001__same_state_replays_are_idempotent_and_quiet", () => {
    const active = transitionProject(record(), "active", "op_1", NOW + 1).record;
    const replay = transitionProject(active, "active", "op_1", NOW + 999);
    assert.equal(replay.record, active);
    assert.equal(replay.record.updatedAt, NOW + 1);
    assert.equal(replay.event, null);
    const gone = transitionProject(
      transitionProject(active, "deleting", "op_1", NOW + 2).record,
      "deleted",
      "op_1",
      NOW + 3,
    ).record;
    const tombstone = transitionProject(gone, "deleted", "op_1", NOW + 999);
    assert.equal(tombstone.record, gone);
    assert.equal(tombstone.event, null);
  });

  await it("fr_op_001__actor_and_time_validated", () => {
    for (const actor of ["", 42, null, "x".repeat(129)]) {
      assert.throws(() => transitionProject(record(), "active", actor, NOW + 1), InputError);
    }
    for (const at of [Number.NaN, Number.POSITIVE_INFINITY, -5, "now"]) {
      assert.throws(() => transitionProject(record(), "active", "op_1", at), InputError);
    }
  });
});
