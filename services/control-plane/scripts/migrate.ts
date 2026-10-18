/**
 * CLI: apply the control-plane migrations to the database in DATABASE_URL.
 * Thin wrapper over {@link runMigrations} so the script and the tests share one
 * implementation. Usage: `DATABASE_URL=... npm run migrate`.
 */

import { Pool } from "pg";
import { runMigrations } from "../src/migrations.ts";

const dsn = process.env["DATABASE_URL"];
if (dsn === undefined || dsn.length === 0) {
  console.error("DATABASE_URL is required (a Postgres DSN).");
  process.exit(2);
}

const pool = new Pool({ connectionString: dsn });
try {
  const applied = await runMigrations(pool);
  if (applied.length === 0) {
    console.log("control-plane migrations: already up to date");
  } else {
    console.log(`control-plane migrations: applied ${applied.join(", ")}`);
  }
} finally {
  await pool.end();
}
