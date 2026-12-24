/**
 * Table browser state model (DESIGN_SYSTEM.md §4: loading, empty, error,
 * permission-denied states + keyset pagination + allow-listed filters).
 */

export type TableViewState<Row> =
  | { readonly kind: "loading" }
  | { readonly kind: "empty" }
  | { readonly kind: "ready"; readonly rows: readonly Row[]; readonly nextCursor: string | null }
  | { readonly kind: "denied"; readonly reason: string }
  | { readonly kind: "error"; readonly detail: string };

export interface TableColumnDef {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly isPrimaryKey: boolean;
}

export interface TableMeta {
  readonly schema: string;
  readonly name: string;
  readonly rlsEnabled: boolean;
  readonly columns: readonly TableColumnDef[];
}

export interface TableFilter {
  readonly column: string;
  readonly op: "eq" | "neq" | "gt" | "lt" | "like";
  readonly value: string;
}

export const ALLOWED_PAGE_SIZES = [25, 50, 100] as const;
export const MAX_FILTERS = 8;

const SAFE_IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

export function isSafeTableIdentifier(name: string): boolean {
  return SAFE_IDENT.test(name);
}

/**
 * Validate and add a filter to the active filter list, enforcing the
 * table's column allow-list and `MAX_FILTERS`.
 */
export function addTableFilter(
  existing: readonly TableFilter[],
  candidate: TableFilter,
  table: TableMeta,
): readonly TableFilter[] {
  if (existing.length >= MAX_FILTERS) {
    throw new Error(`At most ${MAX_FILTERS} filters can be active.`);
  }
  const hasCol = table.columns.some((col) => col.name === candidate.column);
  if (!hasCol || !isSafeTableIdentifier(candidate.column)) {
    throw new Error("Unknown or invalid filter column.");
  }
  if (candidate.value.length > 256) {
    throw new Error("Filter value exceeds 256 characters.");
  }
  return [...existing, candidate];
}

/** Map an HTTP-like fetch result to the 4 mandatory UI states. */
export function resolveTableState<Row>(result: {
  readonly status: number;
  readonly rows?: readonly Row[];
  readonly nextCursor?: string | null;
  readonly message?: string;
}): TableViewState<Row> {
  if (result.status === 401 || result.status === 403) {
    return {
      kind: "denied",
      reason: result.message ?? "Row Level Security or role permissions denied this read.",
    };
  }
  if (result.status < 200 || result.status >= 300) {
    return {
      kind: "error",
      detail: result.message ?? `Unexpected server status ${result.status}.`,
    };
  }
  const rows = result.rows ?? [];
  if (rows.length === 0) {
    return { kind: "empty" };
  }
  return {
    kind: "ready",
    rows,
    nextCursor: result.nextCursor ?? null,
  };
}
