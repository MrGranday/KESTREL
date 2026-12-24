import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FILTER_OPERATORS, SORT_DIRECTIONS } from "../src/resources.ts";

// Cross-language contract: the SAME fixture drives the planner's
// `parse_filter_op` / `parse_sort_dir` (`crates/data-api/src/lib.rs`,
// `include_str!`), so the operator and sort-direction sets the SDK accepts
// cannot drift from the ones the server accepts.
//
// NOTE (reviewed): eslint-security flags the `token === "<EMPTY>"` sentinel
// comparison below as "possible timing attacks". False positive: this is a
// non-secret fixture literal, not a credential comparison. Rule stays ON
// (docs/agent/AGENT.md §8 — no rule relaxed).

const OPS: readonly string[] = FILTER_OPERATORS;
const SORTS: readonly string[] = SORT_DIRECTIONS;

function expand(token: string): string {
  if (token === "<EMPTY>") {
    return "";
  }
  return token;
}

function cases(): string[][] {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const raw = readFileSync(join(root, "packages", "schemas", "filter-ops.txt"), "utf8");
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split("\t"));
}

await describe("filter-op and sort-direction allow-list contract (FR-API-003)", async () => {
  await it("fr_api_003__shared_contract_fixture_filter_ops_and_sort_dirs", () => {
    const rows = cases();
    let ops = 0;
    let sorts = 0;
    for (const fields of rows) {
      assert.equal(fields.length, 3, JSON.stringify(fields));
      const [kind, raw, expected] = fields;
      const input = expand(raw ?? "");
      const ok = expected === "ok";
      if (kind === "op") {
        assert.equal(OPS.includes(input), ok, `op=${JSON.stringify(input)}`);
        ops += 1;
      } else if (kind === "sort") {
        assert.equal(SORTS.includes(input), ok, `sort=${JSON.stringify(input)}`);
        sorts += 1;
      } else {
        assert.fail(`unknown fixture kind ${JSON.stringify(kind)}`);
      }
    }
    assert.ok(ops >= 20 && sorts >= 8, "fixture missing op/sort cases");
  });
});
