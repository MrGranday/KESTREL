import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ApiKeyError } from "../src/keys.ts";
import {
  KEY_MATERIAL_ALPHABET,
  KEY_MATERIAL_LENGTH,
  formatApiKey,
  generateApiKey,
  hashApiKey,
  keyPrefix,
  parseKeyMaterial,
} from "../src/key-material.ts";

const PUBLISHABLE = "sb_publishable_0123456789abcdefghijklmnopqrstuv";
const SECRET = "sb_secret_ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvu";
const PUBLISHABLE_SHA256 = "b763d5186e42360ef128cddb8ccc1c67419d5d34ef6eb97b1a2bfc4ac25b6d62";

function bytes(values: number[], fill = 0): (size: number) => Uint8Array {
  let i = 0;
  return (size: number) => {
    const out = new Uint8Array(size);
    for (let j = 0; j < size; j += 1) {
      out[j] = values[i] ?? fill;
      i += 1;
    }
    return out;
  };
}

await describe("API-key material (FR-API-013)", async () => {
  await it("fr_api_013__material_shape_is_32_base62_chars", () => {
    assert.equal(KEY_MATERIAL_LENGTH, 32);
    assert.equal(KEY_MATERIAL_ALPHABET.length, 62);
    assert.equal(new Set(KEY_MATERIAL_ALPHABET).size, 62);
    assert.equal(keyPrefix("publishable"), "sb_publishable_");
    assert.equal(keyPrefix("secret"), "sb_secret_");
  });

  await it("fr_api_013__format_and_parse_round_trip", () => {
    const body = "0".repeat(32);
    assert.equal(formatApiKey("publishable", body), `sb_publishable_${body}`);
    assert.equal(formatApiKey("secret", body), `sb_secret_${body}`);
    assert.equal(parseKeyMaterial(PUBLISHABLE), "publishable");
    assert.equal(parseKeyMaterial(SECRET), "secret");
  });

  await it("fr_api_013__format_rejects_bad_kind_and_body", () => {
    for (const [kind, body] of [
      ["master", "0".repeat(32)],
      ["publishable", "0".repeat(31)],
      ["publishable", "0".repeat(33)],
      ["publishable", `${"0".repeat(31)}-`],
      ["secret", `${"0".repeat(31)}_`],
      [null, "0".repeat(32)],
      ["publishable", 42],
    ] as const) {
      assert.throws(() => formatApiKey(kind, body), ApiKeyError, String(kind));
    }
  });

  await it("fr_api_013__parse_is_strict_and_fail_closed", () => {
    for (const bad of [
      "",
      "sb_publishable_",
      `${PUBLISHABLE}x`,
      PUBLISHABLE.slice(0, -1),
      `SB_SECRET_${"0".repeat(32)}`,
      "0".repeat(32),
      `${PUBLISHABLE.slice(0, 46)}-`,
      42,
      null,
      `${"sb_secret_"}${"x".repeat(300)}`,
    ]) {
      assert.throws(() => parseKeyMaterial(bad), ApiKeyError, JSON.stringify(bad));
    }
  });

  await it("fr_api_013__generate_matches_the_published_shape", () => {
    const publishable = generateApiKey("publishable");
    const secret = generateApiKey("secret");
    assert.match(publishable, /^sb_publishable_[0-9A-Za-z]{32}$/);
    assert.match(secret, /^sb_secret_[0-9A-Za-z]{32}$/);
    assert.equal(parseKeyMaterial(publishable), "publishable");
    assert.equal(parseKeyMaterial(secret), "secret");
    assert.notEqual(generateApiKey("secret"), generateApiKey("secret"));
  });

  await it("fr_api_013__generate_is_deterministic_with_an_injected_source", () => {
    const src = (): ((size: number) => Uint8Array) => bytes([0, 1, 2, 3, 61, 62, 63, 64]);
    const first = generateApiKey("secret", src());
    const second = generateApiKey("secret", src());
    assert.equal(first, second);
    assert.match(first, /^sb_secret_[0-9A-Za-z]{32}$/);
    // Byte 0 maps to the first alphabet char ('0'), byte 1 to '1', etc.
    assert.equal(first.slice("sb_secret_".length, "sb_secret_".length + 4), "0123");
  });

  await it("fr_api_013__generate_resamples_rejected_bytes", () => {
    // Bytes >= 248 are dropped; only 0 is accepted, so the body is all '0's
    // even though nine bytes were offered for a one-slot shorter request.
    const rand = bytes([248, 249, 255, 0]);
    const token = generateApiKey("secret", rand);
    assert.equal(token, `sb_secret_${"0".repeat(32)}`);
  });

  await it("fr_api_013__hash_is_sha256_hex_of_the_full_token", () => {
    assert.equal(hashApiKey(PUBLISHABLE), PUBLISHABLE_SHA256);
    assert.match(hashApiKey(SECRET), /^[0-9a-f]{64}$/);
    assert.notEqual(hashApiKey(PUBLISHABLE), hashApiKey(SECRET));
  });

  await it("fr_api_013__hash_rejects_non_tokens", () => {
    for (const bad of ["", 42, null, "x".repeat(300)]) {
      assert.throws(() => hashApiKey(bad), ApiKeyError, JSON.stringify(bad));
    }
  });
});
