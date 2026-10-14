import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import type { FastifyInstance } from "fastify";
import { KestrelSdkError, createClient } from "@kestrel/sdk-js";

/**
 * Cross-package contract (FR-DX-002 × FR-API-008): the real SDK client
 * against a live control-plane over loopback. Proves the wire shapes both
 * sides assume — success bodies, error envelopes, request-ID correlation —
 * with zero mocks. Synthetic keys only.
 */
await describe("sdk ↔ control-plane contract", async () => {
  let app: FastifyInstance;
  let origin = "";

  before(async () => {
    app = buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    assert.ok(typeof address === "object" && address !== null);
    origin = `http://127.0.0.1:${String(address.port)}`;
  });

  after(async () => {
    await app.close();
  });

  await it("fr_dx_002__sdk_reads_health_with_request_id_correlation", async () => {
    const client = createClient({ baseUrl: origin, apiKey: "sb_publishable_contract123" });
    const { data, requestId } = await client.request("/health");
    assert.deepEqual(data, { status: "ok", request_id: requestId });
  });

  await it("fr_api_008__server_error_envelope_parses_through_sdk", async () => {
    const client = createClient({ baseUrl: origin, apiKey: "sb_publishable_contract123" });
    await assert.rejects(client.request("/nope"), (error: unknown) => {
      return (
        error instanceof KestrelSdkError &&
        error.code === "control.not_found" &&
        error.requestId.length > 0
      );
    });
  });

  await it("fr_api_013__sdk_rejects_bad_keys_before_any_request", () => {
    assert.throws(
      () => createClient({ baseUrl: origin, apiKey: "bearer not-a-key" }),
      (error: unknown) =>
        error instanceof KestrelSdkError && error.code === "client.invalid_config",
    );
  });
});
