import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PolicyLintError, lintMigrationSql, lintPolicySet, lintSql } from "../src/rules.ts";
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

await describe("unwrapped auth helper rule (FR-PS-009)", async () => {
  await it("flags_non_uid_helpers_and_accepts_wrapped_calls", () => {
    const jwt =
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING ((auth.jwt() ->> 'role') = 'admin');";
    assert.ok(rulesOf(jwt).includes("unwrapped-helper"));
    const wrapped =
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (((select auth.jwt()) ->> 'role') = 'admin');";
    assert.ok(!rulesOf(wrapped).includes("unwrapped-helper"));
    const email = "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = auth.email());";
    assert.ok(rulesOf(email).includes("unwrapped-helper"));
  });

  await it("handles_case_whitespace_and_mixed_helper_calls", () => {
    const spaced =
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (auth.jwt( ) IS NOT NULL AND owner = auth.uid());";
    const rules = rulesOf(spaced);
    assert.ok(rules.includes("unwrapped-helper"));
    assert.ok(rules.includes("unwrapped-uid"));
    const mixed =
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (owner = (select auth.uid()) AND auth.jwt() IS NOT NULL);";
    const mixedRules = rulesOf(mixed);
    assert.ok(mixedRules.includes("unwrapped-helper"));
    assert.ok(!mixedRules.includes("unwrapped-uid"));
  });

  await it("ignores_lookalikes_names_and_comments", () => {
    for (const sql of [
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (myauth.jwt() IS NOT NULL);",
      'CREATE POLICY "auth.jwt()" ON t FOR SELECT TO authenticated USING (true);',
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (true /* auth.jwt() */);",
    ]) {
      assert.ok(!rulesOf(sql).includes("unwrapped-helper"), sql);
    }
  });
});

await describe("missing-with-check rule (FR-PS-001 static rules)", async () => {
  await it("flags_write_policies_without_check_and_ignores_reads", () => {
    for (const sql of [
      "CREATE POLICY p ON t FOR INSERT TO authenticated;",
      "CREATE POLICY p ON t FOR INSERT TO authenticated USING (true);",
      "CREATE POLICY p ON t FOR UPDATE TO authenticated USING (true);",
      "CREATE POLICY p ON t TO authenticated USING (true);",
    ]) {
      assert.ok(rulesOf(sql).includes("missing-with-check"), sql);
    }
    for (const sql of [
      "CREATE POLICY p ON t FOR SELECT TO authenticated USING (true);",
      "CREATE POLICY p ON t FOR DELETE TO authenticated USING (true);",
    ]) {
      assert.ok(!rulesOf(sql).includes("missing-with-check"), sql);
    }
  });

  await it("accepts_explicit_with_check_clauses", () => {
    for (const sql of [
      "CREATE POLICY p ON t FOR INSERT TO authenticated WITH CHECK (true);",
      "CREATE POLICY p ON t FOR UPDATE TO authenticated USING (true) WITH CHECK (true);",
      "CREATE POLICY p ON t FOR UPDATE TO authenticated WITH CHECK (true);",
      "CREATE POLICY p ON t FOR ALL TO authenticated USING (true) WITH   CHECK (true);",
    ]) {
      assert.ok(!rulesOf(sql).includes("missing-with-check"), sql);
    }
  });

  await it("ignores_comments_strings_and_policy_names", () => {
    for (const sql of [
      "CREATE POLICY p ON t FOR INSERT TO authenticated /* WITH CHECK (true) */;",
      'CREATE POLICY "with check" ON t FOR INSERT TO authenticated USING (true);',
      "CREATE POLICY p ON t FOR INSERT TO authenticated USING (note = 'WITH CHECK (true)');",
    ]) {
      assert.ok(rulesOf(sql).includes("missing-with-check"), sql);
    }
    assert.ok(
      !rulesOf(
        "CREATE POLICY p ON t FOR INSERT TO authenticated /* note */ WITH CHECK (owner = (select auth.uid()));",
      ).includes("missing-with-check"),
    );
  });

  await it("falls_back_token_safely_for_unmodeled_policy_shapes", () => {
    assert.ok(
      !rulesOf(
        "CREATE POLICY p ON t AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (true);",
      ).includes("missing-with-check"),
    );
    for (const sql of [
      "CREATE POLICY p ON t AS PERMISSIVE FOR INSERT TO authenticated /* WITH CHECK (true) */;",
      "CREATE POLICY p ON t AS PERMISSIVE FOR INSERT TO authenticated USING (note = 'WITH CHECK (true)');",
    ]) {
      assert.ok(rulesOf(sql).includes("missing-with-check"), sql);
    }
  });
});

