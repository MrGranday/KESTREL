import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { ControlStore } from "../src/store.ts";

const NOW = 1_700_000_000_000;

function store() {
  let n = 0;
  let r = 0;
  const s = new ControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
  const org = s.createOrg({ name: "acme" }, NOW);
  const project = s.createProject({ orgId: org.id, name: "shop", tier: "S" }, NOW + 1);
  return { s, org, project };
}

await describe("control-plane key metadata registry (FR-API-011, FR-PL-004)", async () => {
  await it("fr_api_011__create_key_starts_active", () => {
    const { s, project } = store();
    const key = s.createKey({ projectId: project.id, kind: "secret", name: "server" }, NOW + 2);
    assert.equal(key.status, "active");
    assert.equal(key.kind, "secret");
    assert.equal(key.name, "server");
    assert.equal(key.projectId, project.id);
    assert.equal(key.createdAt, NOW + 2);
    assert.equal(key.graceUntil, null);
    assert.equal(key.lastUsedAt, null);
    assert.equal(s.getKey(key.id)?.id, key.id);
    assert.equal(s.isKeyUsable(key.id, NOW + 3), true);
    assert.deepEqual(s.listAudit().at(-1), {
      actor: "system",
      action: "key.created",
      target: key.id,
      at: NOW + 2,
    });
  });

  await it("fr_pl_004__create_key_requires_existing_project", () => {
    const { s, org } = store();
    assert.throws(
      () => s.createKey({ projectId: "missing", kind: "secret", name: "k" }, NOW),
      InputError,
    );
    // A ref is not an internal id, so it is not a valid key owner either.
    const { project } = { project: s.createProject({ orgId: org.id, name: "x", tier: "S" }, NOW) };
    assert.throws(
      () => s.createKey({ projectId: project.ref, kind: "secret", name: "k" }, NOW),
      InputError,
    );
  });

  await it("fr_api_011__rotate_opens_grace_then_usable_until_deadline", () => {
    const { s, project } = store();
    const key = s.createKey({ projectId: project.id, kind: "publishable", name: "web" }, NOW + 2);
    const retiring = s.rotateKey(key.id, "op_1", NOW + 10, 60_000);
    assert.equal(retiring.status, "retiring");
    assert.equal(retiring.graceUntil, NOW + 10 + 60_000);
    assert.equal(s.isKeyUsable(key.id, NOW + 10 + 59_999), true);
    assert.equal(s.isKeyUsable(key.id, NOW + 10 + 60_000), true);
    assert.equal(s.isKeyUsable(key.id, NOW + 10 + 60_001), false);
    assert.equal(s.listAudit().at(-1)?.action, "key.rotated");
    // Rotating a retiring key is a double-rotation bug: fail closed.
    assert.throws(() => s.rotateKey(key.id, "op_1", NOW + 20, 1_000), InputError);
    assert.throws(() => s.rotateKey("missing", "op_1", NOW + 20, 1_000), InputError);
  });

  await it("fr_api_011__revoke_is_idempotent_and_silent_on_replay", () => {
    const { s, project } = store();
    const key = s.createKey({ projectId: project.id, kind: "secret", name: "server" }, NOW + 2);
    const revoked = s.revokeKey(key.id, "op_1", NOW + 5);
    assert.equal(revoked.status, "revoked");
    assert.equal(revoked.graceUntil, null);
    assert.equal(s.isKeyUsable(key.id, NOW + 6), false);
    const auditAfter = s.listAudit().length;
    const replay = s.revokeKey(key.id, "op_2", NOW + 7);
    assert.equal(replay.status, "revoked");
    assert.equal(s.listAudit().length, auditAfter);
    assert.throws(() => s.revokeKey("missing", "op_1", NOW + 8), InputError);
  });

  await it("sec_code_07__list_keys_pages_scoped_to_project_and_fails_closed", () => {
    const { s, org, project } = store();
    const other = s.createProject({ orgId: org.id, name: "other", tier: "S" }, NOW + 1);
    const ids = [0, 1, 2].map(
      (i) => s.createKey({ projectId: project.id, kind: "secret", name: `k${i}` }, NOW + 10 + i).id,
    );
    s.createKey({ projectId: other.id, kind: "secret", name: "foreign" }, NOW + 20);

    const first = s.listKeys(project.id, 2);
    assert.deepEqual(
      first.items.map((k) => k.id),
      ids.slice(0, 2),
    );
    assert.equal(first.nextCursor, ids[1]);
    const second = s.listKeys(project.id, 2, first.nextCursor);
    assert.deepEqual(
      second.items.map((k) => k.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);

    assert.throws(() => s.listKeys("missing", 10), InputError);
    assert.throws(() => s.listKeys(project.id, 10, "nope"), InputError);
    // Cursor from another project's keys is not a valid position.
    const foreign = [...s.listKeys(other.id, 10).items][0];
    assert.ok(foreign);
    assert.throws(() => s.listKeys(project.id, 10, foreign.id), InputError);
  });

  await it("sec_code_07__key_validation_matrix_fails_closed", () => {
    const { s, project } = store();
    for (const bad of [
      null,
      {},
      { projectId: project.id },
      { projectId: project.id, kind: "BAD", name: "k" },
      { projectId: project.id, kind: "secret", name: "" },
      { projectId: project.id, kind: "secret", name: "x".repeat(65) },
    ]) {
      assert.throws(() => s.createKey(bad, NOW), InputError, JSON.stringify(bad));
    }
    assert.throws(
      () => s.createKey({ projectId: project.id, kind: "secret", name: "k" }, -1),
      InputError,
    );
    const key = s.createKey({ projectId: project.id, kind: "secret", name: "k" }, NOW);
    assert.throws(() => s.rotateKey(key.id, "", NOW, 1_000), InputError);
    assert.throws(() => s.rotateKey(key.id, "op", NOW, 0), InputError);
    assert.throws(() => s.rotateKey(key.id, "op", NOW, 40 * 24 * 60 * 60 * 1000), InputError);
    assert.throws(() => s.revokeKey(key.id, "", NOW), InputError);
    assert.throws(() => s.getKey(""), InputError);
  });

  await it("sec_code_07__key_capacity_fails_closed", () => {
    let n = 0;
    let r = 0;
    const s = new ControlStore({
      newId: () => `id_${(n += 1)}`,
      newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
      maxKeys: 1,
    });
    const org = s.createOrg({ name: "a" }, NOW);
    const project = s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    s.createKey({ projectId: project.id, kind: "secret", name: "k1" }, NOW);
    assert.throws(
      () => s.createKey({ projectId: project.id, kind: "secret", name: "k2" }, NOW),
      InputError,
    );
  });
});
