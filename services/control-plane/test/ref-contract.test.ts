import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseProjectRef } from "../src/refs.ts";

// Cross-language contract: the SAME fixture drives the control-plane ref
// parser and the Rust validator (`crates/common/src/ids.rs`, `include_str!`),
// so the two `^[a-z0-9]{20}$` rules cannot drift.
//
// NOTE (reviewed): eslint-security flags the `token === "<TOKEN>"` sentinel
// comparisons below as "possible timing attacks". False positive: these are
// non-secret fixture literals. Rule stays ON (docs/agent/AGENT.md §8).

function expand(token: string): string {
  if (token === "<EMPTY>") {
    return "";
  }
  if (token === "<SHORT>") {
    return "a".repeat(19);
  }
  if (token === "<LONG>") {
    return "a".repeat(21);
  }
  return token;
}

function cases(): string[][] {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const raw = readFileSync(join(root, "packages", "schemas", "project-refs.txt"), "utf8");
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split("\t"));
}

function accepts(input: string): boolean {
  try {
    parseProjectRef(input);
    return true;
  } catch {
    return false;
  }
}

await describe("project-ref contract (SRS 11.2)", async () => {
  await it("srs_11_2__shared_contract_fixture_project_ref", () => {
    const rows = cases();
    let checked = 0;
    for (const fields of rows) {
      assert.equal(fields.length, 3, JSON.stringify(fields));
      const [kind, raw, expected] = fields;
      assert.equal(kind, "ref", JSON.stringify(fields));
      const input = expand(raw ?? "");
      assert.equal(accepts(input), expected === "ok", `input=${JSON.stringify(input)}`);
      checked += 1;
    }
    assert.ok(checked >= 12, "fixture missing project-ref cases");
  });
});
