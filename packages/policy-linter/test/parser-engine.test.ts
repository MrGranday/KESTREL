import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lintSql } from "../src/rules.ts";
import type { RuleId } from "../src/rules.ts";

function rulesOf(sql: string): RuleId[] {
  return lintSql(sql).map((finding) => finding.rule);
}

await describe("parser-driven rules (FR-PS-009 parser engine)", async () => {
  await it("comment_to_clause_does_not_hide_missing_to", () => {
    // The heuristic regex sees `TO authenticated` inside the comment; the
    // parser strips comments, so the policy really has no TO clause.
    assert.ok(
      rulesOf("CREATE POLICY p ON t FOR SELECT /* TO authenticated */ USING (true);").includes(
        "missing-to",
      ),
    );
  });

  await it("comment_command_does_not_mask_for_all", () => {
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t /* FOR SELECT */ FOR ALL TO authenticated USING (true);",
      ).includes("for-all"),
    );
  });

  await it("string_command_does_not_mask_for_all", () => {
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t FOR ALL TO authenticated USING (note = 'FOR SELECT');",
      ).includes("for-all"),
    );
  });

  await it("string_security_invoker_does_not_fool_view_rule", () => {
    // The heuristic regex sees the identifier in the query text; the parser
    // knows the view has no security_invoker option.
    assert.ok(
      rulesOf("CREATE VIEW v AS SELECT 'security_invoker' AS s;").includes(
        "view-without-security-invoker",
      ),
    );
  });

  await it("explicit_view_option_stays_clean", () => {
    assert.deepEqual(
      rulesOf("CREATE VIEW v WITH (security_invoker = true) AS SELECT 'security_invoker' AS s;"),
      [],
    );
  });

  await it("falls_back_to_heuristics_when_unparseable", () => {
    // Trailing garbage defeats the focused parser, so the text path governs.
    assert.ok(
      rulesOf("CREATE POLICY p ON t FOR SELECT USING (true) TRAILING;").includes("missing-to"),
    );
  });

  await it("parser_attributes_table_in_findings", () => {
    const findings = lintSql(
      'CREATE POLICY p ON "my table" FOR SELECT /* TO authenticated */ USING (true);',
    );
    assert.deepEqual(
      findings.filter((finding) => finding.rule === "missing-to").map((finding) => finding.table),
      ["my table"],
    );
  });
});
