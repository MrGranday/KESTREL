import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATION_FILENAME, MIGRATIONS_DIR, listMigrations } from "../src/migrations.ts";

const EXPECTED = [
  "0001_organizations.sql",
  "0002_projects.sql",
  "0003_project_api_keys.sql",
  "0004_audit_events.sql",
  "0005_operations.sql",
  "0006_idempotency_keys.sql",
  "0007_project_api_key_material.sql",
];

await describe("control-plane migration manifest (FR-DB-005)", async () => {
  await it("fr_db_005__manifest_is_ordered_named_and_complete", async () => {
    const files = await listMigrations();
    assert.deepEqual(
      files.map((file) => file.name),
      EXPECTED,
    );
    let previous = 0;
    for (const file of files) {
      assert.match(file.name, MIGRATION_FILENAME);
      assert.ok(file.version > previous, `versions must strictly increase at ${file.name}`);
      previous = file.version;
      assert.ok(file.sql.trim().length > 0, `${file.name} must not be empty`);
      assert.match(file.sql, /CREATE TABLE/, `${file.name} must define a table`);
      assert.match(file.sql, /--/, `${file.name} must carry a comment header`);
    }
  });

  await it("fr_db_005__checksums_are_sha256_of_the_file_content", async () => {
    const files = await listMigrations();
    for (const file of files) {
      assert.equal(file.checksum, createHash("sha256").update(file.sql, "utf8").digest("hex"));
      assert.match(file.checksum, /^[0-9a-f]{64}$/);
    }
  });

  await it("fr_db_005__migrations_dir_resolves_to_the_repo_manifest", () => {
    assert.match(MIGRATIONS_DIR.replaceAll("\\", "/"), /\/db\/control-plane\/migrations$/);
  });

  await it("fr_db_005__bad_or_out_of_order_filenames_fail_closed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kestrel-mig-"));
    try {
      await writeFile(join(dir, "bad.sql"), "SELECT 1;");
      await assert.rejects(listMigrations(dir), /Invalid migration filename/);

      await rm(join(dir, "bad.sql"));
      await writeFile(join(dir, "10_a.sql"), "SELECT 1;");
      await writeFile(join(dir, "2_b.sql"), "SELECT 1;");
      await assert.rejects(listMigrations(dir), /strictly increase/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
