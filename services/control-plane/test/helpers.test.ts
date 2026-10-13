import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { parseProjectRef } from "../src/refs.ts";
import { clampPageSize, decodeCursor, encodeCursor } from "../src/pagination.ts";

function assertInvalid(fn: () => unknown, hint: string): void {
  assert.throws(fn, (error: unknown) => error instanceof InputError, hint);
}

await describe("control-plane refs + pagination (ARCH §9)", async () => {
  await it("arch_09__project_ref_accepts_20_lower_alnum", () => {
    const ref = parseProjectRef("abcdefghij1234567890");
    assert.equal(ref, "abcdefghij1234567890");
  });

  await it("arch_09__project_ref_rejects_matrix", () => {
    for (const bad of ["short", "ABCDEFghij1234567890", "abcdefghij1234567890!", "", 42, null]) {
      assertInvalid(() => parseProjectRef(bad), JSON.stringify(bad));
    }
  });

  await it("arch_09__cursor_round_trip_including_unicode", () => {
    const values = ["2026-10-13T00:00:00Z", 42, "Grüße"];
    const cursor = encodeCursor(values);
    assert.ok(typeof cursor === "string" && cursor.length > 0);
    assert.deepEqual(decodeCursor(cursor), values);
  });

  await it("sec_code_07__malformed_cursor_fails_closed", () => {
    for (const bad of [
      "",
      "!!!not-base64!!!",
      "e30=",
      "bm90LWpzb24=",
      42,
      null,
      "x".repeat(5000),
    ]) {
      assertInvalid(() => decodeCursor(bad), JSON.stringify(bad));
    }
  });

  await it("arch_09__page_size_valid_values_pass_through", () => {
    assert.equal(clampPageSize(10), 10);
    assert.equal(clampPageSize(1000), 1000);
    assert.equal(clampPageSize(100, 100), 100);
  });

  await it("sec_code_07__bad_page_size_rejected", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, "50", null, undefined, 10_001, 5000]) {
      assertInvalid(() => clampPageSize(bad), JSON.stringify(bad));
    }
    assertInvalid(() => clampPageSize(10, 5), "over custom max");
    assertInvalid(() => clampPageSize(10, 0), "bad max");
    assertInvalid(() => clampPageSize(10, 10_001), "max over cap");
  });
});