await describe("security-definer search_path rule (FR-PS-001 static rules)", async () => {
  await it("flags_security_definer_without_empty_search_path", () => {
    for (const sql of [
      "CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN NEW; END; $$;",
      "CREATE OR REPLACE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN RETURN NEW; END; $$;",
      "CREATE FUNCTION f() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS 'SELECT 1';",
    ]) {
      assert.ok(rulesOf(sql).includes("security-definer-without-search-path"), sql);
    }
    for (const sql of [
      "CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $$ BEGIN RETURN NEW; END; $$;",
      "CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;",
    ]) {
      assert.ok(!rulesOf(sql).includes("security-definer-without-search-path"), sql);
    }
  });

  await it("accepts_pinned_empty_search_path_in_any_option_order", () => {
    for (const sql of [
      "CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NEW; END; $$;",
      "CREATE OR REPLACE FUNCTION f() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS 'SELECT 1';",
      "CREATE FUNCTION f() RETURNS void LANGUAGE sql SET search_path = '' SECURITY DEFINER AS $$ SELECT 1 $$;",
      "CREATE FUNCTION f() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$ SET search_path = '';",
    ]) {
      assert.ok(!rulesOf(sql).includes("security-definer-without-search-path"), sql);
    }
  });

  await it("ignores_comments_strings_and_function_names", () => {
    for (const sql of [
      "CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER /* SET search_path = '' */ AS $$ BEGIN RETURN NEW; END; $$;",
      "CREATE FUNCTION f() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ SELECT 'SET search_path = '''; $$;",
    ]) {
      assert.ok(rulesOf(sql).includes("security-definer-without-search-path"), sql);
    }
    for (const sql of [
      'CREATE FUNCTION "security definer"() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;',
      "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ SELECT 'SECURITY DEFINER'; $$;",
    ]) {
      assert.ok(!rulesOf(sql).includes("security-definer-without-search-path"), sql);
    }
  });

  await it("falls_back_token_safely_for_sql_standard_bodies", () => {
    assert.ok(
      rulesOf("CREATE FUNCTION f() RETURNS int LANGUAGE sql SECURITY DEFINER RETURN 1;").includes(
        "security-definer-without-search-path",
      ),
    );
    assert.ok(
      !rulesOf(
        "CREATE FUNCTION f() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = '' RETURN 1;",
      ).includes("security-definer-without-search-path"),
    );
    assert.ok(
      rulesOf(
        "CREATE FUNCTION f() RETURNS int LANGUAGE sql SECURITY DEFINER /* SET search_path = '' */ RETURN 1;",
      ).includes("security-definer-without-search-path"),
    );
    assert.ok(
      rulesOf(
        "CREATE FUNCTION f() RETURNS text LANGUAGE sql SECURITY DEFINER RETURN 'SET search_path = ''';",
      ).includes("security-definer-without-search-path"),
    );
  });
});

await describe("leading-index rule (FR-DB-011)", async () => {
  const policy =
    "CREATE POLICY p ON docs FOR SELECT TO authenticated USING (owner_id = (select auth.uid()));";

  function setRules(defs: unknown): RuleId[] {
    return lintPolicySet(defs).map((finding) => finding.rule);
  }

  await it("warns_when_uid_column_leads_no_index", () => {
    const rules = setRules([
      {
        table: "docs",
        operation: "select",
        definition: policy,
        indexes: [{ table: "docs", columns: ["created_at"] }],
      },
    ]);
    assert.ok(rules.includes("missing-leading-index"));
  });

  await it("silent_when_uid_column_leads_an_index", () => {
    const rules = setRules([
      {
        table: "docs",
        operation: "select",
        definition: policy,
        indexes: [{ table: "docs", columns: ["owner_id", "created_at"] }],
      },
    ]);
    assert.ok(!rules.includes("missing-leading-index"));
  });

  await it("silent_without_index_metadata", () => {
    // No metadata: the rule cannot judge, so it stays silent (and the
    // single-statement path never sees metadata at all).
    assert.deepEqual(
      rulesOf(policy).filter((rule) => rule === "missing-leading-index"),
      [],
    );
    const rules = setRules([{ table: "docs", operation: "select", definition: policy }]);
    assert.ok(!rules.includes("missing-leading-index"));
  });

  await it("second_position_composite_still_warns", () => {
    // Only the leading column drives an index scan.
    const rules = setRules([
      {
        table: "docs",
        operation: "select",
        definition: policy,
        indexes: [{ table: "docs", columns: ["created_at", "owner_id"] }],
      },
    ]);
    assert.ok(rules.includes("missing-leading-index"));
  });

  await it("detects_qualified_and_reversed_equalities", () => {
    const qualified =
      "CREATE POLICY p ON docs FOR SELECT TO authenticated USING (d.owner_id = (select auth.uid()));";
    const reversed =
      "CREATE POLICY p ON docs FOR SELECT TO authenticated USING ((select auth.uid()) = owner_id);";
    for (const definition of [qualified, reversed]) {
      const warned = setRules([
        {
          table: "docs",
          operation: "select",
          definition,
          indexes: [{ table: "docs", columns: ["created_at"] }],
        },
      ]);
      assert.ok(warned.includes("missing-leading-index"), definition);
      const quiet = setRules([
        {
          table: "docs",
          operation: "select",
          definition,
          indexes: [{ table: "docs", columns: ["owner_id"] }],
        },
      ]);
      assert.ok(!quiet.includes("missing-leading-index"), definition);
    }
  });

  await it("checks_each_uid_column_once", () => {
    const two =
      "CREATE POLICY p ON docs FOR SELECT TO authenticated USING (owner_id = (select auth.uid()) AND team_id = (select auth.uid()));";
    const findings = lintPolicySet([
      {
        table: "docs",
        operation: "select",
        definition: two,
        indexes: [{ table: "docs", columns: ["owner_id"] }],
      },
    ]).filter((finding) => finding.rule === "missing-leading-index");
    assert.equal(findings.length, 1);
    assert.ok(findings[0]?.message.includes("team_id"));
  });

  await it("rejects_bad_index_metadata_fail_closed", () => {
    const base = { table: "docs", operation: "select", definition: policy };
    for (const indexes of [
      "nope",
      [{ table: "docs", columns: [] }],
      [{ table: "docs", columns: ["ok", 42] }],
      [{ table: "", columns: ["owner_id"] }],
      [{ table: "docs", columns: ["x".repeat(64)] }],
    ]) {
      assert.throws(() => lintPolicySet([{ ...base, indexes }]), PolicyLintError);
    }
  });
});

