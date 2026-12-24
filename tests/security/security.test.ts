/**
 * Security test suite (`SECURITY.md` §13: injection, secrets, DoS bounds,
 * and fail-closed validation across SDK and control-plane).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createClient, isValidIdentifier } from "../../packages/sdk-js/src/index.ts";
import { lintSql } from "../../packages/policy-linter/src/index.ts";
import { InMemoryControlStore } from "../../services/control-plane/src/store.ts";
import { InMemoryIdempotencyStore } from "../../services/control-plane/src/idempotency.ts";
import { buildApp } from "../../services/control-plane/src/app.ts";

await describe("security test suite (SECURITY.md §13)", async () => {
  await it("sec_code_01__injection_corpus_rejected_at_sdk_and_control_plane", async () => {
    const payloads = [
      "users; DROP TABLE users--",
      "users' OR '1'='1",
      "../../../etc/passwd",
      "users\0nullbyte",
      "UPPERCASE_IDENT",
    ];
    for (const p of payloads) {
      assert.equal(isValidIdentifier(p), false, `expected reject for ${p}`);
    }

    const store = new InMemoryControlStore();
    const idempotency = new InMemoryIdempotencyStore();
    const app = await buildApp({ store, idempotency });
    try {
      const res = await app.inject({
        method: "POST",
        url: "/v1/orgs",
        headers: { "idempotency-key": "sec-1" },
        payload: { name: "Acme", unknown_admin_flag: true },
      });
      // Unknown fields on write APIs must be rejected (AGENT §4.1, SEC-CODE-01).
      assert.equal(res.statusCode, 400);
    } finally {
      await app.close();
    }
  });

  await it("sec_sec_01__secret_keys_never_leak_into_sdk_errors_or_urls", async () => {
    const secret = "sb_secret_0123456789abcdef0123456789abcdef";
    const client = createClient({
      baseUrl: "http://127.0.0.1:1", // unreachable loopback
      apiKey: secret,
      timeoutMs: 250,
    });
    await assert.rejects(
      () => client.request("/rest/v1/items"),
      (err: unknown) => {
        const text = err instanceof Error ? `${err.message} ${JSON.stringify(err)}` : String(err);
        assert.ok(!text.includes(secret), "secret key leaked into error");
        return true;
      },
    );
  });

  await it("sec_code_07__policy_linter_rejects_oversized_inputs_fail_closed", () => {
    const huge = "SELECT 1;".repeat(200_000); // > 1 MiB cap
    assert.throws(() => lintSql(huge));
  });
});
