import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KestrelClient } from "../src/client.ts";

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

await describe("typed bulk insert builder (FR-DX-002 / FR-API-012)", async () => {
  await it("fr_api_012__bulk_insert_descriptor_exact_shape", () => {
    const descriptor = client()
      .bulkInsert<Doc>(schema(), [
        { id: "d1", title: "a" },
        { id: "d2", title: "b" },
      ])
      .returning("id")
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "bulk_insert",
      columns: ["id", "title"],
      values: ["d1", "a", "d2", "b"],
      rowCount: 2,
      returning: ["id"],
    });
  });

  await it("fr_api_012__bulk_insert_values_are_row_major", () => {
    const descriptor = client()
      .bulkInsert<Doc>(schema(), [
        { owner_id: "u1", title: "t1" },
        { owner_id: "u2", title: "t2" },
        { owner_id: "u3", title: "t3" },
      ])
      .build();
    assert.deepEqual(descriptor.columns, ["owner_id", "title"]);
    assert.deepEqual(descriptor.values, ["u1", "t1", "u2", "t2", "u3", "t3"]);
    assert.equal(descriptor.rowCount, 3);
  });

  await it("fr_api_012__bulk_insert_single_row_allowed", () => {
    const descriptor = client()
      .bulkInsert<Doc>(schema(), [{ id: "d1" }])
      .build();
    assert.equal(descriptor.rowCount, 1);
    assert.deepEqual(descriptor.values, ["d1"]);
  });

  await it("sec_code_01__bulk_insert_rows_must_share_columns", () => {
    assert.throws(
      () => client().bulkInsert<Doc>(schema(), [{ id: "d1" }, { title: "x" }]),
      /client\.invalid_config/,
    );
    assert.throws(
      () => client().bulkInsert<Doc>(schema(), [{ id: "d1" }, { id: "d2", title: "x" }]),
      /client\.invalid_config/,
    );
  });

  await it("sec_code_07__bulk_insert_row_count_bounded", () => {
    assert.throws(() => client().bulkInsert<Doc>(schema(), []), /client\.invalid_config/);
    const tooMany = Array.from({ length: 1001 }, (_, index) => ({ id: `d${index}` }));
    assert.throws(() => client().bulkInsert<Doc>(schema(), tooMany), /client\.invalid_config/);
    const atLimit = Array.from({ length: 1000 }, (_, index) => ({ id: `d${index}` }));
    assert.equal(client().bulkInsert<Doc>(schema(), atLimit).build().rowCount, 1000);
  });

  await it("fr_api_003__bulk_insert_unknown_column_rejected", () => {
    assert.throws(
      () => client().bulkInsert<Doc>(schema(), [{ passwordHash: "x" } as never]),
      /client\.invalid_config/,
    );
    assert.throws(
      () => client().bulkInsert<Doc>(schema(), ["nope" as never]),
      /client\.invalid_config/,
    );
  });

  await it("sec_code_02__bulk_insert_values_stay_opaque", () => {
    const hostile = 'x"; DROP TABLE docs; --';
    const descriptor = client()
      .bulkInsert<Doc>(schema(), [{ title: hostile }])
      .build();
    assert.ok(!("sql" in descriptor));
    assert.deepEqual(descriptor.values, [hostile]);
  });
});
