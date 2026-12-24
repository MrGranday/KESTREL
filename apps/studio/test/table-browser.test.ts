import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FILTERS,
  addTableFilter,
  isSafeTableIdentifier,
  resolveTableState,
} from "../src/lib/table-browser.ts";
import type { TableMeta } from "../src/lib/table-browser.ts";

const META: TableMeta = {
  schema: "public",
  name: "items",
  rlsEnabled: true,
  columns: [
    { name: "id", type: "uuid", nullable: false, isPrimaryKey: true },
    { name: "title", type: "text", nullable: false, isPrimaryKey: false },
  ],
};

await describe("studio table-browser (DESIGN_SYSTEM §4)", async () => {
  await it("resolves_ready_empty_denied_and_error_states", () => {
    assert.equal(resolveTableState({ status: 403 }).kind, "denied");
    assert.equal(resolveTableState({ status: 401 }).kind, "denied");
    assert.equal(resolveTableState({ status: 500 }).kind, "error");
    assert.equal(resolveTableState({ status: 200, rows: [] }).kind, "empty");
    const ready = resolveTableState({ status: 200, rows: [{ id: "1" }], nextCursor: "abc" });
    assert.equal(ready.kind, "ready");
    if (ready.kind === "ready") {
      assert.equal(ready.nextCursor, "abc");
    }
  });

  await it("validates_filter_columns_and_bounds", () => {
    assert.ok(isSafeTableIdentifier("items_2"));
    assert.ok(!isSafeTableIdentifier("Items;DROP"));

    assert.throws(
      () => addTableFilter([], { column: "unknown_col", op: "eq", value: "1" }, META),
      /Unknown/,
    );
    let filters = addTableFilter([], { column: "title", op: "like", value: "a" }, META);
    for (let i = 1; i < MAX_FILTERS; i++) {
      filters = addTableFilter(filters, { column: "title", op: "eq", value: String(i) }, META);
    }
    assert.throws(
      () => addTableFilter(filters, { column: "title", op: "eq", value: "overflow" }, META),
      /At most/,
    );
  });
});