await describe("FR-PS-001 static rules (grants, public buckets, RLS disabled)", async () => {
  await it("flags_overly_broad_grants_and_accepts_scoped_grants", () => {
    for (const sql of [
      "GRANT ALL ON public.items TO authenticated;",
      "GRANT SELECT ON TABLE public.items TO PUBLIC;",
      "GRANT SELECT ON items TO anon;",
      'GRANT EXECUTE ON FUNCTION "public"."do_work"() TO public;',
    ]) {
      assert.ok(rulesOf(sql).includes("overly-broad-grant"), sql);
    }
    for (const sql of [
      "GRANT SELECT, INSERT ON public.items TO authenticated;",
      "REVOKE ALL ON public.items FROM PUBLIC;",
      "SELECT 'GRANT ALL ON items TO PUBLIC';",
    ]) {
      assert.ok(!rulesOf(sql).includes("overly-broad-grant"), sql);
    }
  });

  await it("flags_public_storage_buckets_and_accepts_private_ones", () => {
    for (const sql of [
      "INSERT INTO storage.buckets (id, name, public) VALUES ('avatars', 'avatars', true);",
      "UPDATE storage.buckets SET public = TRUE WHERE id = 'avatars';",
      "INSERT INTO \"storage\".\"buckets\" (id, public) VALUES ('a', false), ('b', true);",
    ]) {
      assert.ok(rulesOf(sql).includes("public-bucket"), sql);
    }
    for (const sql of [
      "INSERT INTO storage.buckets (id, name, public) VALUES ('avatars', 'avatars', false);",
      "UPDATE storage.buckets SET public = false WHERE id = 'avatars';",
      "UPDATE storage.buckets SET name = 'public = true' WHERE id = 'avatars';",
    ]) {
      assert.ok(!rulesOf(sql).includes("public-bucket"), sql);
    }
  });

  await it("flags_rls_disabled_on_alter_and_missing_enable_in_migrations", () => {
    assert.ok(
      rulesOf("ALTER TABLE public.items DISABLE ROW LEVEL SECURITY;").includes("rls-disabled"),
    );

    const missingEnable = `
      CREATE TABLE public.items (id uuid primary key);
      CREATE TABLE notes (id uuid primary key);
    `;
    const missingFindings = lintMigrationSql(missingEnable).filter(
      (f) => f.rule === "rls-disabled",
    );
    assert.equal(missingFindings.length, 2);
    assert.ok(missingFindings.some((f) => f.table === "public.items"));
    assert.ok(missingFindings.some((f) => f.table === "public.notes"));

    const securedMigration = `
      CREATE TABLE IF NOT EXISTS public.items (id uuid primary key);
      ALTER TABLE items ENABLE ROW LEVEL SECURITY;
      CREATE POLICY items_owner ON public.items FOR SELECT TO authenticated USING (id = (select auth.uid()));
      CREATE TEMP TABLE scratch (x int);
      CREATE TABLE internal.audit (id uuid);
      CREATE FUNCTION public.ping() RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT 'ok; CREATE TABLE leak (id int);'; $$;
    `;
    assert.deepEqual(lintMigrationSql(securedMigration), []);
  });
});
