import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeApp, makeOrg, makeProject, postProject } from "./http-support.ts";

interface ProjectJson {
  id: string;
  org_id: string;
  ref: string;
  name: string;
  region: string;
  tier: string;
  lifecycle: string;
  generation: number;
  created_at: number;
  updated_at: number;
}

await describe("HTTP /v1/projects (FR-PL-001..008, SRS 11.2)", async () => {
  await it("fr_pl_001__create_project_returns_201_provisioning_generation_1", async () => {
    const { app, clock } = makeApp();
    const orgId = await makeOrg(app);
    const res = await postProject(app, { org_id: orgId, name: "shop", tier: "S" }, "p1");
    assert.equal(res.statusCode, 201);
    const body = res.json<ProjectJson>();
    assert.equal(body.org_id, orgId);
    assert.equal(body.lifecycle, "provisioning");
    assert.equal(body.generation, 1);
    assert.equal(body.tier, "S");
    assert.equal(body.region, "eu-central-1");
    assert.match(body.ref, /^[a-z0-9]{20}$/);
    assert.equal(body.created_at, clock.value);
  });

  await it("fr_pl_001__unknown_org_is_400", async () => {
    const { app } = makeApp();
    const res = await postProject(app, { org_id: "missing", name: "shop", tier: "S" }, "p1");
    assert.equal(res.statusCode, 400);
  });

  await it("sec_code_01__bad_tier_is_400", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const res = await app.inject({
      method: "POST",
      url: "/v1/projects",
      headers: { "idempotency-key": "p1" },
      payload: { org_id: orgId, name: "shop", tier: "X" },
    });
    assert.equal(res.statusCode, 400);
  });

  await it("srs_11_4__replay_returns_same_project_ref", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const first = await postProject(app, { org_id: orgId, name: "shop", tier: "S" }, "p1");
    const second = await postProject(app, { org_id: orgId, name: "shop", tier: "S" }, "p1");
    assert.equal(second.statusCode, 201);
    assert.equal(second.headers["idempotency-replay"], "true");
    assert.equal((second.json<ProjectJson>()).ref, (first.json<ProjectJson>()).ref);
  });

  await it("fr_pl_002__get_project_by_ref_and_unknown_404", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const { ref } = await makeProject(app, orgId);
    const found = await app.inject({ method: "GET", url: `/v1/projects/${ref}` });
    assert.equal(found.statusCode, 200);
    assert.equal((found.json<ProjectJson>()).ref, ref);
    const missing = await app.inject({ method: "GET", url: "/v1/projects/abcdefghij1234567890" });
    assert.equal(missing.statusCode, 404);
  });

  await it("fr_pl_002__list_projects_requires_org_id_and_scopes", async () => {
    const { app } = makeApp();
    const orgA = await makeOrg(app, "a", "oa");
    const orgB = await makeOrg(app, "b", "ob");
    await makeProject(app, orgA, "p1");
    await makeProject(app, orgB, "p2");
    const missing = await app.inject({ method: "GET", url: "/v1/projects" });
    assert.equal(missing.statusCode, 400);
    const listed = await app.inject({ method: "GET", url: `/v1/projects?org_id=${orgA}` });
    assert.equal(listed.statusCode, 200);
    const page = listed.json<{ items: ProjectJson[] }>();
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0]?.org_id, orgA);
  });

  await it("fr_pl_005__transition_provisioning_to_active_bumps_generation", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const { ref } = await makeProject(app, orgId);
    const res = await app.inject({
      method: "POST",
      url: `/v1/projects/${ref}/transition`,
      payload: { to: "active", actor: "op_1" },
    });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ project: ProjectJson; changed: boolean }>();
    assert.equal(body.changed, true);
    assert.equal(body.project.lifecycle, "active");
    assert.equal(body.project.generation, 2);
  });

  await it("fr_pl_003__same_state_transition_is_idempotent_noop", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const { ref } = await makeProject(app, orgId);
    const url = `/v1/projects/${ref}/transition`;
    await app.inject({ method: "POST", url, payload: { to: "active", actor: "op_1" } });
    const again = await app.inject({
      method: "POST",
      url,
      payload: { to: "active", actor: "op_1" },
    });
    assert.equal(again.statusCode, 200);
    const body = again.json<{ project: ProjectJson; changed: boolean }>();
    assert.equal(body.changed, false);
    assert.equal(body.project.generation, 2);
  });

  await it("fr_pl_005__illegal_transition_is_409", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const { ref } = await makeProject(app, orgId);
    const res = await app.inject({
      method: "POST",
      url: `/v1/projects/${ref}/transition`,
      payload: { to: "deleted", actor: "op_1" },
    });
    assert.equal(res.statusCode, 409);
  });

  await it("fr_pl_005__transition_unknown_project_is_404", async () => {
    const { app } = makeApp();
    const res = await app.inject({
      method: "POST",
      url: "/v1/projects/abcdefghij1234567890/transition",
      payload: { to: "active", actor: "op_1" },
    });
    assert.equal(res.statusCode, 404);
  });
});
