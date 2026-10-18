import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { InMemoryIdempotencyStore } from "../src/idempotency.ts";
import { InMemoryControlStore } from "../src/store.ts";
import { ProjectProvisioner } from "../src/project-provisioner.ts";

const NOW = 1_700_000_000_000;

async function setup(windowMs = 1000) {
  let n = 0;
  let r = 0;
  const store = new InMemoryControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
  const idempotency = new InMemoryIdempotencyStore(windowMs);
  const provisioner = new ProjectProvisioner(store, idempotency);
  const org = await store.createOrg({ name: "acme" }, NOW);
  return { store, idempotency, provisioner, org };
}

function input(orgId: string): Record<string, unknown> {
  return { orgId, name: "shop", tier: "S" };
}

await describe("idempotent project provisioning (FR-PL-003, SRS 11.4)", async () => {
  await it("fr_pl_003__first_provision_creates", async () => {
    const { provisioner, org } = await setup();
    const res = await provisioner.provision(input(org.id), "key1", "hash1", NOW);
    assert.equal(res.replayed, false);
    assert.equal(res.project.status, "provisioning");
    assert.equal(res.project.ref.length, 20);
  });

  await it("fr_pl_003__replay_returns_same_project_without_side_effects", async () => {
    const { provisioner, store, org } = await setup();
    const first = await provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const auditAfterFirst = (await store.listAudit()).length;
    const second = await provisioner.provision(input(org.id), "key1", "hash1", NOW + 10);
    assert.equal(second.replayed, true);
    assert.equal(second.project.ref, first.project.ref);
    assert.equal(second.project.id, first.project.id);
    assert.equal((await store.listAudit()).length, auditAfterFirst);
  });

  await it("fr_pl_003__same_key_different_hash_conflicts", async () => {
    const { provisioner, org } = await setup();
    await provisioner.provision(input(org.id), "key1", "hash1", NOW);
    await assert.rejects(
      provisioner.provision(input(org.id), "key1", "hash2", NOW + 1),
      InputError,
    );
  });

  await it("fr_pl_003__different_key_creates_distinct_project", async () => {
    const { provisioner, org } = await setup();
    const a = await provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const b = await provisioner.provision(input(org.id), "key2", "hash1", NOW + 1);
    assert.equal(b.replayed, false);
    assert.notEqual(a.project.ref, b.project.ref);
  });

  await it("fr_pl_003__key_expires_after_window_reprovisions", async () => {
    const { provisioner, org } = await setup(1000);
    const a = await provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const b = await provisioner.provision(input(org.id), "key1", "hash1", NOW + 1001);
    assert.equal(b.replayed, false);
    assert.notEqual(a.project.ref, b.project.ref);
  });

  await it("fr_pl_003__in_flight_key_is_refused", async () => {
    const { idempotency, provisioner, org } = await setup();
    await idempotency.begin(`projects.create:${org.id}`, "key1", "hash1", NOW);
    await assert.rejects(
      provisioner.provision(input(org.id), "key1", "hash1", NOW + 1),
      InputError,
    );
  });

  await it("fr_pl_003__failed_create_releases_the_claim_for_retry", async () => {
    const { provisioner, store, org } = await setup();
    // Bad tier: the store rejects it AFTER the claim is taken.
    const bad = { orgId: org.id, name: "shop", tier: "Z" };
    await assert.rejects(provisioner.provision(bad, "key1", "hash1", NOW), InputError);
    // The claim was aborted, so a corrected retry with the SAME key runs.
    const ok = await provisioner.provision(input(org.id), "key1", "hash1", NOW + 1);
    assert.equal(ok.replayed, false);
    assert.equal((await store.getProjectByRef(ok.project.ref))?.id, ok.project.id);
  });

  await it("fr_pl_003__idempotency_scope_is_per_org", async () => {
    const { provisioner, store, org } = await setup();
    const other = await store.createOrg({ name: "other" }, NOW);
    const a = await provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const b = await provisioner.provision(input(other.id), "key1", "hash1", NOW + 1);
    assert.notEqual(a.project.ref, b.project.ref);
    assert.equal(b.replayed, false);
  });

  await it("sec_code_07__invalid_input_fails_closed", async () => {
    const { provisioner, org } = await setup();
    for (const bad of [
      null,
      {},
      { orgId: 1 },
      { name: "x" },
      { orgId: org.id, name: "x", tier: "Z" },
    ]) {
      await assert.rejects(
        provisioner.provision(bad, "k", "h", NOW),
        InputError,
        JSON.stringify(bad),
      );
    }
    await assert.rejects(provisioner.provision(input(org.id), "", "h", NOW), InputError);
    await assert.rejects(
      provisioner.provision({ orgId: "missing", name: "x", tier: "S" }, "k", "h", NOW),
      InputError,
    );
  });
});
