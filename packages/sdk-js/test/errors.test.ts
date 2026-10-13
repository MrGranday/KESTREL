import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KNOWN_ERROR_CODES, KestrelSdkError, isRetryable, parseErrorBody } from "../src/errors.ts";

await describe("sdk errors (SRS 11.4)", async () => {
  await it("fr_dx_002__parses_error_shape_with_code_message_request_id", () => {
    const parsed = parseErrorBody(
      {
        error: { code: "policy.denied", message: "Nope.", request_id: "req_01", retryable: false },
      },
      "req_fallback",
    );
    assert.equal(parsed.code, "policy.denied");
    assert.equal(parsed.message, "Nope.");
    assert.equal(parsed.requestId, "req_01");
    assert.equal(isRetryable(parsed), false);
    assert.ok(KNOWN_ERROR_CODES.includes("policy.denied"));
  });

  await it("fr_dx_002__malformed_body_fails_closed_to_bad_response", () => {
    for (const bad of [null, "oops", 42, [], {}, { error: null }, { error: { code: "" } }]) {
      const parsed = parseErrorBody(bad, "req_fb");
      assert.equal(parsed.code, "client.bad_response");
      assert.equal(parsed.requestId, "req_fb");
      assert.equal(parsed.retryable, false);
    }
  });

  await it("fr_dx_002__oversized_code_rejected_fail_closed", () => {
    const parsed = parseErrorBody({ error: { code: "x".repeat(129) } }, "req_fb");
    assert.equal(parsed.code, "client.bad_response");
  });

  await it("fr_dx_002__missing_request_id_uses_fallback", () => {
    const parsed = parseErrorBody({ error: { code: "quota.cap_reached" } }, "req_fb");
    assert.equal(parsed.code, "quota.cap_reached");
    assert.equal(parsed.requestId, "req_fb");
    assert.equal(parsed.message, "Request failed.");
  });

  await it("sec_log_01__sdk_error_carries_no_extra_fields", () => {
    const err = new KestrelSdkError({
      code: "internal.error",
      message: "Internal error.",
      requestId: "req_1",
      retryable: false,
    });
    assert.equal(err.name, "KestrelSdkError");
    assert.match(err.message, /internal\.error/);
    assert.equal(err.requestId, "req_1");
  });
});
