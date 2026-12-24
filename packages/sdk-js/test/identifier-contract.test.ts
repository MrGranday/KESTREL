import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isValidIdentifier } from "../src/resources.ts";

// Cross-language contract: the SAME fixture drives the SDK twin and the Rust
// planner gate (`crates/data-api/src/lib.rs`, `include_str!`), so the two
// identifier charset rules cannot drift.
//
// NOTE (reviewed): eslint-security flags the `token === "<TOKEN>"` sentinel
// comparisons below as "possible timing attacks". False positive: these are
// non-secret fixture literals, not credential comparisons. Rule stays ON
// (docs/agent/AGENT.md §8 — no rule relaxed).

function expand(token: string): string {
  if (token === "<EMPTY>") {
    return "";
  }
  if (token === "<MAX>") {
    return "a".repeat(63);
  }
  if (token === "<OVERLONG>") {
    return "a".repeat(64);
  }
  return token;
}

function cases(): string[][] {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const raw = readFileSync(join(root, "packages", "schemas", "identifiers.txt"), "utf8");
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split("\t"));
}

await describe("identifier charset contract (FR-API-002, SEC-CODE-01)", async () => {
  await it("sec_code_01__shared_contract_fixture_identifier_charset", () => {
    const rows = cases();
    let checked = 0;
    for (const fields of rows) {
      assert.equal(fields.length, 3, JSON.stringify(fields));
      const [kind, raw, expected] = fields;
      assert.equal(kind, "ident", JSON.stringify(fields));
      const input = expand(raw ?? "");
      assert.equal(isValidIdentifier(input), expected === "ok", `input=${JSON.stringify(input)}`);
      checked += 1;
    }
    assert.ok(checked >= 20, "fixture missing identifier cases");
  });
});
