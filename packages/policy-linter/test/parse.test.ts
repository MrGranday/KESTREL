import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSource, tokenize } from "../src/parse.ts";
import { lintSql } from "../src/rules.ts";

await describe("tokenizer", async () => {
  await it("tokenizes_words_quotes_and_punct_with_offsets", () => {
    const tokens = tokenize("CREATE POLICY p ON public.docs FOR SELECT;");
    assert.ok(tokens !== null);
    assert.deepEqual(
      tokens.map((token) => [token.kind, token.text]),
      [
        ["word", "CREATE"],
        ["word", "POLICY"],
        ["word", "p"],
        ["word", "ON"],
        ["word", "public"],
        ["punct", "."],
        ["word", "docs"],
        ["word", "FOR"],
        ["word", "SELECT"],
        ["punct", ";"],
      ],
    );
    // Offsets slice the original input back.
    const name = tokens[2];
    assert.ok(name !== undefined);
    assert.equal("CREATE POLICY p ON public.docs FOR SELECT;".slice(name.start, name.end), "p");
  });

  await it("skips_comments_and_resolves_escapes", () => {
    const tokens = tokenize("SELECT -- line\n/* block */ 'it''s' \"a\"\"b\";");
    assert.ok(tokens !== null);
    assert.deepEqual(
      tokens.map((token) => [token.kind, token.text]),
      [
        ["word", "SELECT"],
        ["string", "it's"],
        ["quoted", 'a"b'],
        ["punct", ";"],
      ],
    );
  });

  await it("skips_dollar_quoted_bodies_opaquely", () => {
    const tokens = tokenize("SELECT $body$ USING (x) $body$;");
    assert.ok(tokens !== null);
    assert.ok(tokens.some((token) => token.kind === "string"));
    assert.ok(!tokens.some((token) => token.kind === "word" && token.text === "USING"));
  });

  await it("rejects_unterminated_constructs", () => {
    assert.equal(tokenize("SELECT 'oops;"), null);
    assert.equal(tokenize('SELECT "oops;'), null);
    assert.equal(tokenize("SELECT 1; /* never ends"), null);
    assert.equal(tokenize("SELECT $tag$oops;"), null);
  });
});

await describe("policy parser (FR-PS-009 groundwork)", async () => {
  await it("parses_full_policy_with_source_slices", () => {
    const source =
      "CREATE POLICY p ON public.docs FOR SELECT TO authenticated, anon USING (owner = (select auth.uid())) WITH CHECK (true);";
    const parsed = parseSource(source);
    assert.ok(parsed !== null && parsed.kind === "policy");
    assert.equal(parsed.name, "p");
    assert.equal(parsed.table, "public.docs");
    assert.equal(parsed.command, "select");
    assert.deepEqual(parsed.roles, ["authenticated", "anon"]);
    assert.equal(parsed.using, "owner = (select auth.uid())");
    assert.equal(parsed.check, "true");
  });

  await it("accepts_missing_for_and_to_as_null_and_empty", () => {
    const parsed = parseSource("CREATE POLICY p ON docs USING (true);");
    assert.ok(parsed !== null && parsed.kind === "policy");
    assert.equal(parsed.command, null);
    assert.deepEqual(parsed.roles, []);
    assert.equal(parsed.using, "true");
    assert.equal(parsed.check, null);
  });

  await it("reads_quoted_table_names", () => {
    const parsed = parseSource(
      'CREATE POLICY p ON "my table" FOR SELECT TO authenticated USING (true);',
    );
    assert.ok(parsed !== null && parsed.kind === "policy");
    assert.equal(parsed.table, "my table");
  });

  await it("rejects_garbage_fail_closed", () => {
    assert.equal(parseSource("SELECT 1;"), null);
    assert.equal(parseSource(""), null);
    assert.equal(parseSource("CREATE POLICY;"), null);
    assert.equal(parseSource("CREATE POLICY p ON;"), null);
    assert.equal(parseSource("CREATE POLICY p ON t FOR MERGE TO r USING (true);"), null);
    assert.equal(parseSource("CREATE POLICY p ON t USING (unbalanced;"), null);
    assert.equal(parseSource("CREATE POLICY p ON t FOR SELECT TO r USING (true) TRAILING;"), null);
  });

  await it("parses_views_and_invoker_option", () => {
    const plain = parseSource("CREATE VIEW public.v AS SELECT 1;");
    assert.ok(plain !== null && plain.kind === "view");
    assert.equal(plain.table, "public.v");
    assert.equal(plain.invoker, false);
    const secure = parseSource(
      "CREATE OR REPLACE VIEW public.v WITH (security_invoker = true) AS SELECT 1;",
    );
    assert.ok(secure !== null && secure.kind === "view");
    assert.equal(secure.invoker, true);
    const off = parseSource("CREATE VIEW v WITH (security_invoker = false) AS SELECT 1;");
    assert.ok(off !== null && off.kind === "view");
    assert.equal(off.invoker, false);
  });
});

await describe("parser-assisted table fallback", async () => {
  await it("attributes_quoted_tables_the_regex_misses", () => {
    const findings = lintSql(
      'CREATE POLICY p ON "my table" FOR SELECT TO authenticated USING (true);',
    );
    assert.equal(findings.length, 0);
    const bad = lintSql('CREATE POLICY p ON "my table" FOR SELECT USING (true);');
    assert.deepEqual(
      bad.filter((finding) => finding.rule === "missing-to").map((finding) => finding.table),
      ["my table"],
    );
  });

  await it("leaves_unquoted_tables_on_the_regex_path", () => {
    const findings = lintSql("CREATE POLICY p ON docs FOR SELECT USING (true);");
    const tables = findings.map((finding) => finding.table);
    assert.ok(tables.includes("docs"));
  });
});
