import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { IdempotencyStore } from "../src/idempotency.ts";
import { ControlStore } from "../src/store.ts";
import { ProjectProvisioner } from "../src/project-provisioner.ts";

const NOW = 1_700_000_000_000;

function setup(windowMs = 1000) {
  let n = 0;
  let r = 0;
  const store = new ControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
  const idempotency = new IdempotencyStore(windowMs);
  const provisioner = new ProjectProvisioner(store, idempotency);
  const org = store.createOrg({ name: "acme" }, NOW);
  return { store, idempotency, provisioner, org };
}

function input(orgId: string): Record<string, unknown> {
  return { orgId, name: "shop", tier: "S" };
}

await describe("idempotent project provisioning (FR-PL-003, SRS 11.4)", async () => {
  await it("fr_pl_003__first_provision_creates", () => {
    const { provisioner, org } = setup();
    const res = provisioner.provision(input(org.id), "key1", "hash1", NOW);
    assert.equal(res.replayed, false);
    assert.equal(res.project.status, "provisioning");
    assert.equal(res.project.ref.length, 20);
  });

  await it("fr_pl_003__replay_returns_same_project_without_side_effects", () => {
    const { provisioner, store, org } = setup();
    const first = provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const auditAfterFirst = store.listAudit().length;
    const second = provisioner.provision(input(org.id), "key1", "hash1", NOW + 10);
    assert.equal(second.replayed, true);
    assert.equal(second.project.ref, first.project.ref);
    assert.equal(second.project.id, first.project.id);
    assert.equal(store.listAudit().length, auditAfterFirst);
  });

  await it("fr_pl_003__same_key_different_hash_conflicts", () => {
    const { provisioner, org } = setup();
    provisioner.provision(input(org.id), "key1", "hash1", NOW);
    assert.throws(() => provisioner.provision(input(org.id), "key1", "hash2", NOW + 1), InputError);
  });

  await it("fr_pl_003__different_key_creates_distinct_project", () => {
    const { provisioner, org } = setup();
    const a = provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const b = provisioner.provision(input(org.id), "key2", "hash1", NOW + 1);
    assert.equal(b.replayed, false);
    assert.notEqual(a.project.ref, b.project.ref);
  });

  await it("fr_pl_003__key_expires_after_window_reprovisions", () => {
    const { provisioner, org } = setup(1000);
    const a = provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const b = provisioner.provision(input(org.id), "key1", "hash1", NOW + 1001);
    assert.equal(b.replayed, false);
    assert.notEqual(a.project.ref, b.project.ref);
  });

  await it("fr_pl_003__in_flight_key_is_refused", () => {
    const { idempotency, provisioner, org } = setup();
    idempotency.begin(`projects.create:${org.id}`, "key1", "hash1", NOW);
    assert.throws(() => provisioner.provision(input(org.id), "key1", "hash1", NOW + 1), InputError);
  });

  await it("fr_pl_003__failed_create_releases_the_claim_for_retry", () => {
    const { provisioner, store, org } = setup();
    // Bad tier: the store rejects it AFTER the claim is taken.
    const bad = { orgId: org.id, name: "shop", tier: "Z" };
    assert.throws(() => provisioner.provision(bad, "key1", "hash1", NOW), InputError);
    // The claim was aborted, so a corrected retry with the SAME key runs.
    const ok = provisioner.provision(input(org.id), "key1", "hash1", NOW + 1);
    assert.equal(ok.replayed, false);
    assert.equal(store.getProjectByRef(ok.project.ref)?.id, ok.project.id);
  });

  await it("fr_pl_003__idempotency_scope_is_per_org", () => {
    const { provisioner, store, org } = setup();
    const other = store.createOrg({ name: "other" }, NOW);
    const a = provisioner.provision(input(org.id), "key1", "hash1", NOW);
    const b = provisioner.provision(input(other.id), "key1", "hash1", NOW + 1);
    assert.notEqual(a.project.ref, b.project.ref);
    assert.equal(b.replayed, false);
  });

  await it("sec_code_07__invalid_input_fails_closed", () => {
    const { provisioner, org } = setup();
    for (const bad of [
      null,
      {},
      { orgId: 1 },
      { name: "x" },
      { orgId: org.id, name: "x", tier: "Z" },
    ]) {
      assert.throws(
        () => provisioner.provision(bad, "k", "h", NOW),
        InputError,
        JSON.stringify(bad),
      );
    }
    assert.throws(() => provisioner.provision(input(org.id), "", "h", NOW), InputError);
    assert.throws(
      () => provisioner.provision({ orgId: "missing", name: "x", tier: "S" }, "k", "h", NOW),
      InputError,
    );
  });
});
