import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PolicyLintError, lintPolicySet, lintSql } from "../src/rules.ts";
import type { RuleId } from "../src/rules.ts";

function rulesOf(sql: string): RuleId[] {
  return lintSql(sql).map((finding) => finding.rule);
}

await describe("policy linter corpus (FR-PS-009 subset)", async () => {
  await it("flags_missing_to_but_accepts_explicit_roles", () => {
    assert.deepEqual(rulesOf("CREATE POLICY p ON t FOR SELECT TO authenticated USING (true);"), []);
    assert.ok(rulesOf("CREATE POLICY p ON t FOR SELECT USING (true);").includes("missing-to"));
  });

  await it("flags_for_all_and_defaults", () => {
    assert.ok(
      rulesOf("CREATE POLICY p ON t FOR ALL TO authenticated USING (true);").includes("for-all"),
    );
    assert.ok(rulesOf("CREATE POLICY p ON t TO authenticated USING (true);").includes("for-all"));
    assert.ok(
      !rulesOf("CREATE POLICY p ON t FOR SELECT TO authenticated USING (true);").includes(
        "for-all",
      ),
    );
  });

  await it("flags_user_metadata_and_accepts_app_metadata", () => {
    assert.deepEqual(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = (select auth.uid()));",
      ),
      [],
    );
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING ((auth.jwt() -> 'user_metadata' ->> 'r') = 'x');",
      ).includes("user-metadata"),
    );
  });

  await it("flags_null_unsafe_uid_unless_guarded", () => {
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.uid());",
      ).includes("null-unsafe-uid"),
    );
    assert.ok(
      !rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.uid() AND auth.uid() IS NOT NULL);",
      ).includes("null-unsafe-uid"),
    );
  });

  await it("flags_unwrapped_helpers_and_accepts_wrapped", () => {
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.uid());",
      ).includes("unwrapped-uid"),
    );
    assert.ok(
      !rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = (select auth.uid()));",
      ).includes("unwrapped-uid"),
    );
  });

  await it("flags_views_without_security_invoker", () => {
    assert.ok(
      rulesOf("CREATE VIEW public.v AS SELECT 1;").includes("view-without-security-invoker"),
    );
    assert.deepEqual(
      rulesOf("CREATE VIEW public.v WITH (security_invoker = true) AS SELECT 1;"),
      [],
    );
  });

  await it("update_without_select_detected_per_table", () => {
    const findings = lintPolicySet([
      {
        table: "orders",
        operation: "update",
        definition: "CREATE POLICY u ON orders FOR UPDATE TO authenticated USING (true);",
      },
    ]);
    assert.ok(findings.map((finding) => finding.rule).includes("update-without-select"));
    const paired = lintPolicySet([
      {
        table: "orders",
        operation: "update",
        definition: "CREATE POLICY u ON orders FOR UPDATE TO authenticated USING (true);",
      },
      {
        table: "orders",
        operation: "select",
        definition: "CREATE POLICY s ON orders FOR SELECT TO authenticated USING (true);",
      },
    ]);
    assert.ok(!paired.map((finding) => finding.rule).includes("update-without-select"));
  });

  await it("rejects_bad_inputs_fail_closed", () => {
    for (const bad of ["", 42, null, "x".repeat(2_000_000)]) {
      assert.throws(() => lintSql(bad), PolicyLintError, JSON.stringify(String(bad)).slice(0, 20));
    }
    assert.throws(() => lintPolicySet("nope"), PolicyLintError);
    assert.throws(
      () =>
        lintPolicySet([{ table: "", operation: "select", definition: "CREATE POLICY p ON t;" }]),
      PolicyLintError,
    );
    assert.throws(
      () => lintPolicySet([{ table: "t", operation: "merge", definition: "x" }] as unknown),
      PolicyLintError,
    );
  });

  await it("non_policy_statements_yield_no_findings", () => {
    assert.deepEqual(lintSql("SELECT 1;"), []);
    assert.deepEqual(lintSql("CREATE TABLE t (id int);"), []);
  });
});
