/**
 * Control-plane composition root — P1-E02-T01.
 *
 * Turns environment configuration into a ready {@link ControlPlaneRuntime}:
 * with `DATABASE_URL` set it migrates the control database and wires the
 * durable `PgControlStore` + `PgIdempotencyStore` (one shared pool); without
 * it, the deterministic in-memory stand-ins. Keeping the decision in one place
 * means `app.ts`/`routes.ts` never branch on the environment, and tests can
 * assert the in-memory path without a database.
 */

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { buildApp } from "./app.ts";
import { InMemoryIdempotencyStore } from "./idempotency.ts";
import type { IdempotencyStore } from "./idempotency.ts";
import { runMigrations } from "./migrations.ts";
import { PgIdempotencyStore } from "./pg-idempotency.ts";
import {
  pgProjectDatabaseProvisioner,
  type ProjectDatabaseProvisioner,
} from "./project-database.ts";
import { TierSWarmDatabasePool, type WarmDatabasePool } from "./project-database-pool.ts";
import { readProjectTemplate } from "./project-template.ts";
import { PgControlStore } from "./pg-store.ts";
import { InMemoryControlStore } from "./store.ts";
import type { ControlStore } from "./store.ts";

/** The (only) environment the composition root reads. */
export interface RuntimeEnv {
  readonly DATABASE_URL?: string | undefined;
  readonly PORT?: string | undefined;
  readonly HOST?: string | undefined;
}

export interface ControlPlaneRuntime {
  readonly app: FastifyInstance;
  readonly store: ControlStore;
  readonly idempotency: IdempotencyStore;
  /**
   * Per-project database provisioning (FR-DB-001/FR-SD-001). Present only in
   * the durable runtime; the in-memory stand-in has no data plane.
   */
  readonly projectDatabases: ProjectDatabaseProvisioner | null;
  /**
   * Tier S warm reserve wired into project creation (FR-PL-009, SRS §10.2).
   * Present only in the durable runtime, like {@link projectDatabases}.
   */
  readonly projectDatabasePool: WarmDatabasePool | null;
  /** True when backed by Postgres (`DATABASE_URL` set), false for in-memory. */
  readonly durable: boolean;
  /** Stop accepting requests and release the pool (idempotent). */
  close(): Promise<void>;
}

const DEFAULT_PORT = 3001;

/** Parse `PORT` (default 3001) or throw on anything outside 1..65535. */
export function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer in 1..65535.");
  }
  return port;
}

/**
 * Build the runtime from `env`. When durable, migrations are applied before
 * the app is built; a migration failure closes the pool and rejects so the
 * process never starts against a half-migrated database.
 */
export async function buildRuntime(env: RuntimeEnv): Promise<ControlPlaneRuntime> {
  const dsn = env.DATABASE_URL;
  if (dsn !== undefined && dsn.length > 0) {
    const pool = new Pool({ connectionString: dsn });
    let template: string;
    try {
      template = await readProjectTemplate();
      await runMigrations(pool);
    } catch (error) {
      await pool.end();
      throw error;
    }
    const store = new PgControlStore({ pool });
    const idempotency = new PgIdempotencyStore({ pool });
    const projectDatabases = pgProjectDatabaseProvisioner(pool, template);
    const projectDatabasePool = new TierSWarmDatabasePool({ provisioner: projectDatabases });
    try {
      await projectDatabasePool.warm();
    } catch (error) {
      await projectDatabasePool.close().catch(() => undefined);
      await pool.end();
      throw error;
    }
    const app = buildApp({ store, idempotency, projectDatabasePool });
    return {
      app,
      store,
      idempotency,
      projectDatabases,
      projectDatabasePool,
      durable: true,
      close: async () => {
        await app.close();
        await projectDatabasePool.close();
        await pool.end();
      },
    };
  }
  const store = new InMemoryControlStore();
  const idempotency = new InMemoryIdempotencyStore();
  const app = buildApp({ store, idempotency });
  return {
    app,
    store,
    idempotency,
    projectDatabases: null,
    projectDatabasePool: null,
    durable: false,
    close: async () => {
      await app.close();
    },
  };
}
