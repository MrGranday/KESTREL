/**
 * Typed select builder — FR-DX-002, mirrors `crates/data-api` planner bounds.
 *
 * Client-side twin of the server planner: the SAME allow-lists (identifier
 * charset, table/column membership, operators, directions, counts, limits)
 * are enforced here so malformed selects fail fast without a round trip.
 * The server re-validates everything (never trust the client); matching
 * bounds are marked MIRROR below with the planner constant they track.
 * Codegen from `packages/schemas` replaces the duplication later.
 *
 * Deliberately NO `execute()` yet: no Data API HTTP contract exists
 * (P1-E03-T02 has planner only), and inventing a wire encoding here would
 * be guessing. `build()` returns a validated {@link SelectDescriptor} that
 * `execute()` will consume once the contract lands.
 *
 * Values are opaque: they ride in the descriptor for future binding and
 * are NEVER rendered into strings here (no SQL is built client-side, ever).
 */

import { KestrelSdkError } from "./errors.ts";

/** Comparison operators the server planner accepts (FR-API-003). */
export const FILTER_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "like",
  "ilike",
  "in",
  "isnull",
  "isnotnull",
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

/** Sort directions the server planner accepts. */
export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

/** MIRROR `crates/data-api` MAX_IDENTIFIER_LEN. */
const MAX_IDENTIFIER_LENGTH = 63;
/** MIRROR `crates/data-api` MAX_COLUMNS. */
const MAX_COLUMNS = 64;
/** MIRROR `crates/data-api` MAX_FILTERS. */
const MAX_FILTERS = 16;
/** MIRROR `crates/data-api` MAX_SORT_KEYS. */
const MAX_SORT_KEYS = 4;
/** MIRROR `crates/data-api` MAX_LIMIT. */
const MAX_LIMIT = 1000;
/** MIRROR `crates/data-api` MAX_IN_LIST. */
const MAX_IN_LIST = 100;
const MAX_SCHEMA_COLUMNS = 1024;

/** Anchored single-class pattern: linear-time, no backtracking risk. */
const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/;

/** Caller-declared table shape. `Row` keys are the only selectable columns. */
export interface TableSchema<Row extends object> {
  readonly table: string;
  readonly columns: readonly (keyof Row & string)[];
}

export interface ResourceFilter {
  readonly column: string;
  readonly op: FilterOperator;
  /** Opaque caller value for future positional binding; never rendered. */
  readonly value: unknown;
}

export interface ResourceOrder {
  readonly column: string;
  readonly direction: SortDirection;
}

/** Validated select descriptor. No `execute()` until the HTTP contract lands. */
export interface SelectDescriptor {
  readonly table: string;
  readonly columns: string[];
  readonly filters: ResourceFilter[];
  readonly order: ResourceOrder[];
  /** Seek column only; the cursor value binds server-side at execution. */
  readonly keysetColumn?: string | undefined;
  readonly limit: number;
}

function invalidResource(message: string): KestrelSdkError {
  return new KestrelSdkError({
    code: "client.invalid_config",
    message,
    requestId: "req_none",
    retryable: false,
  });
}

function checkIdentifier(name: string, what: string): void {
  if (
    typeof name !== "string" ||
    name.length === 0 ||
    name.length > MAX_IDENTIFIER_LENGTH ||
    !IDENTIFIER_PATTERN.test(name)
  ) {
    throw invalidResource(`${what} must be a lowercase identifier within 63 chars.`);
  }
}

/**
 * Fluent SELECT builder. Methods validate eagerly (fail fast); `build()`
 * runs the cross-field checks (non-empty select, keyset anchoring) and
 * returns a fresh descriptor. Single-use per chain in practice; instances
 * are cheap and carry no I/O.
 */
export class SelectBuilder<Row extends object> {
  private readonly tableName: string;
  private readonly allowed: string[];
  private readonly selected: string[] = [];
  private readonly filters: ResourceFilter[] = [];
  private readonly order: ResourceOrder[] = [];
  private keysetColumn: string | undefined;
  private limitValue = 100;

  constructor(schema: TableSchema<Row>) {
    if (typeof schema !== "object" || schema === null) {
      throw invalidResource("schema must be an object.");
    }
    checkIdentifier(schema.table, "schema.table");
    if (
      !Array.isArray(schema.columns) ||
      schema.columns.length === 0 ||
      schema.columns.length > MAX_SCHEMA_COLUMNS
    ) {
      throw invalidResource("schema.columns must be a non-empty bounded array.");
    }
    // Detach into plain strings: the builder never consults the caller's
    // array again (no aliasing surprises), and `Row` stays a keys-only
    // constraint so readonly interfaces satisfy it.
    const allowed: string[] = [];
    for (const column of schema.columns) {
      if (typeof column !== "string") {
        throw invalidResource("schema.columns must contain only strings.");
      }
      checkIdentifier(column, "schema.columns entry");
      if (allowed.includes(column)) {
        throw invalidResource("schema.columns must not repeat a column.");
      }
      allowed.push(column);
    }
    this.tableName = schema.table;
    this.allowed = allowed;
  }

