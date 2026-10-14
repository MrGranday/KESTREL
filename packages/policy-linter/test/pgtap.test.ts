import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { escapeLiteral, findingsToTap } from "../src/pgtap.ts";
import type { Finding } from "../src/rules.ts";

const ERROR: Finding = {
  rule: "missing-to",
  severity: "error",
  message: "Policy has no TO clause.",
  table: "orders",
};

const WARNING: Finding = {
  rule: "for-all",
  severity: "warning",
  message: "Write one policy per operation.",
};

function testLineCount(script: string): number {
  return script.split("\n").filter((line) => line.startsWith("SELECT ok(")).length;
}

function planCount(script: string): number {
  const match = /SELECT plan\((\d+)\);/.exec(script);
  assert.ok(match?.[1] !== undefined);
  return Number(match[1]);
}

await describe("pgtap emit (FR-PS-010)", async () => {
  await it("emits_exact_shape_for_empty_error_and_mixed_sets", () => {
    assert.equal(
      findingsToTap([]),
      "-- kestrel policy lint: policy (generated; FR-PS-010)\n" +
        "SELECT plan(1);\n" +
        "SELECT ok(true, 'lint clean');\n",
    );
    const mixed = findingsToTap([ERROR, WARNING], { suite: "orders suite" });
    assert.ok(mixed.includes("-- WARNING for-all: Write one policy per operation."));
    assert.ok(
      mixed.includes("SELECT ok(false, '[missing-to (orders)] Policy has no TO clause.');"),
    );
    assert.ok(mixed.includes("SELECT ok(false, '1 policy error(s)');"));
  });

  await it("plan_count_always_matches_emitted_tests", () => {
    for (const set of [[], [ERROR], [WARNING], [ERROR, WARNING, ERROR]]) {
      const script = findingsToTap(set);
      assert.equal(testLineCount(script), planCount(script));
    }
  });

  await it("escapes_quotes_and_rejects_nul", () => {
    const script = findingsToTap([
      { rule: "x", severity: "error", message: "it's O'Brien's", table: "t't" },
    ]);
    assert.ok(script.includes("it''s O''Brien''s"), script);
    assert.ok(script.includes("(t''t)"), script);
    assert.equal(escapeLiteral("a'b"), "a''b");
    assert.throws(() => findingsToTap([{ rule: "x", severity: "error", message: "a\0b" }]), Error);
  });

  await it("rejects_bad_inputs_fail_closed", () => {
    for (const bad of ["nope", null, ["x".repeat(5)]]) {
      assert.throws(() => findingsToTap(bad), Error, "bad input");
    }
    assert.throws(() => findingsToTap([{ rule: "", severity: "error", message: "m" }]), Error);
    assert.throws(() => findingsToTap([{ rule: "r", severity: "fatal", message: "m" }]), Error);
    assert.throws(() => findingsToTap([], { suite: "no;drop" }), Error);
    assert.throws(() => findingsToTap([], null), Error);
  });

  await it("is_deterministic", () => {
    const set = [ERROR, WARNING];
    assert.equal(findingsToTap(set, { suite: "s" }), findingsToTap(set, { suite: "s" }));
  });
});
