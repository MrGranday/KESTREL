/**
 * Project database provisioning unit tests (P1-E02-T02) - no database.
 *
 * Proves the deterministic ref->name mapping, the fail-closed guards on the
 * cluster-catalog seam (`PgProjectDatabaseAdmin`), and the create-if-absent +
 * apply-template orchestration over injected fakes.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { InputError } from "../src/errors.ts";
import {
  ProjectDatabaseProvisioning,
  PgProjectDatabaseAdmin,
  checkProjectDatabaseName,
  isProjectDatabaseName,
  projectDatabaseDsn,
  projectDatabaseName,
  type ProjectDatabaseAdmin,
  type ProjectDatabaseConnection,
  type ProjectDatabaseConnector,
} from "../src/project-database.ts";

const REF_A = "abcdefghijklmnopqrst";
const REF_B = "0123456789abcdefghij";

function assertInputError(fn: () => unknown, hint: string): void {
  assert.throws(
    fn,
    (error: unknown) => error instanceof InputError && error.code === "control.bad_request",
    hint,
  );
}

interface AdminCalls {
  exists: string[];
  create: string[];
  drop: string[];
}

function fakeAdmin(exists: boolean, calls: AdminCalls): ProjectDatabaseAdmin {
  return {
    exists: (name) => {
      calls.exists.push(name);
      return Promise.resolve(exists);
    },
    create: (name) => {
      calls.create.push(name);
      return Promise.resolve();
    },
    drop: (name) => {
      calls.drop.push(name);
      return Promise.resolve();
    },
  };
}

interface ConnectorCalls {
  databases: string[];
  queries: string[];
  closed: number;
}

function fakeConnector(calls: ConnectorCalls, fail?: Error): ProjectDatabaseConnector {
  return (database) => {
    calls.databases.push(database);
    const connection: ProjectDatabaseConnection = {
      query: (sql) => {
        calls.queries.push(sql);
        return fail !== undefined ? Promise.reject(fail) : Promise.resolve();
      },
      end: () => {
        calls.closed += 1;
        return Promise.resolve();
      },
    };
    return Promise.resolve(connection);
  };
}

await describe("project database provisioning (P1-E02-T02)", async () => {
  await it("p1_e02_t02__ref_maps_to_a_canonical_database_name", () => {
    assert.equal(projectDatabaseName(REF_A), `kestrel_project_${REF_A}`);
    assert.equal(projectDatabaseName(REF_B), `kestrel_project_${REF_B}`);
    assert.notEqual(projectDatabaseName(REF_A), projectDatabaseName(REF_B));
  });

  await it("p1_e02_t02__name_derivation_fails_closed_on_bad_refs", () => {
    for (const bad of ["", "short", "has-hyphen-and-lower-123", "UPPERCASE0123456789ab", 42]) {
      assertInputError(() => projectDatabaseName(bad), `ref ${String(bad)}`);
    }
  });

  await it("p1_e02_t02__name_shape_is_guarded", () => {
    assert.equal(isProjectDatabaseName(`kestrel_project_${REF_A}`), true);
    for (const bad of ["kestrel_project_short", "other_project_abcdefghijklmnopqrst", "", 7]) {
      assert.equal(isProjectDatabaseName(bad), false);
      assertInputError(() => checkProjectDatabaseName(bad), `name ${String(bad)}`);
    }
  });

  await it("p1_e02_t02__provision_creates_when_absent_and_applies_template", async () => {
    const calls: AdminCalls = { exists: [], create: [], drop: [] };
    const conn: ConnectorCalls = { databases: [], queries: [], closed: 0 };
    const provisioner = new ProjectDatabaseProvisioning({
      admin: fakeAdmin(false, calls),
      connect: fakeConnector(conn),
      template: "SELECT 1;",
    });

    const result = await provisioner.provision(REF_A);
    assert.deepEqual(result, { name: `kestrel_project_${REF_A}`, created: true });
    assert.deepEqual(calls.create, [`kestrel_project_${REF_A}`]);
    assert.deepEqual(conn.databases, [`kestrel_project_${REF_A}`]);
    assert.deepEqual(conn.queries, ["SELECT 1;"]);
    assert.equal(conn.closed, 1);
  });

  await it("p1_e02_t02__provision_is_resumable_when_database_exists", async () => {
    const calls: AdminCalls = { exists: [], create: [], drop: [] };
    const conn: ConnectorCalls = { databases: [], queries: [], closed: 0 };
    const provisioner = new ProjectDatabaseProvisioning({
      admin: fakeAdmin(true, calls),
      connect: fakeConnector(conn),
      template: "SELECT 1;",
    });

    const result = await provisioner.provision(REF_A);
    assert.equal(result.created, false);
    assert.deepEqual(calls.create, []);
    assert.deepEqual(conn.queries, ["SELECT 1;"]);
    assert.equal(conn.closed, 1);
  });

  await it("p1_e02_t02__provision_rejects_bad_ref_before_touching_the_cluster", async () => {
    const calls: AdminCalls = { exists: [], create: [], drop: [] };
    const conn: ConnectorCalls = { databases: [], queries: [], closed: 0 };
    const provisioner = new ProjectDatabaseProvisioning({
      admin: fakeAdmin(false, calls),
      connect: fakeConnector(conn),
      template: "SELECT 1;",
    });
    await assert.rejects(
      provisioner.provision("bad ref"),
      (error: unknown) => error instanceof InputError,
    );
    assert.deepEqual(calls.exists, []);
    assert.deepEqual(conn.databases, []);
  });

  await it("p1_e02_t02__provision_closes_the_connection_when_the_template_fails", async () => {
    const calls: AdminCalls = { exists: [], create: [], drop: [] };
    const conn: ConnectorCalls = { databases: [], queries: [], closed: 0 };
    const provisioner = new ProjectDatabaseProvisioning({
      admin: fakeAdmin(false, calls),
      connect: fakeConnector(conn, new Error("template boom")),
      template: "SELECT 1;",
    });
    await assert.rejects(provisioner.provision(REF_A), /template boom/);
    assert.equal(conn.closed, 1);
  });

  await it("p1_e02_t02__destroy_drops_the_canonical_database", async () => {
    const calls: AdminCalls = { exists: [], create: [], drop: [] };
    const conn: ConnectorCalls = { databases: [], queries: [], closed: 0 };
    const provisioner = new ProjectDatabaseProvisioning({
      admin: fakeAdmin(true, calls),
      connect: fakeConnector(conn),
      template: "SELECT 1;",
    });
    await provisioner.destroy(REF_B);
    assert.deepEqual(calls.drop, [`kestrel_project_${REF_B}`]);
  });

  await it("p1_e02_t02__connector_dsn_targets_the_project_database", () => {
    const base = "postgres://user:secret@db.internal:5432/kestrel_control?sslmode=require";
    const rewritten = new URL(projectDatabaseDsn(base, `kestrel_project_${REF_A}`));
    assert.equal(rewritten.pathname, `/kestrel_project_${REF_A}`);
    assert.equal(rewritten.host, "db.internal:5432");
    assert.equal(rewritten.username, "user");
    assert.equal(rewritten.searchParams.get("sslmode"), "require");

    assertInputError(() => projectDatabaseDsn(base, "not_a_project_db"), "bad database");
    assert.throws(
      () => projectDatabaseDsn("host=localhost dbname=control", `kestrel_project_${REF_A}`),
      /must be a URL/,
    );
  });

  await it("p1_e02_t02__admin_guards_the_identifier_before_interpolation", async () => {
    let queried = 0;
    const pool = {
      query: () => {
        queried += 1;
        return Promise.resolve({ rowCount: 0, rows: [] });
      },
    } as unknown as Pool;
    const admin = new PgProjectDatabaseAdmin(pool);

    for (const evil of ['x"; DROP DATABASE postgres; --', "kestrel_project_short", ""]) {
      await assert.rejects(admin.exists(evil), (error: unknown) => error instanceof InputError);
      await assert.rejects(admin.create(evil), (error: unknown) => error instanceof InputError);
      await assert.rejects(admin.drop(evil), (error: unknown) => error instanceof InputError);
    }
    assert.equal(queried, 0);
  });

  await it("p1_e02_t02__admin_treats_duplicate_database_as_success", async () => {
    const duplicate = Object.assign(new Error("already exists"), { code: "42P04" });
    const pool = {
      query: (sql: string) => {
        if (sql.startsWith("CREATE DATABASE")) {
          return Promise.reject(duplicate);
        }
        if (sql.startsWith("SELECT 1")) {
          return Promise.resolve({ rowCount: 1, rows: [{}] });
        }
        return Promise.reject(new Error(`unexpected: ${sql}`));
      },
    } as unknown as Pool;
    const admin = new PgProjectDatabaseAdmin(pool);
    await admin.create(`kestrel_project_${REF_A}`);
    assert.equal(await admin.exists(`kestrel_project_${REF_A}`), true);
  });

  await it("p1_e02_t02__admin_propagates_unexpected_errors", async () => {
    const boom = Object.assign(new Error("nope"), { code: "08006" });
    const pool = {
      query: () => Promise.reject(boom),
    } as unknown as Pool;
    const admin = new PgProjectDatabaseAdmin(pool);
    await assert.rejects(admin.create(`kestrel_project_${REF_A}`), /nope/);
  });
});
