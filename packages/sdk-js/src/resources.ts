/**
 * Typed select + mutation builders — FR-DX-002, mirrors `crates/data-api`
 * planner bounds (FR-API-002/003).
 *
 * Client-side twin of the server planner: the SAME allow-lists (identifier
 * charset, table/column membership, operators, directions, counts, limits)
 * are enforced here so malformed queries fail fast without a round trip.
 * Mutations mirror `plan_insert`/`plan_update`/`plan_delete`, including the
 * refusal of full-table `UPDATE`/`DELETE` without a filter. The server
 * re-validates everything (never trust the client).
 * Codegen from `packages/schemas` replaces the duplication later.
 *
 * Deliberately NO `execute()` yet: no Data API HTTP contract exists
 * (P1-E03-T02 has planner only), and inventing a wire encoding here would
 * be guessing. `build()` returns a validated descriptor that `execute()`
 * will consume once the contract lands.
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

/** Write operations the server mutation planners accept (FR-API-002). */
export const MUTATION_OPERATIONS = ["insert", "update", "delete"] as const;
export type MutationOperation = (typeof MUTATION_OPERATIONS)[number];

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

/** Validated INSERT descriptor (mirrors `plan_insert`). No SQL, no `execute()`. */
export interface InsertDescriptor {
  readonly table: string;
  readonly operation: "insert";
  readonly columns: string[];
  /** Opaque values aligned positionally to {@link InsertDescriptor.columns}. */
  readonly values: unknown[];
  readonly returning: string[];
}

/** Validated UPDATE descriptor (mirrors `plan_update`). */
export interface UpdateDescriptor {
  readonly table: string;
  readonly operation: "update";
  readonly columns: string[];
  readonly values: unknown[];
  /** At least one conjunct — full-table updates are refused (ER-SF-008). */
  readonly filters: ResourceFilter[];
  readonly returning: string[];
}

/** Validated DELETE descriptor (mirrors `plan_delete`). */
export interface DeleteDescriptor {
  readonly table: string;
  readonly operation: "delete";
  /** At least one conjunct — full-table deletes are refused (ER-SF-008). */
  readonly filters: ResourceFilter[];
  readonly returning: string[];
}

export type MutationDescriptor = InsertDescriptor | UpdateDescriptor | DeleteDescriptor;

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

/** Validate a declared table shape and detach its columns into plain strings. */
function normalizeSchema<Row extends object>(
  schema: TableSchema<Row>,
): {
  table: string;
  allowed: string[];
} {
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
  // Detach into plain strings: builders never consult the caller's array
  // again (no aliasing surprises), and `Row` stays a keys-only constraint so
  // readonly interfaces satisfy it.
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
  return { table: schema.table, allowed };
}

function checkMember(allowed: readonly string[], column: string): void {
  checkIdentifier(column, "column");
  if (!allowed.includes(column)) {
    throw invalidResource(`column ${column} is not in the table schema.`);
  }
}

/** Add a filter conjunct; validation is shared by the select and mutation builders. */
function addFilter(
  filters: ResourceFilter[],
  allowed: readonly string[],
  column: string,
  op: FilterOperator,
  value: unknown,
): void {
  if (!FILTER_OPERATORS.includes(op)) {
    throw invalidResource(
      "filter op must be eq, neq, gt, gte, lt, lte, like, ilike, in, isnull, or isnotnull.",
    );
  }
  if (op === "isnull" || op === "isnotnull") {
    throw invalidResource("null tests take no value: use whereNull() or whereNotNull().");
  }
  checkMember(allowed, column);
  if (filters.length >= MAX_FILTERS) {
    throw invalidResource("at most 16 filters.");
  }
  if (op === "in") {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_IN_LIST) {
      throw invalidResource("in filters need an array of 1..100 values.");
    }
  }
  filters.push({ column, op, value });
}

