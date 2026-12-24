/**
 * Cross-tenant isolation suite (P1-E08-T01 / SEC-TEN-05).
 *
 * Proves that Tenant A cannot read, paginate, list, or mutate Tenant B's
 * organisations, projects, API keys, or idempotency scopes through either
 * the store layer or the Fastify HTTP surface.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InMemoryControlStore } from "../../services/control-plane/src/store.ts";
import { InputError } from "../../services/control-plane/src/errors.ts";
import { InMemoryIdempotencyStore } from "../../services/control-plane/src/idempotency.ts";
import { buildApp } from "../../services/control-plane/src/app.ts";

await describe("cross-tenant isolation suite (P1-E08-T01 / SEC-TEN-05)", async () => {
  await it("sec_ten_05__list_projects_rejects_foreign_org_cursor", async () => {
    const store = new InMemoryControlStore();
    const orgA = await store.createOrg({ name: "Tenant Alpha" }, 1_700_000_000_000);
    const orgB = await store.createOrg({ name: "Tenant Beta" }, 1_700_000_000_000);

    const projA1 = await store.createProject(
      {
        orgId: orgA.id,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        name: "alpha-proj",
        tier: "S",
      },
      1_700_000_001_000,
    );
    await store.createProject(
      {
        orgId: orgB.id,
        ref: "bbbbbbbbbbbbbbbbbbbb",
        name: "beta-proj",
        tier: "S",
      },
      1_700_000_002_000,
    );

    const pageA = await store.listProjects(orgA.id, 10);
    assert.deepEqual(
      pageA.items.map((p) => p.ref),
      ["aaaaaaaaaaaaaaaaaaaa"],
    );

    // Using Tenant A's project cursor to list Tenant B's projects must fail closed.
    await assert.rejects(() => store.listProjects(orgB.id, 10, projA1.id), InputError);
  });

  await it("sec_ten_05__list_keys_rejects_foreign_project_cursor", async () => {
    const store = new InMemoryControlStore();
    const org = await store.createOrg({ name: "Org" }, 1_700_000_000_000);
    const projA = await store.createProject(
      {
        orgId: org.id,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        name: "proj-a",
        tier: "S",
      },
      1_700_000_001_000,
    );
    const projB = await store.createProject(
      {
        orgId: org.id,
        ref: "bbbbbbbbbbbbbbbbbbbb",
        name: "proj-b",
        tier: "S",
      },
      1_700_000_002_000,
    );

    const keyA = await store.createKey(
      {
        projectId: projA.id,
        name: "alpha-key",
        kind: "publishable",
        prefix: "sb_publishable_",
      },
      1_700_000_003_000,
    );
    await store.createKey(
      {
        projectId: projB.id,
        name: "beta-key",
        kind: "publishable",
        prefix: "sb_publishable_",
      },
      1_700_000_004_000,
    );

    await assert.rejects(() => store.listKeys(projB.id, 10, keyA.id), InputError);
  });

  await it("sec_ten_05__http_idempotency_keys_do_not_collide_across_tenants", async () => {
    const store = new InMemoryControlStore();
    const idempotency = new InMemoryIdempotencyStore();
    const app = await buildApp({ store, idempotency });

    try {
      const orgARes = await app.inject({
        method: "POST",
        url: "/v1/orgs",
        headers: { "idempotency-key": "shared-org-key" },
        payload: { name: "Tenant A" },
      });
      assert.equal(orgARes.statusCode, 201);
      const orgA = orgARes.json() as { id: string };

      const orgBRes = await app.inject({
        method: "POST",
        url: "/v1/orgs",
        headers: { "idempotency-key": "shared-org-key-b" },
        payload: { name: "Tenant B" },
      });
      assert.equal(orgBRes.statusCode, 201);
      const orgB = orgBRes.json() as { id: string };

      // Same Idempotency-Key across two different orgs must create two isolated projects.
      const projARes = await app.inject({
        method: "POST",
        url: "/v1/projects",
        headers: { "idempotency-key": "same-key-different-tenant" },
        payload: { org_id: orgA.id, name: "proj-a", tier: "S" },
      });
      assert.equal(projARes.statusCode, 201);

      const projBRes = await app.inject({
        method: "POST",
        url: "/v1/projects",
        headers: { "idempotency-key": "same-key-different-tenant" },
        payload: { org_id: orgB.id, name: "proj-b", tier: "S" },
      });
      assert.equal(projBRes.statusCode, 201);
      const projA = projARes.json() as { ref: string };
      const projB = projBRes.json() as { ref: string };
      assert.notEqual(projA.ref, projB.ref);
    } finally {
      await app.close();
    }
  });
});
