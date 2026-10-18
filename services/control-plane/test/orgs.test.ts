import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { OutgoingHttpHeaders } from "node:http";
import { buildApp } from "../src/app.ts";
import { IDEMPOTENCY_KEY_HEADER, REQUEST_ID_HEADER } from "../src/errors.ts";

const KEY = "idem-key-1";

function postOrg(
  payload: unknown,
  key: string | undefined,
): Promise<{
  status: number;
  body: unknown;
  headers: OutgoingHttpHeaders;
}> {
  const app = buildApp();
  return app
    .inject({
      method: "POST",
      url: "/v1/orgs",
      payload: payload as Record<string, unknown>,
      headers: key === undefined ? {} : { [IDEMPOTENCY_KEY_HEADER]: key },
    })
    .then((res) => ({ status: res.statusCode, body: res.json(), headers: res.headers }));
}

function errorOf(body: unknown): { code: string; requestId: string } {
  assert.ok(typeof body === "object" && body !== null);
  const envelope = (body as Record<string, unknown>)["error"];
  assert.ok(typeof envelope === "object" && envelope !== null);
  const record = envelope as Record<string, unknown>;
  assert.equal(typeof record["code"], "string");
  assert.equal(typeof record["request_id"], "string");
  return {
    code: record["code"] as string,
    requestId: record["request_id"] as string,
  };
}

await describe("control-plane org validation (FR-PL-002, SEC-CODE-01)", async () => {
  await it("fr_pl_002__invalid_org_matrix_rejected_fail_closed", async () => {
    const bad: unknown[] = [
      {},
      { name: "" },
      { name: 42 },
      { name: "x".repeat(129) },
      { name: "ok", extra: "field" },
      "just-a-string",
      null,
    ];
    for (const payload of bad) {
      const res = await postOrg(payload, KEY);
      assert.equal(res.status, 400, JSON.stringify(payload));
      const err = errorOf(res.body);
      assert.equal(err.code, "control.bad_request");
      assert.ok((res.headers[REQUEST_ID_HEADER] ?? "").toString().length > 0);
    }
  });

  await it("arch_09__missing_idempotency_key_rejected", async () => {
    const res = await postOrg({ name: "acme" }, undefined);
    assert.equal(res.status, 400);
    assert.equal(errorOf(res.body).code, "control.bad_request");
  });

  await it("fr_pl_001__valid_org_is_created", async () => {
    const res = await postOrg({ name: "acme" }, KEY);
    assert.equal(res.status, 201);
    const body = res.body as { id?: unknown; name?: unknown };
    assert.equal(typeof body.id, "string");
    assert.equal(body.name, "acme");
    assert.ok((res.headers[REQUEST_ID_HEADER] ?? "").toString().length > 0);
  });

  await it("sec_code_08__errors_structured_without_internals", async () => {
    const res = await postOrg({ name: "acme", admin: true }, KEY);
    assert.equal(res.status, 400);
    const text = JSON.stringify(res.body);
    for (const leak of ["stack", "FST_ERR", "node_modules", "at "]) {
      assert.ok(!text.includes(leak), `leak: ${leak} in ${text}`);
    }
    const missing = await buildApp().inject({ method: "GET", url: "/nope" });
    assert.equal(missing.statusCode, 404);
    assert.equal(errorOf(missing.json()).code, "control.not_found");
  });
});
