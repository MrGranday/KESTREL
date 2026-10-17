import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { stripComments } from "../src/parse.ts";
import { lintSql } from "../src/rules.ts";
import type { RuleId } from "../src/rules.ts";

function rulesOf(sql: string): RuleId[] {
  return lintSql(sql).map((finding) => finding.rule);
}

await describe("stripComments (linear, quote-aware)", async () => {
  await it("blanks_line_and_block_comments_but_keeps_layout", () => {
    assert.equal(stripComments("a -- x\nb /* y */ c"), "a  \nb   c");
  });

  await it("keeps_comment_markers_inside_strings_and_quoted_identifiers", () => {
    assert.equal(stripComments("'a--b' \"c/*d*/\" -- gone"), "'a--b' \"c/*d*/\"  ");
  });

  await it("keeps_dollar_quoted_bodies_verbatim", () => {
    assert.equal(stripComments("$tag$ -- not a comment $tag$"), "$tag$ -- not a comment $tag$");
  });
});

await describe("comment-safe policy body", async () => {
  await it("block_comment_inside_body_does_not_trigger_uid_rules", () => {
    assert.deepEqual(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (true /* owner = auth.uid() */);",
      ),
      [],
    );
  });

  await it("line_comment_inside_body_does_not_trigger_uid_rules", () => {
    assert.deepEqual(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (true -- auth.uid() = owner\n);",
      ),
      [],
    );
  });

  await it("comment_inside_body_does_not_trigger_user_metadata", () => {
    assert.ok(
      !rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING (true /* user_metadata */);",
      ).includes("user-metadata"),
    );
  });

  await it("real_expression_alongside_a_comment_is_still_flagged", () => {
    const rules = rulesOf(
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.uid() /* x */);",
    );
    assert.ok(rules.includes("null-unsafe-uid"));
    assert.ok(rules.includes("unwrapped-uid"));
  });

  await it("comment_markers_inside_a_string_literal_are_not_mistaken_for_comments", () => {
    // A naive regex stripper would eat `/*b*/` inside the string and could
    // hide a real finding; the body still contains user_metadata.
    assert.ok(
      rulesOf(
        "CREATE POLICY p ON t FOR SELECT TO authenticated USING ((auth.jwt() -> 'user_metadata' ->> 'r') = 'a/*b*/c');",
      ).includes("user-metadata"),
    );
  });
});
