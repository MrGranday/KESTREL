import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { InMemoryControlStore } from "../src/store.ts";

const NOW = 1_700_000_000_000;

async function store() {
  let n = 0;
  let r = 0;
  const s = new InMemoryControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
  const org = await s.createOrg({ name: "acme" }, NOW);
  const project = await s.createProject({ orgId: org.id, name: "shop", tier: "S" }, NOW + 1);
  return { s, org, project };
}

await describe("control-plane key metadata registry (FR-API-011, FR-PL-004)", async () => {
  await it("fr_api_011__create_key_starts_active", async () => {
    const { s, project } = await store();
    const key = await s.createKey(
      { projectId: project.id, kind: "secret", name: "server" },
      NOW + 2,
    );
    assert.equal(key.status, "active");
    assert.equal(key.kind, "secret");
    assert.equal(key.name, "server");
    assert.equal(key.projectId, project.id);
    assert.equal(key.createdAt, NOW + 2);
    assert.equal(key.graceUntil, null);
    assert.equal(key.lastUsedAt, null);
    assert.equal((await s.getKey(key.id))?.id, key.id);
    assert.equal(await s.isKeyUsable(key.id, NOW + 3), true);
    assert.deepEqual((await s.listAudit()).at(-1), {
      actor: "system",
      action: "key.created",
      target: key.id,
      at: NOW + 2,
    });
  });

  await it("fr_pl_004__create_key_requires_existing_project", async () => {
    const { s, org } = await store();
    await assert.rejects(
      s.createKey({ projectId: "missing", kind: "secret", name: "k" }, NOW),
      InputError,
    );
    // A ref is not an internal id, so it is not a valid key owner either.
    const project = await s.createProject({ orgId: org.id, name: "x", tier: "S" }, NOW);
    await assert.rejects(
      s.createKey({ projectId: project.ref, kind: "secret", name: "k" }, NOW),
      InputError,
    );
  });

  await it("fr_api_011__rotate_opens_grace_then_usable_until_deadline", async () => {
    const { s, project } = await store();
    const key = await s.createKey(
      { projectId: project.id, kind: "publishable", name: "web" },
      NOW + 2,
    );
    const retiring = await s.rotateKey(key.id, "op_1", NOW + 10, 60_000);
    assert.equal(retiring.status, "retiring");
    assert.equal(retiring.graceUntil, NOW + 10 + 60_000);
    assert.equal(await s.isKeyUsable(key.id, NOW + 10 + 59_999), true);
    assert.equal(await s.isKeyUsable(key.id, NOW + 10 + 60_000), true);
    assert.equal(await s.isKeyUsable(key.id, NOW + 10 + 60_001), false);
    assert.equal((await s.listAudit()).at(-1)?.action, "key.rotated");
    // Rotating a retiring key is a double-rotation bug: fail closed.
    await assert.rejects(s.rotateKey(key.id, "op_1", NOW + 20, 1_000), InputError);
    await assert.rejects(s.rotateKey("missing", "op_1", NOW + 20, 1_000), InputError);
  });

  await it("fr_api_011__revoke_is_idempotent_and_silent_on_replay", async () => {
    const { s, project } = await store();
    const key = await s.createKey(
      { projectId: project.id, kind: "secret", name: "server" },
      NOW + 2,
    );
    const revoked = await s.revokeKey(key.id, "op_1", NOW + 5);
    assert.equal(revoked.status, "revoked");
    assert.equal(revoked.graceUntil, null);
    assert.equal(await s.isKeyUsable(key.id, NOW + 6), false);
    const auditAfter = (await s.listAudit()).length;
    const replay = await s.revokeKey(key.id, "op_2", NOW + 7);
    assert.equal(replay.status, "revoked");
    assert.equal((await s.listAudit()).length, auditAfter);
    await assert.rejects(s.revokeKey("missing", "op_1", NOW + 8), InputError);
  });

  await it("sec_code_07__list_keys_pages_scoped_to_project_and_fails_closed", async () => {
    const { s, org, project } = await store();
    const other = await s.createProject({ orgId: org.id, name: "other", tier: "S" }, NOW + 1);
    const ids = await Promise.all(
      [0, 1, 2].map(
        async (i) =>
          (
            await s.createKey(
              { projectId: project.id, kind: "secret", name: `k${i}` },
              NOW + 10 + i,
            )
          ).id,
      ),
    );
    await s.createKey({ projectId: other.id, kind: "secret", name: "foreign" }, NOW + 20);

    const first = await s.listKeys(project.id, 2);
    assert.deepEqual(
      first.items.map((k) => k.id),
      ids.slice(0, 2),
    );
    assert.equal(first.nextCursor, ids[1]);
    const second = await s.listKeys(project.id, 2, first.nextCursor);
    assert.deepEqual(
      second.items.map((k) => k.id),
      [ids[2]],
    );
    assert.equal(second.nextCursor, null);

    await assert.rejects(s.listKeys("missing", 10), InputError);
    await assert.rejects(s.listKeys(project.id, 10, "nope"), InputError);
    // Cursor from another project's keys is not a valid position.
    const foreign = (await s.listKeys(other.id, 10)).items[0];
    assert.ok(foreign);
    await assert.rejects(s.listKeys(project.id, 10, foreign.id), InputError);
  });

  await it("sec_code_07__key_validation_matrix_fails_closed", async () => {
    const { s, project } = await store();
    for (const bad of [
      null,
      {},
      { projectId: project.id },
      { projectId: project.id, kind: "BAD", name: "k" },
      { projectId: project.id, kind: "secret", name: "" },
      { projectId: project.id, kind: "secret", name: "x".repeat(65) },
    ]) {
      await assert.rejects(s.createKey(bad, NOW), InputError, JSON.stringify(bad));
    }
    await assert.rejects(
      s.createKey({ projectId: project.id, kind: "secret", name: "k" }, -1),
      InputError,
    );
    const key = await s.createKey({ projectId: project.id, kind: "secret", name: "k" }, NOW);
    await assert.rejects(s.rotateKey(key.id, "", NOW, 1_000), InputError);
    await assert.rejects(s.rotateKey(key.id, "op", NOW, 0), InputError);
    await assert.rejects(s.rotateKey(key.id, "op", NOW, 40 * 24 * 60 * 60 * 1000), InputError);
    await assert.rejects(s.revokeKey(key.id, "", NOW), InputError);
    await assert.rejects(s.getKey(""), InputError);
  });

  await it("fr_api_013__key_hash_round_trips_and_duplicates_fail_closed", async () => {
    const { s, project } = await store();
    const hash = "a".repeat(64);
    const key = await s.createKey(
      { projectId: project.id, kind: "secret", name: "server", keyHash: hash },
      NOW + 2,
    );
    assert.equal((await s.getKeyByHash(hash))?.id, key.id);
    assert.equal(await s.getKeyByHash("b".repeat(64)), undefined);
    // A second key cannot reuse the same hash.
    await assert.rejects(
      s.createKey({ projectId: project.id, kind: "secret", name: "dup", keyHash: hash }, NOW + 3),
      InputError,
    );
    // A metadata-only key (no hash) is never reachable by hash lookup.
    const bare = await s.createKey(
      { projectId: project.id, kind: "secret", name: "bare" },
      NOW + 4,
    );
    assert.equal(await s.getKey(bare.id), bare);
    for (const bad of ["", "xyz", "A".repeat(64), "a".repeat(63), 42, null]) {
      await assert.rejects(s.getKeyByHash(bad), InputError, JSON.stringify(bad));
      await assert.rejects(
        s.createKey({ projectId: project.id, kind: "secret", name: "k", keyHash: bad }, NOW + 5),
        InputError,
        JSON.stringify(bad),
      );
    }
  });

  await it("sec_code_07__key_capacity_fails_closed", async () => {
    let n = 0;
    let r = 0;
    const s = new InMemoryControlStore({
      newId: () => `id_${(n += 1)}`,
      newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
      maxKeys: 1,
    });
    const org = await s.createOrg({ name: "a" }, NOW);
    const project = await s.createProject({ orgId: org.id, name: "1", tier: "S" }, NOW);
    await s.createKey({ projectId: project.id, kind: "secret", name: "k1" }, NOW);
    await assert.rejects(
      s.createKey({ projectId: project.id, kind: "secret", name: "k2" }, NOW),
      InputError,
    );
  });
});
