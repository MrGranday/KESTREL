import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeLikeLiteral } from "../src/resources.ts";

// Cross-language contract: the SAME fixture drives the SDK twin and the Rust
// planner helper (`crates/data-api/src/lib.rs::escape_like_literal`,
// `include_str!`), so the client-prepared pattern and the server-side planner
// cannot disagree about what "matches literally" means.
//
// NOTE (reviewed): eslint-security flags the `token === "<TOKEN>"` sentinel
// comparison below as "possible timing attacks". False positive: this is a
// non-secret fixture literal, not a credential comparison. Rule stays ON
// (docs/agent/AGENT.md §8 — no rule relaxed).

function expand(token: string): string {
  if (token === "<EMPTY>") {
    return "";
  }
  return token;
}

function cases(): string[][] {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const raw = readFileSync(join(root, "packages", "schemas", "like-escapes.txt"), "utf8");
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split("\t"));
}

await describe("LIKE-escape contract (FR-API-003)", async () => {
  await it("fr_api_003__shared_contract_fixture_like_escape", () => {
    const rows = cases();
    let checked = 0;
    for (const fields of rows) {
      assert.equal(fields.length, 3, JSON.stringify(fields));
      const [kind, raw, wanted] = fields;
      assert.equal(kind, "like", JSON.stringify(fields));
      const input = expand(raw ?? "");
      const expected = expand(wanted ?? "");
      assert.equal(escapeLikeLiteral(input), expected, `input=${JSON.stringify(input)}`);
      checked += 1;
    }
    assert.ok(checked >= 20, "fixture missing LIKE-escape cases");
  });
});
