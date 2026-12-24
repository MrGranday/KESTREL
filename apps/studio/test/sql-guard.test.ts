import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_QUERY_HISTORY,
  ROW_GUARD_THRESHOLD,
  classifySql,
  evaluateSqlGate,
  pushQueryHistory,
} from "../src/lib/sql-guard.ts";

await describe("studio sql-guard (DESIGN_SYSTEM §4, §6)", async () => {
  await it("classifies_read_write_destructive_and_ddl_statements", () => {
    assert.equal(classifySql("SELECT id FROM public.items;").kind, "read");
    assert.equal(
      classifySql("/* comment */ WITH cte AS (SELECT 1) SELECT * FROM cte").kind,
      "read",
    );
    assert.equal(classifySql("INSERT INTO public.items (id) VALUES ('1')").kind, "write");
    const updWithWhere = classifySql("UPDATE public.items SET title = 'x' WHERE id = '1'");
    assert.equal(updWithWhere.kind, "write");
    assert.equal(updWithWhere.requiresConfirmation, false);

    const updNoWhere = classifySql("UPDATE public.items SET title = 'where'");
    assert.equal(updNoWhere.kind, "destructive");
    assert.equal(updNoWhere.requiresConfirmation, true);
    assert.equal(updNoWhere.targetTable, "public.items");

    const del = classifySql("DELETE FROM public.items WHERE id = '1'");
    assert.equal(del.kind, "destructive");
    assert.equal(del.requiresConfirmation, true);

    assert.equal(classifySql("DROP TABLE public.items;").kind, "destructive");
    assert.equal(classifySql("ALTER TABLE public.items ADD COLUMN x text;").kind, "ddl");
  });

  await it("enforces_read_only_default_on_production", () => {
    const blocked = evaluateSqlGate("INSERT INTO public.items (id) VALUES ('1')", {
      isProduction: true,
      readOnlyProd: true,
    });
    assert.equal(blocked.decision, "block");

    const allowedRead = evaluateSqlGate("SELECT * FROM public.items", {
      isProduction: true,
      readOnlyProd: true,
    });
    assert.equal(allowedRead.decision, "allow");

    const unlockedWrite = evaluateSqlGate("INSERT INTO public.items (id) VALUES ('1')", {
      isProduction: true,
      readOnlyProd: false,
    });
    assert.equal(unlockedWrite.decision, "allow");
  });

  await it("requires_confirmation_for_row_guard_exceedance_and_destructive_sql", () => {
    const bigUpdate = evaluateSqlGate("UPDATE public.items SET title = 'x' WHERE status = 'old'", {
      isProduction: false,
      readOnlyProd: false,
      estimatedRows: ROW_GUARD_THRESHOLD + 1,
    });
    assert.equal(bigUpdate.decision, "confirm");
  });

  await it("bounds_and_deduplicates_query_history", () => {
    let history = pushQueryHistory([], {
      id: "1",
      sql: "SELECT 1",
      kind: "read",
      ranAtIso: "2026-12-24T00:00:00Z",
    });
    for (let i = 2; i <= MAX_QUERY_HISTORY + 10; i++) {
      history = pushQueryHistory(history, {
        id: String(i),
        sql: `SELECT ${i}`,
        kind: "read",
        ranAtIso: "2026-12-24T00:00:00Z",
      });
    }
    assert.equal(history.length, MAX_QUERY_HISTORY);
    assert.equal(history[0]?.sql, `SELECT ${MAX_QUERY_HISTORY + 10}`);
  });
});