  private checkMember(column: string): void {
    checkIdentifier(column, "column");
    if (!this.allowed.includes(column)) {
      throw invalidResource(`column ${column} is not in the table schema.`);
    }
  }

  /** Project columns. At least one; at most 64; schema members only. */
  select(...columns: readonly (keyof Row & string)[]): this {
    if (columns.length === 0 || this.selected.length + columns.length > MAX_COLUMNS) {
      throw invalidResource("select needs 1..64 columns in total.");
    }
    for (const column of columns) {
      this.checkMember(column);
      this.selected.push(column);
    }
    return this;
  }

  /**
   * Add a filter conjunct (`AND`). Value stays opaque for future binding;
   * for `in` it must be an array of 1..100 JSON values (mirrors the
   * server's `MAX_IN_LIST`). Null tests take no value — use
   * {@link SelectBuilder.whereNull} / {@link SelectBuilder.whereNotNull}.
   */
  where(column: keyof Row & string, op: FilterOperator, value: unknown): this {
    if (!FILTER_OPERATORS.includes(op)) {
      throw invalidResource(
        "filter op must be eq, neq, gt, gte, lt, lte, like, ilike, in, isnull, or isnotnull.",
      );
    }
    if (op === "isnull" || op === "isnotnull") {
      throw invalidResource("null tests take no value: use whereNull() or whereNotNull().");
    }
    this.checkMember(column);
    if (this.filters.length >= MAX_FILTERS) {
      throw invalidResource("at most 16 filters per select.");
    }
    if (op === "in") {
      if (!Array.isArray(value) || value.length === 0 || value.length > MAX_IN_LIST) {
        throw invalidResource("in filters need an array of 1..100 values.");
      }
    }
    this.filters.push({ column, op, value });
    return this;
  }

  /**
   * Add an `IS NULL` conjunct. Binds nothing server-side (`= NULL` never
   * matches in Postgres, so equality is refused for nulls).
   */
  whereNull(column: keyof Row & string): this {
    return this.nullTest(column, "isnull");
  }

  /** Add an `IS NOT NULL` conjunct (binds nothing). */
  whereNotNull(column: keyof Row & string): this {
    return this.nullTest(column, "isnotnull");
  }

  private nullTest(column: keyof Row & string, op: "isnull" | "isnotnull"): this {
    this.checkMember(column);
    if (this.filters.length >= MAX_FILTERS) {
      throw invalidResource("at most 16 filters per select.");
    }
    this.filters.push({ column, op, value: null });
    return this;
  }

  /** Add a sort key. Direction is validated at runtime for plain-JS callers. */
  orderBy(column: keyof Row & string, direction: SortDirection): this {
    if (!SORT_DIRECTIONS.includes(direction)) {
      throw invalidResource("sort direction must be asc or desc.");
    }
    this.checkMember(column);
    if (this.order.length >= MAX_SORT_KEYS) {
      throw invalidResource("at most 4 sort keys per select.");
    }
    this.order.push({ column, direction });
    return this;
  }

  /**
   * Seek past the row whose ordered key equals the cursor value (bound at
   * execution). Mirrors the server rule: needs an ORDER BY whose FIRST key
   * is this column, otherwise fail closed.
   */
  keyset(column: keyof Row & string): this {
    this.checkMember(column);
    const first = this.order[0];
    if (first === undefined || first.column !== column) {
      throw invalidResource("keyset column must equal the first order key.");
    }
    this.keysetColumn = column;
    return this;
  }

  /** Row cap: integer 1..1000. */
  limit(n: number): this {
    if (!Number.isInteger(n) || n <= 0 || n > MAX_LIMIT) {
      throw invalidResource("limit must be an integer in 1..1000.");
    }
    this.limitValue = n;
    return this;
  }

  /** Validate cross-field rules and return a fresh descriptor. */
  build(): SelectDescriptor {
    if (this.selected.length === 0) {
      throw invalidResource("select needs at least one column.");
    }
    // Values must survive a JSON round trip (the future transport); fail
    // fast here instead of at send time.
    try {
      JSON.stringify(this.filters.map((filter) => filter.value));
    } catch {
      throw invalidResource("filter values must be JSON-serializable.");
    }
    return {
      table: this.tableName,
      columns: [...this.selected],
      filters: this.filters.map((filter) => ({ ...filter })),
      order: this.order.map((entry) => ({ ...entry })),
      ...(this.keysetColumn === undefined ? {} : { keysetColumn: this.keysetColumn }),
      limit: this.limitValue,
    };
  }
}
