/**
 * SQL Editor safety guard and query history (DESIGN_SYSTEM.md §4, §6).
 *
 * Pure, framework-free classification:
 * - Read-only default on production blocks mutating/DDL statements unless
 *   explicitly unlocked.
 * - UPDATE / DELETE without a WHERE clause (or affecting > ROW_GUARD_LIMIT)
 *   requires explicit confirmation typing the target table name.
 * - History is bounded (MAX_HISTORY) and never stores secrets.
 */

export type SqlKind = "empty" | "read" | "write" | "destructive" | "ddl";

export interface SqlClassification {
  readonly kind: SqlKind;
  readonly targetTable: string | null;
  readonly hasWhereClause: boolean;
  readonly requiresConfirmation: boolean;
  readonly reason: string | null;
}

export type SqlGateDecision =
  | { readonly decision: "allow"; readonly classification: SqlClassification }
  | { readonly decision: "confirm"; readonly classification: SqlClassification }
  | {
      readonly decision: "block";
      readonly message: string;
      readonly classification: SqlClassification;
    };

export const MAX_SQL_INPUT_LENGTH = 65_536;
export const MAX_QUERY_HISTORY = 50;
export const ROW_GUARD_THRESHOLD = 100;

/**
 * Strip `--` line comments, `/* ... * /` block comments, and single-quoted
 * string literals so keyword detection cannot be fooled by comments or text.
 */
function stripCommentsAndStrings(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql.charAt(i);
    const next = sql.charAt(i + 1);
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < sql.length && sql.charAt(i) !== "\n") {
        i++;
      }
      out += " ";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql.charAt(i) === "*" && sql.charAt(i + 1) === "/")) {
        i++;
      }
      i += 2;
      out += " ";
      continue;
    }
    if (ch === "'") {
      i++;
      while (i < sql.length) {
        if (sql.charAt(i) === "'" && sql.charAt(i + 1) === "'") {
          i += 2;
          continue;
        }
        if (sql.charAt(i) === "'") {
          i++;
          break;
        }
        i++;
      }
      out += " '' ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function wordsOf(cleaned: string): string[] {
  return cleaned
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => w.replace(/[;(),]/g, "").toLowerCase());
}

/** Classify a SQL statement for read-only and destructive-action guards. */
export function classifySql(rawSql: string): SqlClassification {
  if (typeof rawSql !== "string" || rawSql.length > MAX_SQL_INPUT_LENGTH) {
    return {
      kind: "empty",
      targetTable: null,
      hasWhereClause: false,
      requiresConfirmation: false,
      reason: "SQL input is missing or exceeds the 64 KiB editor limit.",
    };
  }
  const cleaned = stripCommentsAndStrings(rawSql);
  const words = wordsOf(cleaned);
  const head = words.at(0);
  if (head === undefined) {
    return {
      kind: "empty",
      targetTable: null,
      hasWhereClause: false,
      requiresConfirmation: false,
      reason: null,
    };
  }
  if (head === "select" || head === "with" || head === "explain" || head === "show") {
    return {
      kind: "read",
      targetTable: null,
      hasWhereClause: false,
      requiresConfirmation: false,
      reason: null,
    };
  }
  if (head === "insert") {
    const intoIdx = words.indexOf("into");
    const target = intoIdx !== -1 ? (words.at(intoIdx + 1) ?? null) : null;
    return {
      kind: "write",
      targetTable: target,
      hasWhereClause: false,
      requiresConfirmation: false,
      reason: null,
    };
  }
  if (head === "update") {
    const target = words.at(1) ?? null;
    const hasWhere = words.includes("where");
    return {
      kind: hasWhere ? "write" : "destructive",
      targetTable: target,
      hasWhereClause: hasWhere,
      requiresConfirmation: !hasWhere,
      reason: hasWhere ? null : "UPDATE without a WHERE clause affects all rows.",
    };
  }
  if (head === "delete") {
    const fromIdx = words.indexOf("from");
    const target =
      fromIdx !== -1 ? (words.at(fromIdx + 1) ?? words.at(1) ?? null) : (words.at(1) ?? null);
    const hasWhere = words.includes("where");
    return {
      kind: "destructive",
      targetTable: target,
      hasWhereClause: hasWhere,
      requiresConfirmation: true,
      reason: hasWhere
        ? "DELETE removes data; verify the WHERE filter and restore point."
        : "DELETE without a WHERE clause deletes every row in the table.",
    };
  }
  if (head === "drop" || head === "truncate") {
    const target = words.at(2) ?? words.at(1) ?? null;
    return {
      kind: "destructive",
      targetTable: target,
      hasWhereClause: false,
      requiresConfirmation: true,
      reason: `${head.toUpperCase()} permanently removes schema or table data.`,
    };
  }
  if (head === "alter" || head === "create" || head === "grant" || head === "revoke") {
    return {
      kind: "ddl",
      targetTable: words.at(2) ?? null,
      hasWhereClause: false,
      requiresConfirmation: true,
      reason: `DDL/permission statement (${head.toUpperCase()}) modifies database structure or access.`,
    };
  }
  return {
    kind: "write",
    targetTable: null,
    hasWhereClause: false,
    requiresConfirmation: true,
    reason: "Unrecognized statement requires explicit confirmation.",
  };
}

/**
 * Evaluate whether a statement may run given environment & row-count guard.
 * Production defaults to read-only (`readOnlyProd = true`).
 */
export function evaluateSqlGate(
  rawSql: string,
  options: {
    readonly isProduction: boolean;
    readonly readOnlyProd: boolean;
    readonly estimatedRows?: number;
  },
): SqlGateDecision {
  const classification = classifySql(rawSql);
  if (classification.kind === "empty") {
    return {
      decision: "block",
      message: classification.reason ?? "Enter a SQL statement before running.",
      classification,
    };
  }
  if (options.isProduction && options.readOnlyProd && classification.kind !== "read") {
    return {
      decision: "block",
      message: "Read-only mode is active on production; unlock writes to execute mutations or DDL.",
      classification,
    };
  }
  if (
    classification.requiresConfirmation ||
    (options.estimatedRows !== undefined &&
      options.estimatedRows > ROW_GUARD_THRESHOLD &&
      classification.kind !== "read")
  ) {
    return { decision: "confirm", classification };
  }
  return { decision: "allow", classification };
}

export interface QueryHistoryEntry {
  readonly id: string;
  readonly sql: string;
  readonly kind: SqlKind;
  readonly ranAtIso: string;
}

/** Append a query to a bounded, immutable history list (newest first). */
export function pushQueryHistory(
  history: readonly QueryHistoryEntry[],
  entry: QueryHistoryEntry,
): QueryHistoryEntry[] {
  const filtered = history.filter((item) => item.sql !== entry.sql);
  return [entry, ...filtered].slice(0, MAX_QUERY_HISTORY);
}