/** Add a null-test conjunct (`IS NULL` / `IS NOT NULL`), which binds nothing. */
function addNullFilter(
  filters: ResourceFilter[],
  allowed: readonly string[],
  column: string,
  op: "isnull" | "isnotnull",
): void {
  checkMember(allowed, column);
  if (filters.length >= MAX_FILTERS) {
    throw invalidResource("at most 16 filters.");
  }
  filters.push({ column, op, value: null });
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
    const { table, allowed } = normalizeSchema(schema);
    this.tableName = table;
    this.allowed = allowed;
  }

  private checkMember(column: string): void {
    checkMember(this.allowed, column);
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
    addFilter(this.filters, this.allowed, column, op, value);
    return this;
  }

  /**
   * Add an `IS NULL` conjunct. Binds nothing server-side (`= NULL` never
   * matches in Postgres, so equality is refused for nulls).
   */
  whereNull(column: keyof Row & string): this {
    addNullFilter(this.filters, this.allowed, column, "isnull");
    return this;
  }

  /** Add an `IS NOT NULL` conjunct (binds nothing). */
  whereNotNull(column: keyof Row & string): this {
    addNullFilter(this.filters, this.allowed, column, "isnotnull");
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

/**
 * Fluent INSERT/UPDATE/DELETE builder — client-side twin of the server
 * mutation planners (`plan_insert`/`plan_update`/`plan_delete`). Produces a
 * validated {@link MutationDescriptor} with opaque values; NO SQL is built
 * client-side (the executor binds values positionally).
 *
 * - `insert`/`update` take a plain object whose keys are the target columns:
 *   1..=64, schema members only, charset-gated. JS objects cannot repeat a
 *   key, so the server's duplicate-target rule holds by construction;
 * - `update`/`delete` REQUIRE at least one filter, mirroring the server's
 *   `MissingFilter` refusal of full-table mutation (ER-SF-008, fail closed);
 * - `returning` is optional (0..=64 schema members).
 */
export class MutationBuilder<Row extends object> {
  private readonly operation: MutationOperation;
  private readonly tableName: string;
  private readonly allowed: string[];
  private readonly targetColumns: string[] = [];
  private readonly targetValues: unknown[] = [];
  private readonly filters: ResourceFilter[] = [];
  private readonly returningColumns: string[] = [];

  constructor(
    operation: MutationOperation,
    schema: TableSchema<Row>,
    record?: Partial<Row> | Readonly<Record<string, unknown>>,
  ) {
    if (!MUTATION_OPERATIONS.includes(operation)) {
      throw invalidResource("mutation operation must be insert, update, or delete.");
    }
    const { table, allowed } = normalizeSchema(schema);
    this.operation = operation;
    this.tableName = table;
    this.allowed = allowed;
    if (operation === "delete") {
      return;
    }
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
      throw invalidResource(`${operation} needs a plain object of column values.`);
    }
    const entries = Object.entries(record);
    if (entries.length === 0 || entries.length > MAX_COLUMNS) {
      throw invalidResource(`${operation} needs 1..64 columns.`);
    }
    for (const [column, value] of entries) {
      checkMember(allowed, column);
      this.targetColumns.push(column);
      this.targetValues.push(value);
    }
  }

  private assertFilterable(): void {
    if (this.operation === "insert") {
      throw invalidResource("insert has no WHERE clause.");
    }
  }

  /** Columns echoed back per affected row. At most 64; schema members only. */
  returning(...columns: readonly (keyof Row & string)[]): this {
    if (this.returningColumns.length + columns.length > MAX_COLUMNS) {
      throw invalidResource("at most 64 returning columns.");
    }
    for (const column of columns) {
      checkMember(this.allowed, column);
      this.returningColumns.push(column);
    }
    return this;
  }

  /** Add a filter conjunct (`AND`). Rejected for `insert` (no `WHERE`). */
  where(column: keyof Row & string, op: FilterOperator, value: unknown): this {
    this.assertFilterable();
    addFilter(this.filters, this.allowed, column, op, value);
    return this;
  }

  /** Add an `IS NULL` conjunct. Rejected for `insert`. */
  whereNull(column: keyof Row & string): this {
    this.assertFilterable();
    addNullFilter(this.filters, this.allowed, column, "isnull");
    return this;
  }

  /** Add an `IS NOT NULL` conjunct. Rejected for `insert`. */
  whereNotNull(column: keyof Row & string): this {
    this.assertFilterable();
    addNullFilter(this.filters, this.allowed, column, "isnotnull");
    return this;
  }

  /** Validate cross-field rules and return a fresh descriptor. */
  build(): MutationDescriptor {
    if (this.operation !== "insert" && this.filters.length === 0) {
      throw invalidResource(
        `${this.operation} needs at least one filter (full-table ${this.operation} refused).`,
      );
    }
    // Values must survive a JSON round trip (the future transport); fail fast
    // here instead of at send time.
    try {
      JSON.stringify(this.targetValues);
      JSON.stringify(this.filters.map((filter) => filter.value));
    } catch {
      throw invalidResource("mutation values must be JSON-serializable.");
    }
    const returning = [...this.returningColumns];
    if (this.operation === "insert") {
      return {
        table: this.tableName,
        operation: "insert",
        columns: [...this.targetColumns],
        values: [...this.targetValues],
        returning,
      };
    }
    if (this.operation === "update") {
      return {
        table: this.tableName,
        operation: "update",
        columns: [...this.targetColumns],
        values: [...this.targetValues],
        filters: this.filters.map((filter) => ({ ...filter })),
        returning,
      };
    }
    return {
      table: this.tableName,
      operation: "delete",
      filters: this.filters.map((filter) => ({ ...filter })),
      returning,
    };
  }
}
