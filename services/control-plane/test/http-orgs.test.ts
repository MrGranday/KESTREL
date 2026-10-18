import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { IDEM, makeApp, makeOrg, postOrg } from "./http-support.ts";

await describe("HTTP /v1/orgs (FR-PL-001, SRS 11.2/11.4)", async () => {
  await it("fr_pl_001__create_org_returns_201_with_row", async () => {
    const { app, clock } = makeApp();
    const res = await postOrg(app, { name: "acme" }, "k1");
    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.json(), {
      id: "id_1",
      name: "acme",
      plan: "free",
      created_at: clock.value,
    });
  });

  await it("fr_pl_001__create_org_accepts_plan", async () => {
    const { app } = makeApp();
    const res = await postOrg(app, { name: "acme", plan: "pro" }, "k1");
    assert.equal(res.statusCode, 201);
    assert.equal((res.json<{ plan: string }>()).plan, "pro");
  });

  await it("srs_11_4__write_without_idempotency_key_is_400", async () => {
    const { app } = makeApp();
    const res = await app.inject({ method: "POST", url: "/v1/orgs", payload: { name: "acme" } });
    assert.equal(res.statusCode, 400);
  });

  await it("sec_code_01__unknown_body_field_is_400", async () => {
    const { app } = makeApp();
    const res = await app.inject({
      method: "POST",
      url: "/v1/orgs",
      headers: { [IDEM]: "k1" },
      payload: { name: "acme", surprise: true },
    });
    assert.equal(res.statusCode, 400);
  });

  await it("srs_11_4__replay_same_key_and_body_returns_same_org", async () => {
    const { app } = makeApp();
    const first = await postOrg(app, { name: "acme" }, "k1");
    const second = await postOrg(app, { name: "acme" }, "k1");
    assert.equal(second.statusCode, 201);
    assert.equal(second.headers["idempotency-replay"], "true");
    assert.deepEqual(second.json(), first.json());
  });

  await it("srs_11_4__same_key_different_body_is_409", async () => {
    const { app } = makeApp();
    await postOrg(app, { name: "acme" }, "k1");
    const res = await postOrg(app, { name: "other" }, "k1");
    assert.equal(res.statusCode, 409);
    assert.equal((res.json<{ error: { code: string } }>()).error.code, "control.conflict");
  });

  await it("fr_pl_002__get_org_by_id_and_unknown_404", async () => {
    const { app } = makeApp();
    const id = await makeOrg(app);
    const found = await app.inject({ method: "GET", url: `/v1/orgs/${id}` });
    assert.equal(found.statusCode, 200);
    assert.equal((found.json<{ id: string }>()).id, id);
    const missing = await app.inject({ method: "GET", url: "/v1/orgs/nope" });
    assert.equal(missing.statusCode, 404);
  });

  await it("fr_pl_002__list_orgs_is_keyset_paginated", async () => {
    const { app } = makeApp();
    await postOrg(app, { name: "a" }, "k1");
    await postOrg(app, { name: "b" }, "k2");
    await postOrg(app, { name: "c" }, "k3");
    const first = await app.inject({ method: "GET", url: "/v1/orgs?page_size=2" });
    assert.equal(first.statusCode, 200);
    const page1 = first.json<{ items: { id: string }[]; next_cursor: string | null }>();
    assert.equal(page1.items.length, 2);
    assert.ok(page1.next_cursor);
    const second = await app.inject({
      method: "GET",
      url: `/v1/orgs?page_size=2&cursor=${encodeURIComponent(page1.next_cursor)}`,
    });
    const page2 = second.json<{ items: { id: string }[]; next_cursor: string | null }>();
    assert.equal(page2.items.length, 1);
    assert.equal(page2.next_cursor, null);
  });

  await it("sec_code_02__unknown_query_param_is_400", async () => {
    const { app } = makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/orgs?limit=5" });
    assert.equal(res.statusCode, 400);
  });
});
