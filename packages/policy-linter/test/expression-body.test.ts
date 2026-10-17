import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lintPolicySet, lintSql } from "../src/rules.ts";
import type { RuleId } from "../src/rules.ts";

function rulesOf(sql: string): RuleId[] {
  return lintSql(sql).map((finding) => finding.rule);
}

await describe("expression rules scan the parsed policy body", async () => {
  await it("policy_name_user_metadata_is_not_flagged", () => {
    // The identifier appears in the policy NAME, not in USING/WITH CHECK.
    assert.ok(
      !rulesOf(
        "CREATE POLICY user_metadata ON t FOR SELECT TO authenticated USING (true);",
      ).includes("user-metadata"),
    );
  });

  await it("header_comment_expression_does_not_fool_uid_rules", () => {
    // `auth.uid()` lives in a comment before USING; the body is `true`.
    assert.deepEqual(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated /* owner = auth.uid() */ USING (true);",
      ),
      [],
    );
  });

  await it("expression_rules_still_fire_inside_the_body", () => {
    const rules = rulesOf(
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.uid());",
    );
    assert.ok(rules.includes("null-unsafe-uid"));
    assert.ok(rules.includes("unwrapped-uid"));
  });

  await it("user_metadata_inside_body_is_still_flagged", () => {
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING ((auth.jwt() -> 'user_metadata' ->> 'r') = 'x');",
      ).includes("user-metadata"),
    );
  });

  await it("leading_index_columns_come_from_the_body_only", () => {
    const findings = lintPolicySet([
      {
        table: "docs",
        operation: "select",
        definition:
          "CREATE POLICY p ON docs FOR SELECT TO authenticated /* fake = (select auth.uid()) */ USING (owner_id = (select auth.uid()));",
        indexes: [{ table: "docs", columns: ["created_at"] }],
      },
    ]).filter((finding) => finding.rule === "missing-leading-index");
    assert.equal(findings.length, 1);
    assert.ok(findings[0]?.message.includes("owner_id"));
  });

  await it("falls_back_to_whole_statement_when_unparseable", () => {
    const rules = rulesOf(
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.uid()) TRAILING;",
    );
    assert.ok(rules.includes("null-unsafe-uid"));
    assert.ok(rules.includes("unwrapped-uid"));
  });
});
