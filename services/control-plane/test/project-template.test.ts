/**
 * Project bootstrap template tests (P1-E02-T02, FR-SD-001/FR-SD-002).
 *
 * The template is the source of secure defaults applied to every project
 * database, so these guard its invariants without a database: it is found at
 * the documented path, stays ASCII/LF for clean diffs, is idempotent
 * (re-runnable), enables RLS on new public tables, and revokes broad access.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PROJECT_TEMPLATE_FILE, readProjectTemplate } from "../src/project-template.ts";

await describe("project bootstrap template (P1-E02-T02)", async () => {
  await it("p1_e02_t02__template_file_is_the_documented_one", () => {
    assert.equal(PROJECT_TEMPLATE_FILE, "001_secure_defaults.sql");
  });

  await it("p1_e02_t02__template_reads_and_is_ascii_only", async () => {
    const sql = await readProjectTemplate();
    assert.ok(sql.length > 0);
    const nonAscii = [...sql].filter((ch) => (ch.codePointAt(0) ?? 0) > 0x7f);
    assert.deepEqual(nonAscii, [], "template must be ASCII");
    assert.equal(sql.includes("\r"), false, "template must be LF-only");
  });

  await it("p1_e02_t02__template_is_re_runnable_after_a_crash", async () => {
    const sql = await readProjectTemplate();
    for (const marker of [
      "CREATE SCHEMA IF NOT EXISTS kestrel_private",
      "CREATE OR REPLACE FUNCTION kestrel_private.auto_enable_rls",
      "IF NOT EXISTS (SELECT 1 FROM pg_roles",
      "IF NOT EXISTS (\n    SELECT 1 FROM pg_event_trigger",
    ]) {
      assert.ok(sql.includes(marker), `missing idempotency guard: ${marker}`);
    }
  });

  await it("p1_e02_t02__template_enforces_secure_defaults", async () => {
    const sql = await readProjectTemplate();
    for (const marker of [
      "REVOKE CREATE ON SCHEMA public FROM PUBLIC",
      "REVOKE ALL ON DATABASE %I FROM PUBLIC",
      "current_database()",
      "ENABLE ROW LEVEL SECURITY",
      "WHERE command_tag = 'CREATE TABLE'",
      "cmd.schema_name = 'public'",
      "CREATE ROLE anon",
      "CREATE ROLE authenticated",
      "CREATE ROLE service_role",
    ]) {
      assert.ok(sql.includes(marker), `missing secure-default rule: ${marker}`);
    }
  });

  await it("p1_e02_t02__workspace_template_declares_its_schema_before_use", async () => {
    const sql = await readProjectTemplate();
    const schemaAt = sql.indexOf("CREATE SCHEMA IF NOT EXISTS kestrel_private");
    const fnAt = sql.indexOf("CREATE OR REPLACE FUNCTION kestrel_private.auto_enable_rls");
    assert.ok(schemaAt >= 0 && fnAt > schemaAt, "schema must exist before the helper function");
  });

  await it("p1_e02_t02__missing_template_fails_closed", async () => {
    await assert.rejects(readProjectTemplate("C:\\definitely\\not\\a\\dir"));
  });
});
