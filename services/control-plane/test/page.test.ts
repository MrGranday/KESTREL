import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { buildPage, decodeCursor, encodeCursor, parsePageParams } from "../src/pagination.ts";

function assertInvalid(fn: () => unknown, hint: string): void {
  assert.throws(fn, (error: unknown) => error instanceof InputError, hint);
}

interface Row {
  readonly id: string;
}

const rows: Row[] = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
const keyOf = (row: Row): string => row.id;

await describe("page boundary helpers (ARCH §9)", async () => {
  await it("arch_09__parse_page_params_defaults", () => {
    assert.deepEqual(parsePageParams(undefined), { limit: 50, after: null });
    assert.deepEqual(parsePageParams({}), { limit: 50, after: null });
    assert.deepEqual(parsePageParams({ limit: 10 }), { limit: 10, after: null });
  });

  await it("arch_09__parse_page_params_decodes_cursor", () => {
    const cursor = encodeCursor(["2026-10-13T00:00:00Z", 42]);
    assert.deepEqual(parsePageParams({ cursor }), {
      limit: 50,
      after: ["2026-10-13T00:00:00Z", 42],
    });
  });

  await it("arch_09__parse_page_params_respects_custom_max", () => {
    assert.deepEqual(parsePageParams({ limit: 25 }, 25, 25), { limit: 25, after: null });
    assertInvalid(() => parsePageParams({ limit: 26 }, 25, 25), "over custom max");
    assertInvalid(() => parsePageParams({}, 25, 50), "default over custom max");
  });

  await it("sec_code_07__parse_page_params_fails_closed_on_bad_query", () => {
    for (const bad of ["limit=5", 42, [], null, true]) {
      assertInvalid(() => parsePageParams(bad), JSON.stringify(bad));
    }
    assertInvalid(() => parsePageParams({ limit: 0 }), "zero limit");
    assertInvalid(() => parsePageParams({ limit: "5" }), "string limit");
    assertInvalid(() => parsePageParams({ cursor: "!!!not-base64!!!" }), "bad cursor");
    assertInvalid(() => parsePageParams({ cursor: 42 }), "non-string cursor");
  });

  await it("arch_09__build_page_under_limit_has_no_cursor", () => {
    assert.deepEqual(buildPage(rows.slice(0, 3), 5, keyOf), {
      items: rows.slice(0, 3),
      nextCursor: null,
    });
    assert.deepEqual(buildPage([], 5, keyOf), { items: [], nextCursor: null });
  });

  await it("arch_09__build_page_exactly_limit_has_no_cursor", () => {
    const page = buildPage(rows.slice(0, 2), 2, keyOf);
    assert.deepEqual(page, { items: rows.slice(0, 2), nextCursor: null });
  });

  await it("arch_09__build_page_over_limit_trims_and_cursors", () => {
    const page = buildPage(rows, 2, keyOf);
    assert.deepEqual(page.items, rows.slice(0, 2));
    assert.notEqual(page.nextCursor, null);
    assert.deepEqual(decodeCursor(page.nextCursor), ["b"]);
  });

  await it("arch_09__build_page_cursor_round_trips_through_parse_page_params", () => {
    const page = buildPage(rows, 1, keyOf);
    const request = parsePageParams({ cursor: page.nextCursor });
    assert.deepEqual(request.after, ["a"]);
  });

  await it("sec_code_07__build_page_fails_closed", () => {
    assertInvalid(() => buildPage(rows, 0, keyOf), "zero limit");
    assertInvalid(() => buildPage(rows, 1.5, keyOf), "fractional limit");
    assertInvalid(() => buildPage(null as unknown as Row[], 2, keyOf), "non-array rows");
    assertInvalid(() => buildPage(rows, 2, () => undefined), "undefined key");
  });
});
