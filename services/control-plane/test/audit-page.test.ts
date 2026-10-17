import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { encodeCursor } from "../src/pagination.ts";
import { ControlStore } from "../src/store.ts";

let n = 0;
let r = 0;
function store() {
  n = 0;
  r = 0;
  return new ControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
}

/** Seed `count` audit rows by creating orgs (each writes one org.created row). */
function seed(s: ControlStore, count: number): void {
  for (let i = 0; i < count; i += 1) {
    s.createOrg({ name: `org${i}` }, 1000 + i);
  }
}

await describe("ControlStore.listAuditPage (P1-E02-T01 audit)", async () => {
  await it("p1_e02_t01__empty_log_pages_to_nothing", () => {
    const page = store().listAuditPage(10);
    assert.deepEqual(page.items, []);
    assert.equal(page.nextCursor, null);
  });

  await it("p1_e02_t01__single_page_when_under_limit", () => {
    const s = store();
    seed(s, 3);
    const page = s.listAuditPage(10);
    assert.equal(page.items.length, 3);
    assert.equal(page.nextCursor, null);
    assert.deepEqual(
      page.items.map((e) => e.action),
      ["org.created", "org.created", "org.created"],
    );
  });

  await it("p1_e02_t01__walks_the_whole_log_without_gaps_or_repeats", () => {
    const s = store();
    seed(s, 5);
    const seen: string[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const page: { items: readonly { target: string }[]; nextCursor: string | null } =
        cursor === null ? s.listAuditPage(2) : s.listAuditPage(2, cursor);
      for (const item of page.items) seen.push(item.target);
      cursor = page.nextCursor;
      guard += 1;
      assert.ok(guard < 20, "pagination must terminate");
    } while (cursor !== null);
    assert.deepEqual(seen, ["id_1", "id_2", "id_3", "id_4", "id_5"]);
  });

  await it("p1_e02_t01__exact_multiple_still_terminates", () => {
    const s = store();
    seed(s, 4);
    const first = s.listAuditPage(2);
    assert.equal(first.nextCursor !== null, true);
    const second = s.listAuditPage(2, first.nextCursor);
    assert.equal(second.items.length, 2);
    assert.equal(second.nextCursor, null);
  });

  await it("p1_e02_t01__unknown_or_malformed_cursor_fails_closed", () => {
    const s = store();
    seed(s, 3);
    assert.throws(() => s.listAuditPage(2, "not-a-cursor"), InputError);
    assert.throws(() => s.listAuditPage(2, encodeCursor([99])), InputError);
    assert.throws(() => s.listAuditPage(2, encodeCursor([-1])), InputError);
    assert.throws(() => s.listAuditPage(2, encodeCursor([1, 2])), InputError);
    assert.throws(() => s.listAuditPage(2, encodeCursor(["1"])), InputError);
  });

  await it("p1_e02_t01__cursor_remains_usable_after_appends", () => {
    const s = store();
    seed(s, 3);
    const first = s.listAuditPage(2);
    assert.equal(first.nextCursor !== null, true);
    seed(s, 2);
    const next = s.listAuditPage(2, first.nextCursor);
    assert.equal(next.items.length, 2);
    assert.equal(next.nextCursor !== null, true);
    const last = s.listAuditPage(2, next.nextCursor);
    assert.equal(last.items.length, 1);
    assert.equal(last.nextCursor, null);
  });

  await it("p1_e02_t01__bad_limit_fails_closed", () => {
    const s = store();
    seed(s, 1);
    for (const bad of [0, -1, 1001, 1.5, "2", null]) {
      assert.throws(() => s.listAuditPage(bad), InputError, String(bad));
    }
  });

  await it("p1_e02_t01__listAudit_snapshot_is_unaffected", () => {
    const s = store();
    seed(s, 3);
    assert.equal(s.listAudit().length, 3);
    s.listAuditPage(1);
    assert.equal(s.listAudit().length, 3);
  });
});
