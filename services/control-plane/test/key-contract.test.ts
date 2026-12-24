// NOTE (reviewed): this test reads one fixed repo-relative fixture and
// compares constant, non-secret string tokens, so the eslint-security
// warnings here are known-safe, not suppressed (rule stays ON, docs/agent/AGENT.md §8):
// - detect-non-literal-fs-filename: the URL is a compile-time literal path.
// - detect-possible-timing-attacks: comparing fixture tags, not secrets.
// - detect-object-injection: bounded numeric index into a local row array.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ApiKeyError,
  API_KEY_HEADER,
  guardSecretKey,
  looksLikeBrowser,
  parseApiKey,
  resolveRole,
} from "../src/keys.ts";
import type { ApiKeyKind } from "../src/keys.ts";
import { hashApiKey, parseKeyMaterial } from "../src/key-material.ts";

// Cross-language contract: the SAME fixture drives the TS and Rust
// implementations (`crates/common/src/keys.rs`), so the two classifiers
// cannot drift (the module doc's follow-up).
const CONTRACT = readFileSync(
  new URL("../../../packages/schemas/api-keys.txt", import.meta.url),
  "utf8",
);

function expand(token: string): string {
  if (token === "<EMPTY>") return "";
  if (token === "<OVERLONG>") return "x".repeat(300);
  return token;
}

function at(row: string[], index: number): string {
  const value = row[index];
  assert.ok(value !== undefined, `missing field ${index} in ${row.join("\t")}`);
  return value;
}

function cases(kind: string): string[][] {
  return CONTRACT.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split("\t"))
    .filter((fields) => fields[0] === kind);
}

function kindOf(token: string): ApiKeyKind {
  return token === "publishable" ? "publishable" : "secret";
}

await describe("control-plane api keys shared contract (FR-API-013/014)", async () => {
  await it("fr_api_013__shared_contract_fixture_key_parsing", () => {
    let checked = 0;
    for (const fields of cases("parse")) {
      assert.equal(fields.length, 3, fields.join("\t"));
      const input = expand(at(fields, 1));
      let got: string;
      try {
        got = parseApiKey(input);
      } catch (error) {
        assert.ok(error instanceof ApiKeyError);
        got = "ERROR";
      }
      assert.equal(got, at(fields, 2), `input=${JSON.stringify(input)}`);
      checked += 1;
    }
    assert.ok(checked >= 9, "fixture missing parse cases");
  });

  await it("fr_api_014__shared_contract_fixture_role_matrix", () => {
    let checked = 0;
    for (const fields of cases("role")) {
      assert.equal(fields.length, 4, fields.join("\t"));
      const got = resolveRole(kindOf(at(fields, 1)), at(fields, 2) === "true");
      assert.equal(got, at(fields, 3), fields.join("\t"));
      checked += 1;
    }
    assert.ok(checked >= 4, "fixture missing role cases");
  });

  await it("fr_api_013__shared_contract_fixture_browser_and_guard", () => {
    let browsers = 0;
    for (const fields of cases("browser")) {
      assert.equal(fields.length, 3, fields.join("\t"));
      const ua = expand(at(fields, 1));
      assert.equal(looksLikeBrowser(ua), at(fields, 2) === "true", JSON.stringify(ua));
      browsers += 1;
    }
    assert.ok(browsers >= 5, "fixture missing browser cases");

    let guards = 0;
    for (const fields of cases("guard")) {
      assert.equal(fields.length, 4, fields.join("\t"));
      let got: string;
      try {
        guardSecretKey(kindOf(at(fields, 1)), expand(at(fields, 2)));
        got = "OK";
      } catch (error) {
        assert.ok(error instanceof ApiKeyError);
        got = error.code;
      }
      assert.equal(got, at(fields, 3), fields.join("\t"));
      guards += 1;
    }
    assert.ok(guards >= 3, "fixture missing guard cases");
  });

  await it("fr_api_013__shared_contract_fixture_key_material", () => {
    let checked = 0;
    for (const fields of cases("material")) {
      assert.equal(fields.length, 3, fields.join("\t"));
      const input = expand(at(fields, 1));
      let got: string;
      try {
        got = parseKeyMaterial(input);
      } catch (error) {
        assert.ok(error instanceof ApiKeyError);
        got = "ERROR";
      }
      assert.equal(got, at(fields, 2), `input=${JSON.stringify(input)}`);
      checked += 1;
    }
    assert.ok(checked >= 10, "fixture missing material cases");
  });

  await it("fr_api_013__shared_contract_fixture_key_hash", () => {
    let checked = 0;
    for (const fields of cases("hash")) {
      assert.equal(fields.length, 3, fields.join("\t"));
      const input = expand(at(fields, 1));
      let got: string;
      try {
        got = hashApiKey(input);
      } catch (error) {
        assert.ok(error instanceof ApiKeyError);
        got = "ERROR";
      }
      assert.equal(got, at(fields, 2), `input=${JSON.stringify(input)}`);
      checked += 1;
    }
    assert.ok(checked >= 4, "fixture missing hash cases");
  });

  await it("fr_api_013__apikey_header_name_is_published", () => {
    assert.equal(API_KEY_HEADER, "apikey");
  });
});
