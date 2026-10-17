import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KestrelClient } from "../src/client.ts";
import { MutationBuilder } from "../src/resources.ts";
import type { TableSchema } from "../src/resources.ts";

const PUBLISHABLE = "sb_publishable_testkey1234567890";

interface Doc {
  readonly id: string;
  readonly owner_id: string;
  readonly title: string;
}

const DOCS = {
  table: "docs",
  columns: ["id", "owner_id", "title"],
} as const;

function client(): KestrelClient {
  return KestrelClient.create({ baseUrl: "https://example.com", apiKey: PUBLISHABLE });
}

function schema(): { table: string; columns: readonly ("id" | "owner_id" | "title")[] } {
  return { table: DOCS.table, columns: [...DOCS.columns] };
}

await describe("typed mutation builder (FR-DX-002 / FR-API-002/003)", async () => {
  await it("fr_api_002__insert_happy_path_descriptor_exact_shape", () => {
    const descriptor = client()
      .insert<Doc>(schema(), { id: "d1", title: "hello" })
      .returning("id")
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "insert",
      columns: ["id", "title"],
      values: ["d1", "hello"],
      returning: ["id"],
    });
  });

  await it("fr_api_002__insert_without_returning_omits_rows", () => {
    const descriptor = client().insert<Doc>(schema(), { title: "t" }).build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "insert",
      columns: ["title"],
      values: ["t"],
      returning: [],
    });
  });

  await it("fr_api_002__update_happy_path_descriptor_exact_shape", () => {
    const descriptor = client()
      .update<Doc>(schema(), { title: "new" })
      .where("id", "eq", "d1")
      .returning("id", "title")
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "update",
      columns: ["title"],
      values: ["new"],
      filters: [{ column: "id", op: "eq", value: "d1" }],
      returning: ["id", "title"],
    });
  });

  await it("fr_api_002__delete_happy_path_descriptor_exact_shape", () => {
    const descriptor = client()
      .delete<Doc>(schema())
      .where("id", "eq", "d1")
      .returning("id")
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "delete",
      filters: [{ column: "id", op: "eq", value: "d1" }],
      returning: ["id"],
    });
  });

  await it("sec_code_07__update_and_delete_without_filter_refused", () => {
    // Full-table mutation is refused client-side too: mirror the server's
    // `MissingFilter` fail-closed (ER-SF-008).
    assert.throws(
      () => client().update<Doc>(schema(), { title: "x" }).build(),
      /client\.invalid_config/,
    );
    assert.throws(() => client().delete<Doc>(schema()).build(), /client\.invalid_config/);
    // A null test is a real conjunct and satisfies the requirement.
    const withNull = client().update<Doc>(schema(), { title: "x" }).whereNull("owner_id").build();
    assert.deepEqual(withNull, {
      table: "docs",
      operation: "update",
      columns: ["title"],
      values: ["x"],
      filters: [{ column: "owner_id", op: "isnull", value: null }],
      returning: [],
    });
  });

  await it("fr_api_002__target_columns_must_be_schema_members", () => {
    assert.throws(() => client().insert<Doc>(schema(), {}), /client\.invalid_config/);
    assert.throws(
      () => client().insert<Doc>(schema(), { passwordHash: "x" } as never),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client()
          .update<Doc>(schema(), { nope: "x" } as never)
          .where("id", "eq", "d1"),
      /client\.invalid_config/,
    );
    // A non-object record is refused.
    assert.throws(() => client().update<Doc>(schema(), "nope" as never), /client\.invalid_config/);
  });

  await it("fr_api_002__target_columns_bounded_fail_closed", () => {
    const columns = Array.from({ length: 65 }, (_, index) => `c${index}`);
    const wide: TableSchema<Record<string, unknown>> = { table: "wide", columns };
    const record = Object.fromEntries(columns.map((column) => [column, "x"]));
    assert.throws(
      () => client().insert<Record<string, unknown>>(wide, record),
      /client\.invalid_config/,
    );
  });

  await it("fr_api_003__mutation_identifiers_charset_gated", () => {
    for (const bad of ["", "HasUpper", "has space", "semi;colon", "x".repeat(64)]) {
      assert.throws(
        () => client().insert<Doc>(schema(), { [bad]: "v" }),
        /client\.invalid_config/,
        bad,
      );
    }
  });

  await it("fr_dx_002__returning_bounds_and_membership", () => {
    assert.throws(
      () =>
        client()
          .insert<Doc>(schema(), { id: "x" })
          .returning("nope" as never),
      /client\.invalid_config/,
    );
    const builder = client().insert<Doc>(schema(), { id: "x" });
    for (let i = 0; i < 64; i++) {
      builder.returning("id");
    }
    assert.throws(() => builder.returning("id"), /client\.invalid_config/);
  });

  await it("sec_code_07__mutation_filter_counts_bounded", () => {
    const builder = client().update<Doc>(schema(), { title: "x" });
    for (let i = 0; i < 16; i++) {
      builder.where("id", "eq", i);
    }
    assert.throws(() => builder.where("id", "eq", "overflow"), /client\.invalid_config/);
  });

  await it("fr_api_002__insert_rejects_where_conjuncts", () => {
    assert.throws(
      () => client().insert<Doc>(schema(), { id: "x" }).where("id", "eq", "x"),
      /client\.invalid_config/,
    );
    assert.throws(
      () => client().insert<Doc>(schema(), { id: "x" }).whereNull("id"),
      /client\.invalid_config/,
    );
  });

  await it("sec_code_08__mutation_values_stay_opaque_never_rendered", () => {
    const hostile = 'x"; DROP TABLE docs; --';
    const descriptor = client().insert<Doc>(schema(), { title: hostile }).build();
    // No SQL is built client-side: the hostile text rides as an opaque value.
    assert.ok(!("sql" in descriptor));
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "insert",
      columns: ["title"],
      values: [hostile],
      returning: [],
    });
  });

  await it("fr_dx_002__non_serializable_mutation_values_rejected", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.throws(
      () =>
        client()
          .insert<Doc>(schema(), { title: circular } as never)
          .build(),
      /client\.invalid_config/,
    );
    assert.throws(
      () => client().update<Doc>(schema(), { title: "ok" }).where("id", "eq", circular).build(),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__mutation_unknown_columns_do_not_typecheck", () => {
    // @ts-expect-error - unknown target columns must not typecheck
    assert.throws(() => client().insert<Doc>(schema(), { nope: "x" }), /client\.invalid_config/);
    assert.throws(
      // @ts-expect-error - unknown filter columns must not typecheck
      () => client().delete<Doc>(schema()).where("nope", "eq", "x"),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__builder_constructed_directly_validates", () => {
    const builder = new MutationBuilder<Doc>("update", schema(), { title: "x" });
    assert.throws(() => builder.build(), /client\.invalid_config/);
    assert.throws(
      () => new MutationBuilder("truncate" as never, schema()),
      /client\.invalid_config/,
    );
  });
});
