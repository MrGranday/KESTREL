import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { REQUEST_ID_HEADER } from "../src/errors.ts";
import { encodeCursor } from "../src/pagination.ts";

function errorCodeOf(body: unknown): string {
  assert.ok(typeof body === "object" && body !== null);
  const envelope = (body as Record<string, unknown>)["error"];
  assert.ok(typeof envelope === "object" && envelope !== null);
  const code = (envelope as Record<string, unknown>)["code"];
  assert.equal(typeof code, "string");
  return code as string;
}

await describe("control-plane read routes (FR-PL-002/004)", async () => {
  await it("fr_pl_004__valid_project_ref_reaches_stub_501", async () => {
    const app = buildApp();
    const res = await app.inject({ method: "GET", url: "/v1/projects/abcdefghij1234567890" });
    assert.equal(res.statusCode, 501);
    assert.equal(errorCodeOf(res.json()), "control.not_implemented");
    assert.ok(String(res.headers[REQUEST_ID_HEADER]).length > 0);
  });

  await it("fr_pl_004__invalid_ref_matrix_rejected", async () => {
    const app = buildApp();
    // Note: dot-segments ("..") never reach routing — the HTTP layer
    // normalizes them away (fail-closed 404), so they need no case here.
    for (const ref of [
      "short",
      "abcdefghij123456789",
      "ABCDEFghij1234567890",
      "abcdefghij1234567890!",
    ]) {
      const res = await app.inject({ method: "GET", url: `/v1/projects/${ref}` });
      assert.equal(res.statusCode, 400, ref);
      assert.equal(errorCodeOf(res.json()), "control.bad_request");
    }
  });

  await it("fr_pl_002__org_listing_valid_queries_reach_stub_501", async () => {
    const app = buildApp();
    const cursor = encodeCursor(["2026-10-13T00:00:00Z", 7]);
    for (const url of ["/v1/orgs", "/v1/orgs?page_size=10", `/v1/orgs?cursor=${cursor}`]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 501, url);
      assert.equal(errorCodeOf(res.json()), "control.not_implemented");
    }
  });

  await it("sec_code_01__org_listing_rejects_unknown_and_bad_query", async () => {
    const app = buildApp();
    for (const url of [
      "/v1/orgs?unknown=1",
      "/v1/orgs?page_size=0",
      "/v1/orgs?page_size=99999",
      "/v1/orgs?page_size=abc",
      "/v1/orgs?cursor=!!!",
    ]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
      assert.equal(errorCodeOf(res.json()), "control.bad_request");
    }
  });
});
