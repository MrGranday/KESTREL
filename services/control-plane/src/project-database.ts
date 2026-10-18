/**
 * Per-project Postgres database provisioning — FR-DB-001 (each project gets a
 * managed database / documented isolation allocation) and FR-SD-001 (the
 * secure-defaults bootstrap is applied at provisioning, SRS §10.2 step 3).
 *
 * The database name is derived deterministically from the project ref
 * (`kestrel_project_<ref>`), which makes provisioning idempotent and resumable
 * (SRS §10.2: every step is retryable after a crash) and makes cross-tenant
 * isolation structural: a different ref is a different database. The ref is
 * `[a-z0-9]{20}` so the identifier is safe to quote directly.
 *
 * Everything that touches the cluster goes through the narrow
 * {@link ProjectDatabaseAdmin} and {@link ProjectDatabaseConnector} seams, so
 * the orchestration is unit-testable without a database and the DB-specific
 * code (`PgProjectDatabaseAdmin`, `pgProjectDatabaseConnector`) is proven by
 * the integration suite.
 *
 * Scope: the database and its secure defaults only. Pre-warming and the
 * project->database mapping (`desired`/`observed`) are follow-up slices.
 */

import { Client, Pool } from "pg";
import { checkRef, fail } from "./records.ts";

/** Prefix shared by every project database. */
export const PROJECT_DATABASE_PREFIX = "kestrel_project_";

const PROJECT_DATABASE_PATTERN = /^kestrel_project_[a-z0-9]{20}$/;

const PG_DUPLICATE_DATABASE = "42P04";

/** The database name a project ref maps to (`kestrel_project_<ref>`). */
export function projectDatabaseName(ref: unknown): string {
  return `${PROJECT_DATABASE_PREFIX}${checkRef(ref)}`;
}

/** True when `name` is a canonical project database name. */
export function isProjectDatabaseName(name: unknown): name is string {
  return typeof name === "string" && PROJECT_DATABASE_PATTERN.test(name);
}

/** Validate a project database name; fail closed otherwise. */
export function checkProjectDatabaseName(name: unknown): string {
  if (!isProjectDatabaseName(name)) {
    throw fail();
  }
  return name;
}

/** Cluster-level catalog operations for project databases. */
export interface ProjectDatabaseAdmin {
  /** True when a database with this canonical name already exists. */
  exists(name: string): Promise<boolean>;
  /** Create the database; a concurrent create of the same name is not an error. */
  create(name: string): Promise<void>;
  /** Drop the database if present, terminating any live sessions. */
  drop(name: string): Promise<void>;
}

/** A short-lived connection to a specific project database. */
export interface ProjectDatabaseConnection {
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
}

/** Open a fresh connection to `database` (same server/credentials as admin). */
export type ProjectDatabaseConnector = (database: string) => Promise<ProjectDatabaseConnection>;

export interface ProvisionedDatabase {
  /** The canonical database name. */
  readonly name: string;
  /** True when this call created the database; false when it already existed. */
  readonly created: boolean;
}

export interface ProjectDatabaseProvisioner {
  /**
   * Ensure the project database exists and has the secure defaults applied.
   * Idempotent and resumable: safe to call again after a crash or retry.
   */
  provision(ref: unknown): Promise<ProvisionedDatabase>;
  /** Compensation: drop the project database (used when provisioning fails). */
  destroy(ref: unknown): Promise<void>;
}

function isPgError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

/** {@link ProjectDatabaseAdmin} over an admin (`Pool`) connection. */
export class PgProjectDatabaseAdmin implements ProjectDatabaseAdmin {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async exists(name: string): Promise<boolean> {
    const db = checkProjectDatabaseName(name);
    const res = await this.pool.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
    return (res.rowCount ?? 0) > 0;
  }

  async create(name: string): Promise<void> {
    const db = checkProjectDatabaseName(name);
    try {
      await this.pool.query(`CREATE DATABASE "${db}"`);
    } catch (error) {
      // Two provisioners racing the same ref: the loser sees 42P04, not a bug.
      if (!isPgError(error, PG_DUPLICATE_DATABASE)) {
        throw error;
      }
    }
  }

  async drop(name: string): Promise<void> {
    const db = checkProjectDatabaseName(name);
    await this.pool.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
  }
}

/**
 * Default connector: a dedicated client to `database` reusing the admin pool's
 * connection options. Note that `pg` merges a `connectionString` AFTER explicit
 * fields, so an explicit `database` alongside a DSN is ignored; when the admin
 * pool was configured with a DSN we therefore rewrite the DSN's database path
 * instead.
 */
export function pgProjectDatabaseConnector(admin: Pool): ProjectDatabaseConnector {
  return async (database) => {
    const options = admin.options;
    const dsn = options.connectionString;
    const client =
      typeof dsn === "string" && dsn.length > 0
        ? new Client({ connectionString: projectDatabaseDsn(dsn, database) })
        : new Client({ ...options, database, password: options.password });
    await client.connect();
    return client;
  };
}

/**
 * Rewrite a Postgres DSN so it targets `database` (the path segment), keeping
 * host/user/password/SSL query parameters. Fails closed on a non-URL DSN,
 * which would otherwise silently connect to the wrong database.
 */
export function projectDatabaseDsn(baseDsn: string, database: string): string {
  const db = checkProjectDatabaseName(database);
  let url: URL;
  try {
    url = new URL(baseDsn);
  } catch {
    throw new Error("DATABASE_URL must be a URL to provision per-project databases.");
  }
  url.pathname = `/${db}`;
  return url.toString();
}

export interface PgProjectDatabaseProvisionerOptions {
  readonly admin: ProjectDatabaseAdmin;
  readonly connect: ProjectDatabaseConnector;
  /** The secure-defaults bootstrap SQL applied to every project database. */
  readonly template: string;
}

/** Orchestrates create-if-absent + secure defaults, over injected seams. */
export class ProjectDatabaseProvisioning implements ProjectDatabaseProvisioner {
  private readonly admin: ProjectDatabaseAdmin;
  private readonly connect: ProjectDatabaseConnector;
  private readonly template: string;

  constructor(options: PgProjectDatabaseProvisionerOptions) {
    this.admin = options.admin;
    this.connect = options.connect;
    this.template = options.template;
  }

  async provision(ref: unknown): Promise<ProvisionedDatabase> {
    const name = projectDatabaseName(ref);
    let created = false;
    if (!(await this.admin.exists(name))) {
      await this.admin.create(name);
      created = true;
    }
    const connection = await this.connect(name);
    try {
      await connection.query(this.template);
    } finally {
      await connection.end();
    }
    return { name, created };
  }

  async destroy(ref: unknown): Promise<void> {
    await this.admin.drop(projectDatabaseName(ref));
  }
}

/**
 * Convenience factory: the Postgres-backed provisioner over `admin` (one pool
 * for the cluster catalog and one connection per provisioned database).
 */
export function pgProjectDatabaseProvisioner(
  admin: Pool,
  template: string,
): ProjectDatabaseProvisioner {
  return new ProjectDatabaseProvisioning({
    admin: new PgProjectDatabaseAdmin(admin),
    connect: pgProjectDatabaseConnector(admin),
    template,
  });
}
