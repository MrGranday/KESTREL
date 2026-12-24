/**
 * Composition-root unit tests — P1-E02-T01. No database: asserts PORT parsing
 * and that the in-memory runtime (no DATABASE_URL) serves the app end to end.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildRuntime, parsePort } from "../src/server.ts";

await describe("control-plane composition root (P1-E02-T01)", async () => {
  await it("p1_e02_t01__parse_port_defaults_and_validates", () => {
    assert.equal(parsePort(undefined), 3001);
    assert.equal(parsePort(""), 3001);
    assert.equal(parsePort("8080"), 8080);
    for (const bad of ["0", "65536", "-1", "1.5", "abc"]) {
      assert.throws(() => parsePort(bad), /PORT must be an integer/);
    }
  });

  await it("p1_e02_t01__no_database_url_uses_in_memory_and_serves_health", async () => {
    const runtime = await buildRuntime({});
    try {
      assert.equal(runtime.durable, false);
      assert.equal(runtime.projectDatabases, null);
      assert.equal(runtime.projectDatabasePool, null);
      const health = await runtime.app.inject({ method: "GET", url: "/health" });
      assert.equal(health.statusCode, 200);
      assert.equal(health.json<{ status: string }>().status, "ok");

      const org = await runtime.app.inject({
        method: "POST",
        url: "/v1/orgs",
        headers: { "idempotency-key": "root-1" },
        payload: { name: "acme" },
      });
      assert.equal(org.statusCode, 201);
      assert.match(org.json<{ id: string }>().id, /^[0-9a-f-]{36}$/);
    } finally {
      await runtime.close();
    }
  });

  await it("p1_e02_t01__empty_database_url_is_treated_as_absent", async () => {
    const runtime = await buildRuntime({ DATABASE_URL: "" });
    try {
      assert.equal(runtime.durable, false);
    } finally {
      await runtime.close();
    }
  });
});
