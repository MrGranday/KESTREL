import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatBytes, formatMoneyCents } from "../src/lib/format.ts";

await describe("studio number formatting (DESIGN_SYSTEM §7)", async () => {
  await it("formats_bytes_with_units", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1024), "1 KB");
    assert.equal(formatBytes(1536), "1.5 KB");
    assert.equal(formatBytes(5 * 1024 * 1024 * 1024), "5 GB");
  });

  await it("rejects_bad_byte_inputs", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => formatBytes(bad), Error, String(bad));
    }
  });

  await it("formats_integer_cents_as_money", () => {
    assert.equal(formatMoneyCents(0), "$0.00");
    assert.equal(formatMoneyCents(1250), "$12.50");
  });

  await it("rejects_non_integer_or_negative_cents", () => {
    for (const bad of [-1, 12.5, Number.NaN]) {
      assert.throws(() => formatMoneyCents(bad), Error, String(bad));
    }
  });
});
