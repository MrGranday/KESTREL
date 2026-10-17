import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { IdempotencyStore } from "../src/idempotency.ts";
import { KeyIssuer } from "../src/key-issuer.ts";
import { ControlStore } from "../src/store.ts";

const NOW = 1_700_000_000_000;

function setup(windowMs = 1000) {
  let n = 0;
  let r = 0;
  const store = new ControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
  const idempotency = new IdempotencyStore(windowMs);
  const issuer = new KeyIssuer(store, idempotency);
  const org = store.createOrg({ name: "acme" }, NOW);
  const project = store.createProject({ orgId: org.id, name: "shop", tier: "S" }, NOW + 1);
  return { store, idempotency, issuer, org, project };
}

function input(projectId: string, name = "server") {
  return { projectId, kind: "secret", name };
}

await describe("idempotent API-key issuance (FR-API-011, SRS 11.4)", async () => {
  await it("fr_api_011__first_issue_creates_an_active_key", () => {
    const { issuer, project } = setup();
    const res = issuer.issue(input(project.id), "key1", "hash1", NOW + 2);
    assert.equal(res.replayed, false);
    assert.equal(res.key.status, "active");
    assert.equal(res.key.projectId, project.id);
    assert.equal(res.key.kind, "secret");
  });

  await it("fr_api_011__replay_returns_the_same_key_without_side_effects", () => {
    const { issuer, store, project } = setup();
    const first = issuer.issue(input(project.id), "key1", "hash1", NOW + 2);
    const auditAfter = store.listAudit().length;
    const second = issuer.issue(input(project.id), "key1", "hash1", NOW + 3);
    assert.equal(second.replayed, true);
    assert.equal(second.key.id, first.key.id);
    assert.equal(store.listAudit().length, auditAfter);
    assert.equal(store.listKeys(project.id, 10).items.length, 1);
  });

  await it("sec_code_07__same_key_different_hash_conflicts", () => {
    const { issuer, project } = setup();
    issuer.issue(input(project.id), "key1", "hash1", NOW + 2);
    assert.throws(() => issuer.issue(input(project.id), "key1", "hash2", NOW + 3), InputError);
  });

  await it("fr_api_011__different_key_creates_distinct_key", () => {
    const { issuer, project } = setup();
    const a = issuer.issue(input(project.id), "key1", "hash1", NOW + 2);
    const b = issuer.issue(input(project.id), "key2", "hash1", NOW + 3);
    assert.equal(b.replayed, false);
    assert.notEqual(a.key.id, b.key.id);
  });

  await it("sec_code_07__scope_is_per_project", () => {
    const { issuer, store, org, project } = setup();
    const other = store.createProject({ orgId: org.id, name: "other", tier: "S" }, NOW + 1);
    const a = issuer.issue(input(project.id), "key1", "hash1", NOW + 2);
    const b = issuer.issue(input(other.id), "key1", "hash1", NOW + 3);
    assert.notEqual(a.key.id, b.key.id);
    assert.equal(b.replayed, false);
  });

  await it("fr_api_011__in_flight_key_is_refused", () => {
    const { idempotency, issuer, project } = setup();
    idempotency.begin(`keys.create:${project.id}`, "key1", "hash1", NOW + 2);
    assert.throws(() => issuer.issue(input(project.id), "key1", "hash1", NOW + 3), InputError);
  });

  await it("fr_api_011__key_expires_after_window_reissues", () => {
    const { issuer, project } = setup(1000);
    const a = issuer.issue(input(project.id), "key1", "hash1", NOW + 2);
    const b = issuer.issue(input(project.id), "key1", "hash1", NOW + 2 + 1001);
    assert.equal(b.replayed, false);
    assert.notEqual(a.key.id, b.key.id);
  });

  await it("sec_code_07__failed_create_releases_claim_for_retry", () => {
    const { issuer, project } = setup();
    const bad = { projectId: project.id, kind: "BAD", name: "k" };
    assert.throws(() => issuer.issue(bad, "key1", "hash1", NOW + 2), InputError);
    const ok = issuer.issue(input(project.id), "key1", "hash1", NOW + 3);
    assert.equal(ok.replayed, false);
    assert.equal(ok.key.status, "active");
  });

  await it("sec_code_07__invalid_input_fails_closed", () => {
    const { issuer, project } = setup();
    for (const bad of [
      null,
      {},
      { kind: "secret" },
      { projectId: 1 },
      { projectId: project.id, kind: "BAD" },
    ]) {
      assert.throws(() => issuer.issue(bad, "k", "h", NOW + 2), InputError, JSON.stringify(bad));
    }
    assert.throws(() => issuer.issue(input(project.id), "", "h", NOW + 2), InputError);
    assert.throws(() => issuer.issue(input("missing"), "k", "h", NOW + 2), InputError);
  });
});
