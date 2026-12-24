import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KestrelClient } from "../src/client.ts";
import { SelectBuilder } from "../src/resources.ts";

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

await describe("typed select builder (FR-DX-002)", async () => {
  await it("fr_dx_002__happy_path_descriptor_exact_shape", () => {
    const descriptor = client()
      .from<Doc>(schema())
      .select("id", "title")
      .where("owner_id", "eq", "user_1")
      .orderBy("title", "asc")
      .limit(25)
      .build();
    assert.deepEqual(descriptor, {
      table: "docs",
      columns: ["id", "title"],
      filters: [{ column: "owner_id", op: "eq", value: "user_1" }],
      order: [{ column: "title", direction: "asc" }],
      limit: 25,
    });
  });

  await it("fr_dx_002__unknown_table_and_column_rejected", () => {
    // A declared table is just a name (identifier-safe only); the server
    // owns table existence. Columns MUST be schema members — checked here.
    assert.throws(
      () => new SelectBuilder({ table: "has space", columns: ["id"] }),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id", "passwordHash" as never)
          .build(),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__bad_identifiers_rejected", () => {
    for (const bad of ["", "HasUpper", "has space", "semi;colon", "x".repeat(64)]) {
      assert.throws(
        () =>
          client()
            .from<Doc>({ table: bad, columns: ["id"] })
            .select("id")
            .build(),
        /client\.invalid_config/,
        bad,
      );
    }
  });

  await it("fr_dx_002__bad_op_and_direction_rejected_at_runtime", () => {
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id")
          .where("id", "regexp" as never, "x"),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id")
          .orderBy("id", "ASC" as never),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__like_ops_accepted_with_opaque_pattern", () => {
    const descriptor = client()
      .from<Doc>(schema())
      .select("id")
      .where("title", "like", "pre%")
      .where("title", "ilike", "%post")
      .build();
    assert.deepEqual(descriptor.filters, [
      { column: "title", op: "like", value: "pre%" },
      { column: "title", op: "ilike", value: "%post" },
    ]);
  });

  await it("fr_dx_002__in_op_needs_bounded_value_array", () => {
    const descriptor = client()
      .from<Doc>(schema())
      .select("id")
      .where("id", "in", ["a", "b", "c"])
      .build();
    assert.deepEqual(descriptor.filters, [{ column: "id", op: "in", value: ["a", "b", "c"] }]);
    const badLists: unknown[] = ["nope", 42, [], new Array<unknown>(101).fill("x")];
    badLists.forEach((bad, index) => {
      assert.throws(
        () => client().from<Doc>(schema()).select("id").where("id", "in", bad),
        /client\.invalid_config/,
        `case ${index}`,
      );
    });
  });

  await it("fr_dx_002__null_tests_bind_nothing", () => {
    const descriptor = client()
      .from<Doc>(schema())
      .select("id")
      .whereNull("title")
      .whereNotNull("id")
      .build();
    assert.deepEqual(descriptor.filters, [
      { column: "title", op: "isnull", value: null },
      { column: "id", op: "isnotnull", value: null },
    ]);
    // Nulls through the generic door are refused: no silent `= NULL`.
    assert.throws(
      () => client().from<Doc>(schema()).select("id").where("id", "isnull", null),
      /client\.invalid_config/,
    );
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id")
          .whereNull("nope" as never),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__empty_select_and_limit_bounds_rejected", () => {
    assert.throws(() => client().from<Doc>(schema()).limit(10).build(), /client\.invalid_config/);
    for (const bad of [0, -1, 1001, 1.5, Number.NaN]) {
      assert.throws(
        () => client().from<Doc>(schema()).select("id").limit(bad).build(),
        /client\.invalid_config/,
        String(bad),
      );
    }
    const ok = client().from<Doc>(schema()).select("id").limit(1000).build();
    assert.equal(ok.limit, 1000);
  });

  await it("sec_code_07__filter_and_sort_counts_bounded", () => {
    const builder = client().from<Doc>(schema()).select("id");
    for (let i = 0; i < 16; i++) {
      builder.where("id", "eq", i);
    }
    assert.throws(() => builder.where("id", "eq", "overflow"), /client\.invalid_config/);
    const ordered = client().from<Doc>(schema()).select("id");
    for (let i = 0; i < 4; i++) {
      ordered.orderBy("id", "asc");
    }
    assert.throws(() => ordered.orderBy("id", "asc"), /client\.invalid_config/);
  });

  await it("fr_dx_002__keyset_needs_matching_first_order_key", () => {
    const anchored = client()
      .from<Doc>(schema())
      .select("id")
      .orderBy("id", "asc")
      .keyset("id")
      .build();
    assert.deepEqual(anchored.keysetColumns, ["id"]);
    // No ORDER BY at all.
    assert.throws(
      () => client().from<Doc>(schema()).select("id").keyset("id"),
      /client\.invalid_config/,
    );
    // Mismatched first key.
    assert.throws(
      () => client().from<Doc>(schema()).select("id").orderBy("title", "asc").keyset("id"),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__keyset_multi_column_prefix_and_uniform_direction", () => {
    const anchored = client()
      .from<Doc>(schema())
      .select("id")
      .orderBy("owner_id", "asc")
      .orderBy("id", "asc")
      .keyset("owner_id", "id")
      .build();
    assert.deepEqual(anchored.keysetColumns, ["owner_id", "id"]);
    // Not a leading prefix (reversed).
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id")
          .orderBy("owner_id", "asc")
          .orderBy("id", "asc")
          .keyset("id", "owner_id"),
      /client\.invalid_config/,
    );
    // Mixed directions are refused (row-value needs one direction).
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id")
          .orderBy("owner_id", "asc")
          .orderBy("id", "desc")
          .keyset("owner_id", "id"),
      /client\.invalid_config/,
    );
    // At most 4 keyset columns.
    assert.throws(
      () =>
        client()
          .from<Doc>(schema())
          .select("id")
          .orderBy("owner_id", "asc")
          .keyset("owner_id", "id", "id", "id", "id"),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__non_serializable_values_rejected", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.throws(
      () => client().from<Doc>(schema()).select("id").where("id", "eq", circular).build(),
      /client\.invalid_config/,
    );
  });

  await it("sec_code_02__values_stay_opaque_never_rendered", () => {
    const hostile = 'x"; DROP TABLE docs; --';
    const descriptor = client()
      .from<Doc>(schema())
      .select("id")
      .where("title", "eq", hostile)
      .build();
    // The hostile text rides as an opaque value; the SDK builds no SQL —
    // there is no `sql` field to smuggle through, only structured fields.
    assert.ok(!("sql" in descriptor));
    assert.equal(descriptor.filters[0]?.value, hostile);
    assert.deepEqual(descriptor.filters[0]?.column, "title");
  });

  await it("fr_dx_002__unknown_columns_do_not_typecheck", () => {
    const builder = client().from<Doc>(schema()).select("id");
    // @ts-expect-error - unknown columns must not typecheck (and fail closed at runtime)
    assert.throws(() => builder.select("nope"), /client\.invalid_config/);
  });

  await it("fr_api_002__rpc_builder_validates_function_and_args", () => {
    const desc = client().rpc("get_profile", ["u_1", 42]).build();
    assert.deepEqual(desc, { function: "get_profile", args: ["u_1", 42] });
    assert.throws(() => client().rpc("BadName"), /client\.invalid_config/);
    assert.throws(() => client().rpc("ping", new Array(33).fill(1)), /client\.invalid_config/);
  });
});
