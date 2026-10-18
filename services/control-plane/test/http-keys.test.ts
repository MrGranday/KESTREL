import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeApp, makeOrg, makeProject, postKey } from "./http-support.ts";

interface KeyJson {
  id: string;
  project_id: string;
  kind: string;
  name: string;
  status: string;
  created_at: number;
  grace_until: number | null;
  last_used_at: number | null;
}

async function project(app: ReturnType<typeof makeApp>["app"]): Promise<string> {
  const orgId = await makeOrg(app);
  const { ref } = await makeProject(app, orgId);
  return ref;
}

await describe("HTTP project keys (FR-API-011/013, SRS 11.2)", async () => {
  await it("fr_api_013__create_key_returns_201_active_no_material", async () => {
    const { app, clock } = makeApp();
    const ref = await project(app);
    const res = await postKey(app, ref, { kind: "secret", name: "server" }, "k1");
    assert.equal(res.statusCode, 201);
    const body = res.json<KeyJson>();
    assert.equal(body.kind, "secret");
    assert.equal(body.status, "active");
    assert.equal(body.grace_until, null);
    assert.equal(body.created_at, clock.value);
    assert.ok(!("material" in body) && !("hash" in body));
  });

  await it("fr_api_013__unknown_project_ref_is_404", async () => {
    const { app } = makeApp();
    const res = await postKey(app, "abcdefghij1234567890", { kind: "secret", name: "s" }, "k1");
    assert.equal(res.statusCode, 404);
  });

  await it("srs_11_4__key_replay_returns_same_key", async () => {
    const { app } = makeApp();
    const ref = await project(app);
    const first = await postKey(app, ref, { kind: "publishable", name: "browser" }, "k1");
    const second = await postKey(app, ref, { kind: "publishable", name: "browser" }, "k1");
    assert.equal(second.statusCode, 201);
    assert.equal(second.headers["idempotency-replay"], "true");
    assert.equal((second.json<KeyJson>()).id, (first.json<KeyJson>()).id);
  });

  await it("fr_api_013__list_and_get_keys", async () => {
    const { app } = makeApp();
    const ref = await project(app);
    const created = await postKey(app, ref, { kind: "secret", name: "server" }, "k1");
    const id = (created.json<KeyJson>()).id;
    const listed = await app.inject({ method: "GET", url: `/v1/projects/${ref}/keys` });
    assert.equal(listed.statusCode, 200);
    assert.equal((listed.json<{ items: KeyJson[] }>()).items.length, 1);
    const got = await app.inject({ method: "GET", url: `/v1/keys/${id}` });
    assert.equal(got.statusCode, 200);
    assert.equal((got.json<KeyJson>()).id, id);
    const missing = await app.inject({ method: "GET", url: "/v1/keys/nope" });
    assert.equal(missing.statusCode, 404);
  });

  await it("fr_api_011__rotate_sets_grace_then_double_rotation_is_409", async () => {
    const { app, clock } = makeApp();
    const ref = await project(app);
    const id = ((await postKey(app, ref, { kind: "secret", name: "s" }, "k1")).json<KeyJson>())
      .id;
    const rotated = await app.inject({
      method: "POST",
      url: `/v1/keys/${id}/rotate`,
      payload: { actor: "op_1", grace_ms: 60_000 },
    });
    assert.equal(rotated.statusCode, 200);
    const body = rotated.json<KeyJson>();
    assert.equal(body.status, "retiring");
    assert.equal(body.grace_until, clock.value + 60_000);
    const again = await app.inject({
      method: "POST",
      url: `/v1/keys/${id}/rotate`,
      payload: { actor: "op_1", grace_ms: 60_000 },
    });
    assert.equal(again.statusCode, 409);
  });

  await it("fr_api_011__revoke_is_idempotent_200", async () => {
    const { app } = makeApp();
    const ref = await project(app);
    const id = ((await postKey(app, ref, { kind: "secret", name: "s" }, "k1")).json<KeyJson>())
      .id;
    const first = await app.inject({
      method: "POST",
      url: `/v1/keys/${id}/revoke`,
      payload: { actor: "op_1" },
    });
    assert.equal(first.statusCode, 200);
    assert.equal((first.json<KeyJson>()).status, "revoked");
    const second = await app.inject({
      method: "POST",
      url: `/v1/keys/${id}/revoke`,
      payload: { actor: "op_1" },
    });
    assert.equal(second.statusCode, 200);
    assert.equal((second.json<KeyJson>()).status, "revoked");
  });

  await it("sec_code_01__bad_grace_ms_is_400", async () => {
    const { app } = makeApp();
    const ref = await project(app);
    const id = ((await postKey(app, ref, { kind: "secret", name: "s" }, "k1")).json<KeyJson>())
      .id;
    const res = await app.inject({
      method: "POST",
      url: `/v1/keys/${id}/rotate`,
      payload: { actor: "op_1", grace_ms: 0 },
    });
    assert.equal(res.statusCode, 400);
  });
});
