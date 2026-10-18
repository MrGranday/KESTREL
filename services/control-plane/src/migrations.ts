/**
 * Control-plane migration runner — FR-DB-005 (ordered, checksummed).
 *
 * Applies `db/control-plane/migrations/NNNN_name.sql` in version order, each in
 * its own transaction, recording `(filename, checksum)` in
 * `control_schema_migrations`. Re-running is a no-op; an already-applied file
 * whose checksum changed fails closed (drift), as does an applied migration
 * missing from the manifest. The same code drives `npm run migrate`, the
 * manifest test, and the DB integration test, so they cannot disagree.
 */

import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";

/** `db/control-plane/migrations`, resolved from this module (repo-root relative). */
export const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "db",
  "control-plane",
  "migrations",
);

/** Canonical migration filename (`NNNN_name.sql`, 1-6 digits, lowercase name). */
export const MIGRATION_FILENAME = /^(\d{1,6})_[a-z0-9_]+\.sql$/;

const MIGRATIONS_TABLE = "control_schema_migrations";

export interface MigrationFile {
  readonly name: string;
  readonly version: number;
  readonly sql: string;
  readonly checksum: string;
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** List migration files in strict version order; fail closed on bad names/order. */
export async function listMigrations(dir: string = MIGRATIONS_DIR): Promise<MigrationFile[]> {
  const entries = await readdir(dir);
  const names = entries.filter((name) => name.endsWith(".sql")).sort();
  const files: MigrationFile[] = [];
  let previous = 0;
  for (const name of names) {
    const match = MIGRATION_FILENAME.exec(name);
    if (match === null) {
      throw new Error(`Invalid migration filename: ${name}`);
    }
    const version = Number.parseInt(match[1] as string, 10);
    if (version <= previous) {
      throw new Error(`Migration versions must strictly increase (saw ${name}).`);
    }
    previous = version;
    const sql = await readFile(join(dir, name), "utf8");
    files.push({ name, version, sql, checksum: sha256(sql) });
  }
  return files;
}

/**
 * Apply every pending migration and return the names applied this run (empty
 * when already up to date). Throws on checksum drift or an unknown applied file.
 */
export async function runMigrations(pool: Pool, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  const files = await listMigrations(dir);
  await pool.query(
    `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
       filename text PRIMARY KEY,
       checksum text NOT NULL,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  const result = await pool.query<{ filename: string; checksum: string }>(
    `SELECT filename, checksum FROM ${MIGRATIONS_TABLE}`,
  );
  const applied = new Map(result.rows.map((row) => [row.filename, row.checksum]));

  const manifest = new Set(files.map((file) => file.name));
  for (const filename of applied.keys()) {
    if (!manifest.has(filename)) {
      throw new Error(`Applied migration ${filename} is missing from the manifest.`);
    }
  }

  const appliedNow: string[] = [];
  for (const file of files) {
    const previous = applied.get(file.name);
    if (previous !== undefined) {
      if (previous !== file.checksum) {
        throw new Error(`Migration ${file.name} changed after it was applied (checksum drift).`);
      }
      continue;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(file.sql);
      await client.query(`INSERT INTO ${MIGRATIONS_TABLE} (filename, checksum) VALUES ($1, $2)`, [
        file.name,
        file.checksum,
      ]);
      await client.query("COMMIT");
      appliedNow.push(file.name);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  return appliedNow;
}
