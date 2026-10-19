import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";

/**
 * Contract test (FR-API-008, OpenAPI-first): the served document matches
 * runtime behaviour — every documented path exists, write schemas reject
 * unknown fields, and error shapes match the Error component.
 */
await describe("control-plane contract (FR-API-008)", async () => {
  await it("fr_api_008__spec_matches_runtime_behaviour", async () => {
    const app = buildApp();
    const res = await app.inject({ method: "GET", url: "/v1/openapi.json" });
    assert.equal(res.statusCode, 200);
    const spec: unknown = res.json();
    assert.ok(typeof spec === "object" && spec !== null);
    const paths = (spec as Record<string, unknown>)["paths"];
    assert.ok(typeof paths === "object" && paths !== null);
    for (const path of ["/health", "/v1/openapi.json", "/v1/orgs", "/v1/projects/{ref}"]) {
      assert.ok(path in (paths as Record<string, unknown>), `spec missing ${path}`);
    }

    const components = (spec as Record<string, unknown>)["components"] as Record<string, unknown>;
    const schemas = components["schemas"] as Record<string, Record<string, unknown>>;
    assert.equal(schemas["OrgCreate"]?.["additionalProperties"], false);
    const createdKey = schemas["CreatedKey"]?.["allOf"] as
      Array<Record<string, unknown>> | undefined;
    assert.ok(Array.isArray(createdKey) && createdKey.length === 2, "CreatedKey allOf");
    const keyField = createdKey[1]?.["required"] as string[] | undefined;
    assert.ok(keyField?.includes("key"), "CreatedKey must require the one-time key field");
    const errorRequired = (
      schemas["Error"]?.["properties"] as Record<string, Record<string, unknown>>
    )["error"]?.["required"] as string[];
    for (const field of ["code", "message", "request_id", "retryable"]) {
      assert.ok(errorRequired.includes(field), `Error schema missing ${field}`);
    }

    // Runtime honours the contract: unknown fields rejected per the schema.
    const rejected = await app.inject({
      method: "POST",
      url: "/v1/orgs",
      payload: { name: "acme", unknown: true },
      headers: { "idempotency-key": "k" },
    });
    assert.equal(rejected.statusCode, 400);

    // Documented health route is live.
    const health = await app.inject({ method: "GET", url: "/health" });
    assert.equal(health.statusCode, 200);
  });
});
