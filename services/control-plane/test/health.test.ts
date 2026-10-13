import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { REQUEST_ID_HEADER } from "../src/errors.ts";

await describe("control-plane health (FR-PL-004)", async () => {
  await it("fr_pl_004__health_reports_ok_with_request_id", async () => {
    const app = buildApp();
    const res = await app.inject({ method: "GET", url: "/health" });
    assert.equal(res.statusCode, 200);
    const body: unknown = res.json();
    assert.ok(typeof body === "object" && body !== null);
    assert.equal((body as Record<string, unknown>)["status"], "ok");
    const requestId = (body as Record<string, unknown>)["request_id"];
    assert.match(String(requestId), /^req_[0-9a-f]{26}$/);
    assert.equal(res.headers[REQUEST_ID_HEADER], requestId);
  });

  await it("nfr_obs_001__caller_request_id_propagated_or_minted", async () => {
    const app = buildApp();
    const echoed = await app.inject({
      method: "GET",
      url: "/health",
      headers: { [REQUEST_ID_HEADER]: "req_caller123" },
    });
    assert.equal(echoed.headers[REQUEST_ID_HEADER], "req_caller123");

    const minted = await app.inject({
      method: "GET",
      url: "/health",
      headers: { [REQUEST_ID_HEADER]: "not valid id!!" },
    });
    assert.match(String(minted.headers[REQUEST_ID_HEADER]), /^req_[0-9a-f]{26}$/);
  });
});
