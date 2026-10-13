import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ApiKeyError,
  guardSecretKey,
  looksLikeBrowser,
  parseApiKey,
  resolveRole,
} from "../src/keys.ts";

const PUBLISHABLE = "sb_publishable_abc123";
const SECRET = "sb_secret_xyz789secret";
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";
const CURL_UA = "curl/8.0.1";

function assertMalformed(fn: () => unknown, hint: string): void {
  assert.throws(
    fn,
    (error: unknown) => error instanceof ApiKeyError && error.code === "control.bad_request",
    hint,
  );
}

await describe("control-plane api keys (FR-API-013/014)", async () => {
  await it("fr_api_013__parses_prefixed_kinds_without_echoing_key", () => {
    assert.equal(parseApiKey(PUBLISHABLE), "publishable");
    assert.equal(parseApiKey(SECRET), "secret");
  });

  await it("fr_api_013__invalid_key_matrix_rejected_fail_closed", () => {
    const bad: unknown[] = [
      "",
      "bearer xyz",
      "sb_public_x",
      "sb_publishable_",
      "sb_secret_",
      "SB_SECRET_upper",
      "x".repeat(257),
      42,
      null,
      undefined,
      {},
      ["sb_secret_x"],
    ];
    for (const value of bad) {
      assertMalformed(() => parseApiKey(value), JSON.stringify(value));
    }
  });

  await it("fr_api_014__role_matrix_including_secret_with_user_token", () => {
    assert.equal(resolveRole("publishable", false), "anon");
    assert.equal(resolveRole("publishable", true), "authenticated");
    assert.equal(resolveRole("secret", false), "service_role");
    // The subtle rule: a user token wins over the secret key's RLS bypass.
    assert.equal(resolveRole("secret", true), "authenticated");
  });

  await it("fr_api_014__non_boolean_token_presence_rejected", () => {
    for (const flag of ["yes", 1, 0, null, undefined, {}]) {
      assert.throws(
        () => resolveRole("publishable", flag),
        (error: unknown) => error instanceof ApiKeyError && error.code === "control.bad_request",
        JSON.stringify(flag),
      );
    }
  });

  await it("fr_api_013__browser_heuristic_matrix", () => {
    assert.equal(looksLikeBrowser(CHROME_UA), true);
    assert.equal(looksLikeBrowser("Mozilla/5.0 iPhone Safari/604.1"), true);
    assert.equal(looksLikeBrowser(CURL_UA), false);
    assert.equal(looksLikeBrowser(""), false);
    assert.equal(looksLikeBrowser(undefined), false);
    assert.equal(looksLikeBrowser(42), false);
    assert.equal(looksLikeBrowser("x".repeat(2000)), false);
  });

  await it("fr_api_007__secret_from_browser_rejected_publishable_passes", () => {
    assert.throws(
      () => guardSecretKey("secret", CHROME_UA),
      (error: unknown) => error instanceof ApiKeyError && error.code === "auth.invalid_credentials",
    );
    guardSecretKey("secret", CURL_UA);
    guardSecretKey("publishable", CHROME_UA);
  });

  await it("sec_sec_01__key_errors_never_contain_key_material", () => {
    const caught: string[] = [];
    for (const fn of [
      () => parseApiKey(`bearer ${SECRET}`),
      () => resolveRole("publishable", "maybe"),
      () => guardSecretKey("secret", CHROME_UA),
    ]) {
      try {
        fn();
      } catch (error) {
        assert.ok(error instanceof ApiKeyError);
        caught.push(String(error));
      }
    }
    assert.equal(caught.length, 3);
    for (const text of caught) {
      assert.ok(!text.includes(SECRET), `key leaked: ${text}`);
      assert.ok(!text.includes("sb_secret"), `prefix leaked: ${text}`);
    }
  });
});
