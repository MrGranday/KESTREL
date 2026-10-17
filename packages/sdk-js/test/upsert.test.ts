import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KestrelClient } from "../src/client.ts";
import { UpsertBuilder } from "../src/resources.ts";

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

await describe("typed upsert builder (FR-DX-002 / FR-API-012)", async () => {
  await it("fr_api_012__upsert_do_nothing_descriptor_exact_shape", () => {
    const descriptor = client()
      .upsert<Doc>(schema(), { id: "d1", title: "t" }, { on: ["id"], action: "nothing" })
      .returning("id")
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "upsert",
      columns: ["id", "title"],
      values: ["d1", "t"],
      conflictColumns: ["id"],
      conflictAction: "nothing",
      returning: ["id"],
    });
  });

  await it("fr_api_012__upsert_do_update_descriptor_exact_shape", () => {
    const descriptor = client()
      .upsert<Doc>(
        schema(),
        { id: "d1", title: "t" },
        { on: ["id"], action: "update", set: ["title"] },
      )
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "upsert",
      columns: ["id", "title"],
      values: ["d1", "t"],
      conflictColumns: ["id"],
      conflictAction: "update",
      updateColumns: ["title"],
      returning: [],
    });
  });

  await it("fr_api_012__upsert_conflict_target_required", () => {
    // A bare ON CONFLICT would swallow every unique violation: refused.
    assert.throws(
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: [], action: "nothing" }),
      /client\.invalid_config/,
    );
  });

  await it("fr_api_012__upsert_update_action_requires_set", () => {
    assert.throws(
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: ["id"], action: "update" }),
      /client\.invalid_config/,
    );
    assert.throws(
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: ["id"], action: "update", set: [] }),
      /client\.invalid_config/,
    );
  });

  await it("fr_api_012__upsert_invalid_action_rejected", () => {
    assert.throws(
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: ["id"], action: "merge" as never }),
      /client\.invalid_config/,
    );
  });

  await it("fr_api_012__upsert_duplicate_columns_rejected", () => {
    assert.throws(
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: ["id", "id"], action: "nothing" }),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client().upsert<Doc>(
          schema(),
          { id: "d1" },
          { on: ["id"], action: "update", set: ["title", "title"] },
        ),
      /client\.invalid_config/,
    );
  });

  await it("sec_code_07__upsert_lists_bounded_fail_closed", () => {
    const many = Array.from({ length: 65 }, (_, index) => `c${index}`);
    assert.throws(
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: many as never, action: "nothing" }),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client().upsert<Doc>(
          schema(),
          { id: "d1" },
          { on: ["id"], action: "update", set: many as never },
        ),
      /client\.invalid_config/,
    );
  });

  await it("fr_api_002__upsert_unknown_columns_rejected", () => {
    assert.throws(
      () =>
        client().upsert<Doc>(schema(), { password_hash: "x" } as never, {
          on: ["id"],
          action: "nothing",
        }),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client().upsert<Doc>(schema(), { id: "d1" }, { on: ["nope"] as never, action: "nothing" }),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client().upsert<Doc>(
          schema(),
          { id: "d1" },
          { on: ["id"], action: "update", set: ["nope"] as never },
        ),
      /client\.invalid_config/,
    );
  });

  await it("sec_code_08__upsert_values_stay_opaque_never_rendered", () => {
    const hostile = 'x"; DROP TABLE docs; --';
    const descriptor = client()
      .upsert<Doc>(
        schema(),
        { id: "d1", title: hostile },
        { on: ["id"], action: "update", set: ["title"] },
      )
      .build();
    assert.ok(!("sql" in descriptor));
    assert.deepEqual(descriptor, {
      table: "docs",
      operation: "upsert",
      columns: ["id", "title"],
      values: ["d1", hostile],
      conflictColumns: ["id"],
      conflictAction: "update",
      updateColumns: ["title"],
      returning: [],
    });
  });

  await it("fr_dx_002__upsert_returning_bounds_and_membership", () => {
    assert.throws(
      () =>
        client()
          .upsert<Doc>(schema(), { id: "d1" }, { on: ["id"], action: "nothing" })
          .returning("nope" as never),
      /client\.invalid_config/,
    );
    const builder = client().upsert<Doc>(schema(), { id: "d1" }, { on: ["id"], action: "nothing" });
    for (let i = 0; i < 64; i++) {
      builder.returning("id");
    }
    assert.throws(() => builder.returning("id"), /client\.invalid_config/);
  });

  await it("fr_dx_002__non_serializable_upsert_values_rejected", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.throws(
      () =>
        client()
          .upsert<Doc>(schema(), { title: circular } as never, { on: ["id"], action: "nothing" })
          .build(),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__upsert_unknown_columns_do_not_typecheck", () => {
    assert.throws(
      // @ts-expect-error - unknown insert columns must not typecheck
      () => client().upsert<Doc>(schema(), { nope: "x" }, { on: ["id"], action: "nothing" }),
      /client\.invalid_config/,
    );
    assert.throws(
      // @ts-expect-error - unknown conflict columns must not typecheck
      () => client().upsert<Doc>(schema(), { id: "d1" }, { on: ["nope"], action: "nothing" }),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__upsert_builder_constructed_directly_validates", () => {
    const builder = new UpsertBuilder<Doc>(
      schema(),
      { id: "d1" },
      { on: ["id"], action: "nothing" },
    );
    assert.deepEqual(builder.build().conflictColumns, ["id"]);
    assert.throws(
      () =>
        new UpsertBuilder<Doc>(schema(), { id: "d1" }, { on: ["id"], action: "merge" as never }),
      /client\.invalid_config/,
    );
  });
});
