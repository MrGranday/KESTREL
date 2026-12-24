#![forbid(unsafe_code)]
//! Data API planner stub — P1-E03-T02 (FR-API-002/003, FR-DB-002/003 partial).
//!
//! Pure one-statement SQL planner: `SELECT` (with filters, sorting, keyset
//! seek) plus `INSERT` / `UPDATE` / `DELETE`, `INSERT ... ON CONFLICT`
//! upsert and multi-row bulk `INSERT` (FR-API-012). Security contract
//! (SEC-CODE-01/02, SEC-TEN-05 groundwork):
//! - identifiers (table, columns) come from the caller's schema snapshot and
//!   must additionally pass the charset gate — never from raw user text;
//! - filter **values** are never rendered into SQL (filters bind by
//!   position: each conjunct consumes one `$n` placeholder; values stay with
//!   the caller and are bound by the executor);
//! - exactly one statement is ever produced (no `;`, no stacked queries);
//! - everything is bounded (identifier length, column count, filter count,
//!   sort-key count, row limit);
//! - `UPDATE`/`DELETE` require a `WHERE` conjunct: full-table mutation is
//!   refused (fail closed, ER-SF-008);
//! - upsert always requires an explicit `ON CONFLICT` target (a bare
//!   `DO NOTHING` would swallow every unique violation);
//! - `LIKE`/`ILIKE` patterns bind verbatim (wildcards intentional) and pin
//!   `ESCAPE '\'`; [`escape_like_literal`] turns literal text into a pattern
//!   using the same escape character;
//! - bulk writes share one column list across every tuple
//!   ([`plan_bulk_insert`]), bounding `columns × rows` so a maximal batch is
//!   always executable;
//! - keyset seeks cover a leading prefix of the sort keys, single-column
//!   ([`KeysetBound`]) or row-value ([`Keyset`], uniform direction only).
//!
//! Deferred (same task, later slices): execution via pooler with
//! `SET LOCAL ROLE` + statement timeout, HTTP wiring, RLS allow/deny tests
//! against real Postgres. No DB, no network, no auth decisions here — and no
//! new dependencies (std-only, SEC-SC-01).

pub mod http;

/// Postgres `NAMEDATALEN - 1`: identifiers longer than this cannot exist.
pub const MAX_IDENTIFIER_LEN: usize = 63;
/// Max columns per planned statement (bounded serialise groundwork).
pub const MAX_COLUMNS: usize = 64;
/// Max `WHERE` conjuncts per planned statement (filter-bomb protection).
pub const MAX_FILTERS: usize = 16;
/// Max `ORDER BY` keys per planned statement: a primary key plus a few
/// tiebreakers is plenty; unbounded sort keys are a planning DoS vector.
pub const MAX_SORT_KEYS: usize = 4;
/// Max rows per planned statement (endpoint page caps arrive later).
pub const MAX_LIMIT: u64 = 1000;
/// Max rows per bulk `INSERT` (batch cap). `MAX_COLUMNS * MAX_BULK_ROWS`
/// (64 × 1000 = 64 000) stays under Postgres' 65 535 bind-parameter limit, so
/// a maximal batch is always executable.
pub const MAX_BULK_ROWS: usize = 1000;
/// Max positional parameters for an RPC call.
pub const MAX_RPC_PARAMS: usize = 32;
/// Max per-statement timeout (ms) for Data API transactions (30 s cap).
pub const MAX_STATEMENT_TIMEOUT_MS: u32 = 30_000;

/// Planner failure. Unit variants only: errors physically cannot contain
/// caller values, so they are safe to log (SEC-LOG-01, SEC-CODE-08).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanError {
    /// Table is not in the caller's schema snapshot.
    UnknownTable,
    /// A column is not in the caller's schema snapshot.
    UnknownColumn,
    /// Identifier fails the charset/length gate (quotes, dots, semicolons,
    /// whitespace, uppercase, empty, too long — all rejected).
    BadIdentifier,
    /// No columns requested, or more than [`MAX_COLUMNS`].
    BadColumnSet,
    /// More than [`MAX_FILTERS`] `WHERE` conjuncts.
    TooManyFilters,
    /// `IN` list outside `1..=[`MAX_IN_LIST`]` (empty or list-bomb).
    BadInList,
    /// More than [`MAX_SORT_KEYS`] `ORDER BY` keys.
    TooManySortKeys,
    /// Keyset seek is not anchored to the sort order: either no `ORDER BY`
    /// was planned, or the seek columns are not a non-empty leading prefix of
    /// the sort keys. An unanchored seek could silently skip or duplicate
    /// rows, so the planner fails closed instead of guessing.
    KeysetOrderMismatch,
    /// A multi-column row-value keyset seek spans sort keys with mixed
    /// directions. Postgres row-value comparison is lexicographic under one
    /// direction only, so mixed seeks are refused (the `OR`-expansion form is
    /// not planned here).
    KeysetNonUniformDirection,
    /// Limit outside `1..=[MAX_LIMIT]`.
    BadLimit,
    /// `UPDATE`/`DELETE` planned without any `WHERE` conjunct. Full-table
    /// mutation is the classic destructive accident (ER-SF-008), so the
    /// planner refuses it rather than offer an "all rows" switch.
    MissingFilter,
    /// The same target column appears twice in an `INSERT` column list or an
    /// `UPDATE ... SET` list. That is invalid or ambiguous SQL; reject it
    /// instead of letting the database guess which one wins.
    DuplicateColumn,
    /// Bulk `INSERT` row count outside `1..=[`MAX_BULK_ROWS`]`.
    BadBulkRows,
    /// Function is not in the caller's RPC allow-list.
    UnknownFunction,
    /// RPC parameter count exceeds [`MAX_RPC_PARAMS`].
    BadParamCount,
    /// Statement timeout outside `1..=[`MAX_STATEMENT_TIMEOUT_MS`]`.
    BadTimeout,
}

/// Planned query. `sql` carries one `$n` placeholder per [`Filter`]
/// conjunct, numbered left to right from `$1`. Values always stay with the
/// caller and are bound positionally by the executor — never interpolated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedQuery {
    pub sql: String,
    pub param_count: usize,
}

/// Charset gate for identifiers: lowercase ASCII alphanumeric + underscore,
/// starting with a letter or underscore, within [`MAX_IDENTIFIER_LEN`].
/// Callers canonicalise (lowercase) before validating (SEC-CODE-01); the
/// planner itself never case-folds, so mixed-case input fails closed.
pub fn is_safe_identifier(name: &str) -> bool {
    if name.is_empty() || name.len() > MAX_IDENTIFIER_LEN {
        return false;
    }
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_lowercase() || c == '_' => {}
        _ => return false,
    }
    name.chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// Allow-listed comparison operators (FR-API-003). Rendered into SQL from
/// the enum only — never from caller text (see [`parse_filter_op`]).
/// Pattern operators always carry an explicit `ESCAPE` so matching never
/// depends on database defaults; the pattern itself binds as the value
/// (wildcards intentional), while literal-match escaping helpers arrive
/// with the executor work. `In(n)` binds `n` positional values
/// (`IN ($a, …, $b)`); the count is validated against [`MAX_IN_LIST`].
/// Null tests bind nothing: `= NULL` never matches in Postgres (it yields
/// NULL, not true), so the planner offers first-class `IS NULL` instead of
/// letting callers smuggle nulls into equality filters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterOp {
    Eq,
    Neq,
    Gt,
    Gte,
    Lt,
    Lte,
    Like,
    Ilike,
    In(usize),
    IsNull,
    IsNotNull,
}

/// Max elements of one `IN` list (list-bomb protection, SEC-CODE-07).
pub const MAX_IN_LIST: usize = 100;

impl FilterOp {
    fn sql(self) -> &'static str {
        match self {
            FilterOp::Eq => "=",
            FilterOp::Neq => "<>",
            FilterOp::Gt => ">",
            FilterOp::Gte => ">=",
            FilterOp::Lt => "<",
            FilterOp::Lte => "<=",
            FilterOp::Like => "LIKE",
            FilterOp::Ilike => "ILIKE",
            FilterOp::In(_) => "IN",
            FilterOp::IsNull => "IS NULL",
            FilterOp::IsNotNull => "IS NOT NULL",
        }
    }

    /// Trailing clause after the `$n` placeholder: pattern operators pin
    /// `ESCAPE '\'` (backslash literal under standard-conforming strings).
    /// `IN` lists render inline instead (see the planner) and take `""`.
    fn suffix(self) -> &'static str {
        match self {
            FilterOp::Like | FilterOp::Ilike => " ESCAPE '\\'",
            _ => "",
        }
    }
}

/// The escape character the planner pins for `LIKE`/`ILIKE`
/// ([`FilterOp::Like`] renders `ESCAPE '\'`). [`escape_like_literal`] uses the
/// same character, so the patterns it produces and the planner agree.
pub const LIKE_ESCAPE_CHAR: char = '\\';

/// Escape the `LIKE`/`ILIKE` metacharacters in `value` so that, used as a
/// pattern, the result matches `value` literally. `%`, `_` and the escape
/// character itself ([`LIKE_ESCAPE_CHAR`]) are each prefixed with the escape
/// character; every other character is copied unchanged.
///
/// This is the complement of the planner's `like`/`ilike` operators: those
/// bind patterns verbatim (wildcards are intentional), so callers wanting
/// literal text escape first — e.g. a case-insensitive containment search over
/// `term` binds `format!("%{}%", escape_like_literal(term))`. Pure and total:
/// never panics, and the output is at most `2 * value.chars().count()` long.
pub fn escape_like_literal(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        if c == LIKE_ESCAPE_CHAR || c == '%' || c == '_' {
            out.push(LIKE_ESCAPE_CHAR);
        }
        out.push(c);
    }
    out
}

/// Parse operator text at the API boundary. Accepts exactly
/// `eq | neq | gt | gte | lt | lte | like | ilike | in | isnull | isnotnull`
/// (canonical lowercase); anything else — `=`, `IS NULL` with a space,
/// uppercase, trailing spaces, injected SQL — returns `None` (fail closed).
/// A bare `in` plans a single-element list; wider lists come from the typed
/// constructors, never from text. Values never pass through here at all.
pub fn parse_filter_op(text: &str) -> Option<FilterOp> {
    match text {
        "eq" => Some(FilterOp::Eq),
        "neq" => Some(FilterOp::Neq),
        "gt" => Some(FilterOp::Gt),
        "gte" => Some(FilterOp::Gte),
        "lt" => Some(FilterOp::Lt),
        "lte" => Some(FilterOp::Lte),
        "like" => Some(FilterOp::Like),
        "ilike" => Some(FilterOp::Ilike),
        "in" => Some(FilterOp::In(1)),
        "isnull" => Some(FilterOp::IsNull),
        "isnotnull" => Some(FilterOp::IsNotNull),
        _ => None,
    }
}

/// One `WHERE` conjunct: an allow-listed column plus an operator. There is
/// deliberately no value field — the executor binds the caller's value to
/// the `$n` placeholder positionally, so hostile values cannot reach SQL.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Filter<'a> {
    pub column: &'a str,
    pub op: FilterOp,
}

/// Sort direction (docs/standards/CODING_STANDARDS.md §5: sorting with allow-listed
/// columns). Rendered into SQL from the enum only — never from caller text
/// (see [`parse_sort_dir`]). No expression sorts, no per-key `NULLS FIRST`
/// yet: deterministic default ordering only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortDir {
    Asc,
    Desc,
}

impl SortDir {
    fn sql(self) -> &'static str {
        match self {
            SortDir::Asc => "ASC",
            SortDir::Desc => "DESC",
        }
    }
}

/// Parse sort-direction text at the API boundary. Accepts exactly
/// `asc | desc` (canonical lowercase); anything else returns `None`
/// (fail closed).
pub fn parse_sort_dir(text: &str) -> Option<SortDir> {
    match text {
        "asc" => Some(SortDir::Asc),
        "desc" => Some(SortDir::Desc),
        _ => None,
    }
}

/// One `ORDER BY` key: an allow-listed column plus a direction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SortKey<'a> {
    pub column: &'a str,
    pub dir: SortDir,
}

/// Single-column keyset seek (docs/architecture/ARCHITECTURE.md §9: keyset cursors).
/// Carries the seek **column** only — the last-seen **value** stays with the
/// caller and is bound by the executor to the next `$n` after the filters,
/// so hostile cursor values cannot reach SQL. Use [`Keyset`] for the
/// multi-column row-value form.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeysetBound<'a> {
    pub column: &'a str,
}

/// Multi-column keyset seek (docs/architecture/ARCHITECTURE.md §9): seeks past the last-seen
/// row with one row-value comparison `("c1", "c2", …) > ($k+1, $k+2, …)`.
/// Carries the seek **columns** only; the cursor **values** stay with the
/// caller and bind positionally after the filters.
///
/// Postgres row-value comparison is lexicographic under a **single** direction
/// for all components, so `columns` must be a non-empty leading prefix of the
/// `ORDER BY` list AND those keys must share one direction. Mixed directions
/// would need the `OR`-expansion form and are refused
/// ([`PlanError::KeysetNonUniformDirection`], fail closed).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Keyset<'a> {
    pub columns: &'a [&'a str],
}

/// Caller-owned schema snapshot: the allow-list of tables and columns the
/// caller resolved for this request (from the trusted schema cache, never
/// from raw user text). One struct so planner signatures stay small and the
/// snapshot travels as a unit (SEC-TEN-05 groundwork: per-request scoping).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Schema<'a> {
    pub tables: &'a [&'a str],
    pub columns: &'a [&'a str],
}

fn check_column(col: &str, schema_columns: &[&str]) -> Result<(), PlanError> {
    if !is_safe_identifier(col) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema_columns.contains(&col) {
        return Err(PlanError::UnknownColumn);
    }
    Ok(())
}

/// Plan `SELECT <columns> FROM <table> LIMIT <limit>`.
///
/// - `table` must be exactly present in `schema_tables` and charset-safe;
/// - every entry of `columns` (1..=[`MAX_COLUMNS`]) must be exactly present
///   in `schema_columns` and charset-safe;
/// - `limit` must be `1..=[MAX_LIMIT]` (a validated integer renders as a
///   literal; it is never parsed from untrusted text here).
///
/// Output identifiers are double-quoted; the charset gate excludes `"` so
/// quoting cannot break out (defence in depth, not the primary control).
pub fn plan_select(
    table: &str,
    columns: &[&str],
    schema_tables: &[&str],
    schema_columns: &[&str],
    limit: u64,
) -> Result<PlannedQuery, PlanError> {
    plan_select_where(table, columns, &[], schema_tables, schema_columns, limit)
}

/// Plan `SELECT <columns> FROM <table> WHERE <filters> LIMIT <limit>`.
///
/// Filter rules, in addition to [`plan_select`]:
/// - 0..=[`MAX_FILTERS`] conjuncts, joined with `AND`;
/// - each filter column passes [`check_column`];
/// - each conjunct renders as `"col" <op> $n` with `$n` numbered from `$1`
///   left to right (`IN` lists take consecutive numbers); `param_count`
///   equals the total bound values so the executor binds exactly what the
///   plan declares — no more, no fewer.
pub fn plan_select_where(
    table: &str,
    columns: &[&str],
    filters: &[Filter<'_>],
    schema_tables: &[&str],
    schema_columns: &[&str],
    limit: u64,
) -> Result<PlannedQuery, PlanError> {
    plan_select_full(
        table,
        columns,
        filters,
        &[],
        None,
        &Schema {
            tables: schema_tables,
            columns: schema_columns,
        },
        limit,
    )
}

/// Plan `SELECT <columns> FROM <table> WHERE <filters> ORDER BY <order>
/// LIMIT <limit>`.
///
/// Sort rules, in addition to [`plan_select_where`]:
/// - 0..=[`MAX_SORT_KEYS`] keys, rendered `"col" ASC|DESC` comma-joined;
/// - each sort column passes [`check_column`]; direction renders from the
///   [`SortDir`] enum only, so hostile direction text cannot reach SQL.
///
/// Keyset rules (see [`plan_select_full`] and [`plan_select_keyset`]):
/// - `None` plans the first page; `Some` seeks past the executor-bound
///   cursor value(s);
/// - the seek columns must pass [`check_column`] AND be a non-empty leading
///   prefix of the sort keys, otherwise [`PlanError::KeysetOrderMismatch`];
/// - multi-column seeks render one row-value comparison and require a single
///   direction across the seek keys, else
///   [`PlanError::KeysetNonUniformDirection`];
/// - the seek consumes one placeholder per column right after the `k`
///   filters, so `param_count` is `filters.len() + seek_columns`.
fn plan_select_seek(
    table: &str,
    columns: &[&str],
    filters: &[Filter<'_>],
    order: &[SortKey<'_>],
    seek: Option<&[&str]>,
    schema: &Schema<'_>,
    limit: u64,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    if columns.is_empty() || columns.len() > MAX_COLUMNS {
        return Err(PlanError::BadColumnSet);
    }
    for col in columns {
        check_column(col, schema.columns)?;
    }
    check_filters(filters, schema, false)?;
    if order.len() > MAX_SORT_KEYS {
        return Err(PlanError::TooManySortKeys);
    }
    for s in order {
        check_column(s.column, schema.columns)?;
    }
    // Keyset coupling: the seek is only meaningful anchored to a leading
    // prefix of the sort keys, and a row-value seek needs one direction for
    // every component. Anything else fails closed (no silent row skipping).
    if let Some(seek) = seek {
        if seek.is_empty() || seek.len() > order.len() {
            return Err(PlanError::KeysetOrderMismatch);
        }
        for (i, col) in seek.iter().enumerate() {
            check_column(col, schema.columns)?;
            if order[i].column != *col {
                return Err(PlanError::KeysetOrderMismatch);
            }
        }
        let dir = order[0].dir;
        if order[..seek.len()].iter().any(|k| k.dir != dir) {
            return Err(PlanError::KeysetNonUniformDirection);
        }
    }
    if limit == 0 || limit > MAX_LIMIT {
        return Err(PlanError::BadLimit);
    }
    let mut sql = String::from("SELECT ");
    for (i, col) in columns.iter().enumerate() {
        if i > 0 {
            sql.push_str(", ");
        }
        sql.push('"');
        sql.push_str(col);
        sql.push('"');
    }
    sql.push_str(" FROM \"");
    sql.push_str(table);
    sql.push('"');
    if !filters.is_empty() {
        sql.push_str(" WHERE ");
    }
    // Render conjuncts (shared with the mutation planners) and count the
    // total filter params: keyset seeks bind right after them.
    let filter_params = if filters.is_empty() {
        0
    } else {
        append_filter_conjuncts(&mut sql, filters, 1)
    };
    if let Some(seek) = seek {
        // Sort keys exist here (coupling checked above): their shared
        // direction picks the seek operator. A single-column seek keeps the
        // bare `"col" > $n` form; wider seeks render a row-value comparison
        // `("a", "b") > ($n, $n+1)` whose values bind after the filters.
        let seek_op = match order.first().expect("seek implies order").dir {
            SortDir::Asc => ">",
            SortDir::Desc => "<",
        };
        if filters.is_empty() {
            sql.push_str(" WHERE ");
        } else {
            sql.push_str(" AND ");
        }
        if seek.len() == 1 {
            sql.push('"');
            sql.push_str(seek[0]);
            sql.push_str("\" ");
            sql.push_str(seek_op);
            sql.push_str(" $");
            sql.push_str(&(filter_params + 1).to_string());
        } else {
            sql.push('(');
            for (i, col) in seek.iter().enumerate() {
                if i > 0 {
                    sql.push_str(", ");
                }
                sql.push('"');
                sql.push_str(col);
                sql.push('"');
            }
            sql.push_str(") ");
            sql.push_str(seek_op);
            sql.push_str(" (");
            for i in 0..seek.len() {
                if i > 0 {
                    sql.push_str(", ");
                }
                sql.push('$');
                sql.push_str(&(filter_params + 1 + i).to_string());
            }
            sql.push(')');
        }
    }
    if !order.is_empty() {
        sql.push_str(" ORDER BY ");
        for (i, s) in order.iter().enumerate() {
            if i > 0 {
                sql.push_str(", ");
            }
            sql.push('"');
            sql.push_str(s.column);
            sql.push_str("\" ");
            sql.push_str(s.dir.sql());
        }
    }
    sql.push_str(" LIMIT ");
    sql.push_str(&limit.to_string());
    Ok(PlannedQuery {
        sql,
        param_count: filter_params + seek.map_or(0, |columns| columns.len()),
    })
}

/// Plan a `SELECT` with a single-column keyset seek ([`KeysetBound`]).
/// Forwards a one-column prefix to [`plan_select_seek`], so its rules apply.
pub fn plan_select_full(
    table: &str,
    columns: &[&str],
    filters: &[Filter<'_>],
    order: &[SortKey<'_>],
    keyset: Option<KeysetBound<'_>>,
    schema: &Schema<'_>,
    limit: u64,
) -> Result<PlannedQuery, PlanError> {
    let single = keyset.map(|bound| [bound.column]);
    plan_select_seek(
        table,
        columns,
        filters,
        order,
        single.as_ref().map(|cols| cols.as_slice()),
        schema,
        limit,
    )
}

/// Plan a `SELECT` with a multi-column (row-value) keyset seek ([`Keyset`]).
///
/// `keyset.columns` must be a non-empty leading prefix of `order` and all of
/// those keys must share one direction; see [`plan_select_seek`].
pub fn plan_select_keyset(
    table: &str,
    columns: &[&str],
    filters: &[Filter<'_>],
    order: &[SortKey<'_>],
    keyset: Option<Keyset<'_>>,
    schema: &Schema<'_>,
    limit: u64,
) -> Result<PlannedQuery, PlanError> {
    plan_select_seek(
        table,
        columns,
        filters,
        order,
        keyset.map(|k| k.columns),
        schema,
        limit,
    )
}

/// Validate a `WHERE` conjunct list. Arity lives on the operator: only `IN`
/// carries a count, and it must be a real list (empty lists match
/// nothing-or-everything by dialect — refused outright instead of guessed).
/// `require_one` is set by `UPDATE`/`DELETE`, where an empty `WHERE` would
/// affect every row ([`PlanError::MissingFilter`]).
fn check_filters(
    filters: &[Filter<'_>],
    schema: &Schema<'_>,
    require_one: bool,
) -> Result<(), PlanError> {
    if filters.len() > MAX_FILTERS {
        return Err(PlanError::TooManyFilters);
    }
    if require_one && filters.is_empty() {
        return Err(PlanError::MissingFilter);
    }
    for f in filters {
        check_column(f.column, schema.columns)?;
        if let FilterOp::In(count) = f.op {
            if count == 0 || count > MAX_IN_LIST {
                return Err(PlanError::BadInList);
            }
        }
    }
    Ok(())
}

/// Render `"col" <op> $n …` conjuncts joined by `AND`, numbering from
/// `start`. Returns the number of bound values consumed. Values are never
/// rendered; the executor binds them positionally. One place owns the
/// numbering rules shared by the SELECT and mutation planners.
fn append_filter_conjuncts(sql: &mut String, filters: &[Filter<'_>], start: usize) -> usize {
    let mut next = start;
    for (i, f) in filters.iter().enumerate() {
        if i > 0 {
            sql.push_str(" AND ");
        }
        sql.push('"');
        sql.push_str(f.column);
        sql.push_str("\" ");
        sql.push_str(f.op.sql());
        match f.op {
            FilterOp::In(count) => {
                sql.push_str(" (");
                for k in 0..count {
                    if k > 0 {
                        sql.push_str(", ");
                    }
                    sql.push('$');
                    sql.push_str(&(next + k).to_string());
                }
                sql.push(')');
                next += count;
            }
            // Null tests bind nothing: no placeholder, no param.
            FilterOp::IsNull | FilterOp::IsNotNull => {}
            _ => {
                sql.push_str(" $");
                sql.push_str(&next.to_string());
                sql.push_str(f.op.suffix());
                next += 1;
            }
        }
    }
    next - start
}

/// Validate a write target list (`INSERT` columns / `UPDATE ... SET`
/// columns): 1..=[`MAX_COLUMNS`], each an allow-listed schema column, no
/// duplicates (`INSERT (a, a)` / `SET a = $1, a = $2` are invalid SQL).
fn check_target_columns(columns: &[&str], schema: &Schema<'_>) -> Result<(), PlanError> {
    if columns.is_empty() || columns.len() > MAX_COLUMNS {
        return Err(PlanError::BadColumnSet);
    }
    for (i, col) in columns.iter().enumerate() {
        check_column(col, schema.columns)?;
        if columns[..i].contains(col) {
            return Err(PlanError::DuplicateColumn);
        }
    }
    Ok(())
}

/// Validate an optional `RETURNING` list: 0..=[`MAX_COLUMNS`] allow-listed
/// columns. Duplicates are permitted here, matching `SELECT`.
fn check_returning(returning: &[&str], schema: &Schema<'_>) -> Result<(), PlanError> {
    if returning.len() > MAX_COLUMNS {
        return Err(PlanError::BadColumnSet);
    }
    for col in returning {
        check_column(col, schema.columns)?;
    }
    Ok(())
}

/// Append a comma-separated list of double-quoted identifiers (`"a", "b"`).
/// Only allow-listed, charset-gated columns reach here; the charset gate
/// excludes `"`, so quoting cannot break out (defence in depth).
fn append_quoted_columns(sql: &mut String, columns: &[&str]) {
    for (i, col) in columns.iter().enumerate() {
        if i > 0 {
            sql.push_str(", ");
        }
        sql.push('"');
        sql.push_str(col);
        sql.push('"');
    }
}

/// Append `RETURNING "a", "b"` when the list is non-empty; a write without
/// `RETURNING` yields no row body (the executor reports affected rows).
fn append_returning(sql: &mut String, returning: &[&str]) {
    if returning.is_empty() {
        return;
    }
    sql.push_str(" RETURNING ");
    append_quoted_columns(sql, returning);
}

/// Render the shared `INSERT INTO "t" ("a", "b") VALUES ($1, $2)` head used by
/// [`plan_insert`] and [`plan_upsert`]. One `$n` per column, in list order.
fn append_insert_head(sql: &mut String, table: &str, columns: &[&str]) {
    append_insert_target(sql, table, columns);
    sql.push_str(" VALUES (");
    for i in 1..=columns.len() {
        if i > 1 {
            sql.push_str(", ");
        }
        sql.push('$');
        sql.push_str(&i.to_string());
    }
    sql.push(')');
}

/// Render the `INSERT INTO "t" ("a", "b")` target shared by the single-row and
/// bulk insert heads (column list only, no `VALUES`). Only allow-listed,
/// charset-gated identifiers reach here.
fn append_insert_target(sql: &mut String, table: &str, columns: &[&str]) {
    sql.push_str("INSERT INTO \"");
    sql.push_str(table);
    sql.push_str("\" (");
    append_quoted_columns(sql, columns);
    sql.push(')');
}

/// Plan `INSERT INTO <table> (<columns>) VALUES (<placeholders>) [RETURNING …]`.
///
/// - `columns` is the target list: 1..=[`MAX_COLUMNS`] allow-listed columns,
///   no duplicates. The executor binds one value per column to `$1..$n` in
///   order, so `param_count == columns.len()`;
/// - `returning` is optional (0..=[`MAX_COLUMNS`]) allow-listed columns.
pub fn plan_insert(
    table: &str,
    columns: &[&str],
    returning: &[&str],
    schema: &Schema<'_>,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    check_target_columns(columns, schema)?;
    check_returning(returning, schema)?;
    let mut sql = String::new();
    append_insert_head(&mut sql, table, columns);
    append_returning(&mut sql, returning);
    Ok(PlannedQuery {
        sql,
        param_count: columns.len(),
    })
}

/// Plan a multi-row `INSERT INTO <table> (<columns>) VALUES (<row>), …,
/// (<row>) [RETURNING …]` (FR-API-012 batch/bulk).
///
/// - `columns` is the shared target list for every row: 1..=[`MAX_COLUMNS`]
///   allow-listed columns, no duplicates (as [`plan_insert`]);
/// - `rows` is the number of tuples: 1..=[`MAX_BULK_ROWS`]. All tuples have
///   the same width, so the executor binds values row-major — row `r` (0-based),
///   column `c` (0-based) is placeholder `$(r * columns.len() + c + 1)`, and
///   `param_count == columns.len() * rows`;
/// - `returning` is optional (0..=[`MAX_COLUMNS`]) allow-listed columns.
///
/// Values are never rendered here: the plan is exactly one statement of
/// placeholders, and the caller binds [`param_count`](PlannedQuery::param_count)
/// values in that order.
pub fn plan_bulk_insert(
    table: &str,
    columns: &[&str],
    rows: usize,
    returning: &[&str],
    schema: &Schema<'_>,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    check_target_columns(columns, schema)?;
    check_returning(returning, schema)?;
    if rows == 0 || rows > MAX_BULK_ROWS {
        return Err(PlanError::BadBulkRows);
    }
    let width = columns.len();
    let mut sql = String::new();
    append_insert_target(&mut sql, table, columns);
    sql.push_str(" VALUES ");
    let mut n = 1usize;
    for r in 0..rows {
        if r > 0 {
            sql.push_str(", ");
        }
        sql.push('(');
        for c in 0..width {
            if c > 0 {
                sql.push_str(", ");
            }
            sql.push('$');
            sql.push_str(&n.to_string());
            n += 1;
        }
        sql.push(')');
    }
    append_returning(&mut sql, returning);
    Ok(PlannedQuery {
        sql,
        param_count: width * rows,
    })
}

/// Plan `UPDATE <table> SET <assignments> WHERE <filters> [RETURNING …]`.
///
/// - `set_columns`: 1..=[`MAX_COLUMNS`] allow-listed columns, no duplicates.
///   Each assignment binds its value first, `$1..$k` in list order;
/// - `filters`: at least one conjunct is required ([`PlanError::MissingFilter`])
///   so a full-table update cannot be planned by accident (ER-SF-008);
/// - filter placeholders number consecutively after the assignments, so
///   `param_count == set_columns.len() + <filter params>`;
/// - `returning` is optional as in [`plan_insert`].
pub fn plan_update(
    table: &str,
    set_columns: &[&str],
    filters: &[Filter<'_>],
    returning: &[&str],
    schema: &Schema<'_>,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    check_target_columns(set_columns, schema)?;
    check_filters(filters, schema, true)?;
    check_returning(returning, schema)?;
    let mut sql = String::from("UPDATE \"");
    sql.push_str(table);
    sql.push_str("\" SET ");
    for (i, col) in set_columns.iter().enumerate() {
        if i > 0 {
            sql.push_str(", ");
        }
        sql.push('"');
        sql.push_str(col);
        sql.push_str("\" = $");
        sql.push_str(&(i + 1).to_string());
    }
    sql.push_str(" WHERE ");
    let filter_params = append_filter_conjuncts(&mut sql, filters, set_columns.len() + 1);
    append_returning(&mut sql, returning);
    Ok(PlannedQuery {
        sql,
        param_count: set_columns.len() + filter_params,
    })
}

/// Plan `DELETE FROM <table> WHERE <filters> [RETURNING …]`.
///
/// `filters` must contain at least one conjunct ([`PlanError::MissingFilter`]),
/// so a full-table delete cannot be planned by accident (ER-SF-008).
/// `returning` is optional as in [`plan_insert`].
pub fn plan_delete(
    table: &str,
    filters: &[Filter<'_>],
    returning: &[&str],
    schema: &Schema<'_>,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    check_filters(filters, schema, true)?;
    check_returning(returning, schema)?;
    let mut sql = String::from("DELETE FROM \"");
    sql.push_str(table);
    sql.push_str("\" WHERE ");
    let param_count = append_filter_conjuncts(&mut sql, filters, 1);
    append_returning(&mut sql, returning);
    Ok(PlannedQuery { sql, param_count })
}

/// What an `INSERT` does when it collides with an existing row on the conflict
/// target. Rendered into SQL from the enum only — never from caller text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConflictAction<'a> {
    /// `ON CONFLICT (<target>) DO NOTHING` — keep the existing row untouched.
    DoNothing,
    /// `ON CONFLICT (<target>) DO UPDATE SET <col> = EXCLUDED.<col>, …` —
    /// overwrite the named columns with the values proposed by the insert.
    /// `EXCLUDED` refers to the would-be inserted row, so it binds no extra
    /// parameters (the values already bind to the insert placeholders).
    DoUpdate {
        /// `SET` columns: 1..=[`MAX_COLUMNS`] allow-listed, no duplicates.
        set_columns: &'a [&'a str],
    },
}

/// Plan `INSERT INTO <table> (<columns>) VALUES (<placeholders>)
/// ON CONFLICT (<conflict_columns>) DO NOTHING | DO UPDATE SET … [RETURNING …]`.
///
/// - `columns` is the insert target: 1..=[`MAX_COLUMNS`] allow-listed, no
///   duplicates. The executor binds one value per column to `$1..$n`, so
///   `param_count == columns.len()` (the conflict clause and `EXCLUDED` add
///   none);
/// - `conflict_columns` is the `ON CONFLICT` target: 1..=[`MAX_COLUMNS`]
///   allow-listed, no duplicates. A target is always required — the planner
///   never emits a bare `ON CONFLICT DO NOTHING` (which would swallow every
///   unique violation instead of the intended one);
/// - `action` picks `DO NOTHING` or `DO UPDATE SET …` (whose columns are
///   validated exactly like an `UPDATE` target list);
/// - `returning` is optional as in [`plan_insert`].
pub fn plan_upsert(
    table: &str,
    columns: &[&str],
    conflict_columns: &[&str],
    action: ConflictAction<'_>,
    returning: &[&str],
    schema: &Schema<'_>,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    check_target_columns(columns, schema)?;
    check_target_columns(conflict_columns, schema)?;
    if let ConflictAction::DoUpdate { set_columns } = action {
        check_target_columns(set_columns, schema)?;
    }
    check_returning(returning, schema)?;
    let mut sql = String::new();
    append_insert_head(&mut sql, table, columns);
    sql.push_str(" ON CONFLICT (");
    append_quoted_columns(&mut sql, conflict_columns);
    sql.push(')');
    match action {
        ConflictAction::DoNothing => sql.push_str(" DO NOTHING"),
        ConflictAction::DoUpdate { set_columns } => {
            sql.push_str(" DO UPDATE SET ");
            for (i, col) in set_columns.iter().enumerate() {
                if i > 0 {
                    sql.push_str(", ");
                }
                sql.push('"');
                sql.push_str(col);
                sql.push_str("\" = EXCLUDED.\"");
                sql.push_str(col);
                sql.push('"');
            }
        }
    }
    append_returning(&mut sql, returning);
    Ok(PlannedQuery {
        sql,
        param_count: columns.len(),
    })
}

/// Allow-listed stored functions in the `public` schema for [`plan_rpc`].
#[derive(Debug, Clone, Copy)]
pub struct RpcSchema<'a> {
    pub functions: &'a [&'a str],
}

/// Plan a parameterised stored-function call (`FR-API-002` / `FR-API-003`).
///
/// Only functions present in `schema.functions` and passing
/// [`is_safe_identifier`] are accepted. Arguments are bound positionally as
/// `$1..$n` (never interpolated); `param_count` is capped at [`MAX_RPC_PARAMS`].
pub fn plan_rpc(
    function: &str,
    param_count: usize,
    returns_set: bool,
    schema: &RpcSchema<'_>,
) -> Result<PlannedQuery, PlanError> {
    if !is_safe_identifier(function) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema.functions.contains(&function) {
        return Err(PlanError::UnknownFunction);
    }
    if param_count > MAX_RPC_PARAMS {
        return Err(PlanError::BadParamCount);
    }
    let mut sql = String::new();
    if returns_set {
        sql.push_str("SELECT * FROM \"public\".\"");
    } else {
        sql.push_str("SELECT \"public\".\"");
    }
    sql.push_str(function);
    sql.push_str("\"(");
    for idx in 1..=param_count {
        if idx > 1 {
            sql.push_str(", ");
        }
        sql.push('$');
        sql.push_str(&idx.to_string());
    }
    sql.push(')');
    Ok(PlannedQuery { sql, param_count })
}

/// Postgres database roles used for Data API request execution (`ARCHITECTURE.md` §7/§8).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DbRole {
    Anon,
    Authenticated,
    ServiceRole,
}

/// Transaction-local RLS execution preamble (`FR-DB-002`, `FR-DB-003`).
///
/// Every statement is transaction-scoped (`SET LOCAL` / `set_config(..., true)`)
/// so pooled connections never leak role or JWT claims across requests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RlsPreamble {
    pub set_role_sql: &'static str,
    pub set_claims_sql: &'static str,
    pub set_timeout_sql: String,
}

/// Build the transaction-local RLS preamble for a Data API request.
pub fn plan_rls_preamble(
    role: DbRole,
    statement_timeout_ms: u32,
) -> Result<RlsPreamble, PlanError> {
    if statement_timeout_ms == 0 || statement_timeout_ms > MAX_STATEMENT_TIMEOUT_MS {
        return Err(PlanError::BadTimeout);
    }
    let set_role_sql = match role {
        DbRole::Anon => "SET LOCAL ROLE anon",
        DbRole::Authenticated => "SET LOCAL ROLE authenticated",
        DbRole::ServiceRole => "SET LOCAL ROLE service_role",
    };
    Ok(RlsPreamble {
        set_role_sql,
        set_claims_sql: "SELECT set_config('request.jwt.claims', $1, true)",
        set_timeout_sql: format!("SET LOCAL statement_timeout = {statement_timeout_ms}"),
    })
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    fn schema() -> (Vec<&'static str>, Vec<&'static str>) {
        (vec!["users", "orders"], vec!["id", "name", "email"])
    }

    #[test]
    fn fr_api_002__select_happy_path_exact_sql() {
        let (tables, cols) = schema();
        let q = plan_select("users", &["id", "name"], &tables, &cols, 100).expect("valid plan");
        assert_eq!(
            q.sql, "SELECT \"id\", \"name\" FROM \"users\" LIMIT 100",
            "{q:?}"
        );
        assert_eq!(q.param_count, 0);
    }

    #[test]
    fn fr_api_002__unknown_table_and_column_rejected() {
        let (tables, cols) = schema();
        assert_eq!(
            plan_select("tenants", &["id"], &tables, &cols, 10),
            Err(PlanError::UnknownTable)
        );
        assert_eq!(
            plan_select("users", &["password_hash"], &tables, &cols, 10),
            Err(PlanError::UnknownColumn)
        );
    }

    #[test]
    fn fr_api_003__injection_identifiers_rejected_fail_closed() {
        let (tables, cols) = schema();
        // Stacked-query smuggling, quoting, comments, whitespace, empty.
        for bad_table in [
            "users; DROP TABLE users--",
            "\"users\"",
            "users--",
            "users users",
            "",
            "Users",
            "user-id",
        ] {
            assert_eq!(
                plan_select(bad_table, &["id"], &tables, &cols, 10),
                Err(PlanError::BadIdentifier),
                "{bad_table}"
            );
        }
        for bad_col in [
            "id; SELECT * FROM tenants--",
            "\"id\"",
            "id OR 1=1",
            "users.id",
            "",
            "ID",
        ] {
            assert_eq!(
                plan_select("users", &[bad_col], &tables, &cols, 10),
                Err(PlanError::BadIdentifier),
                "{bad_col}"
            );
        }
        // Over-long identifier (Postgres could never hold it).
        let long = "a".repeat(MAX_IDENTIFIER_LEN + 1);
        assert_eq!(
            plan_select(&long, &["id"], &tables, &cols, 10),
            Err(PlanError::BadIdentifier)
        );
    }

    #[test]
    fn fr_api_002__column_set_bounds_rejected() {
        let (tables, cols) = schema();
        assert_eq!(
            plan_select("users", &[], &tables, &cols, 10),
            Err(PlanError::BadColumnSet)
        );
        let many = vec!["id"; MAX_COLUMNS + 1];
        assert_eq!(
            plan_select("users", &many, &tables, &cols, 10),
            Err(PlanError::BadColumnSet)
        );
    }

    #[test]
    fn fr_api_003__limit_bounds_rejected() {
        let (tables, cols) = schema();
        assert_eq!(
            plan_select("users", &["id"], &tables, &cols, 0),
            Err(PlanError::BadLimit)
        );
        assert_eq!(
            plan_select("users", &["id"], &tables, &cols, MAX_LIMIT + 1),
            Err(PlanError::BadLimit)
        );
        let q =
            plan_select("users", &["id"], &tables, &cols, MAX_LIMIT).expect("boundary limit valid");
        assert!(q.sql.ends_with("LIMIT 1000"), "{q:?}");
    }

    #[test]
    fn sec_code_08__errors_carry_no_caller_values() {
        // Unit variants: there is nowhere for hostile input to hide.
        // A hostile value must never appear in a logged error.
        let hostile = "users; DROP TABLE users--";
        let (tables, cols) = schema();
        let err = plan_select(hostile, &["id"], &tables, &cols, 10).unwrap_err();
        let rendered = format!("{err:?}");
        assert!(!rendered.contains("DROP"), "{rendered}");
        assert!(!rendered.contains(hostile), "{rendered}");
    }

    #[test]
    fn fr_api_002__charset_gate_matrix() {
        assert!(is_safe_identifier("users"));
        assert!(is_safe_identifier("_private"));
        assert!(is_safe_identifier("col_2"));
        assert!(!is_safe_identifier(""));
        assert!(!is_safe_identifier("2fast"));
        assert!(!is_safe_identifier("has space"));
        assert!(!is_safe_identifier("semi;colon"));
        assert!(!is_safe_identifier("dot.name"));
        assert!(!is_safe_identifier("quo\"te"));
        assert!(!is_safe_identifier("UPPER"));
    }

    // Cross-language contract: the SAME fixture drives the SDK client-side
    // twin (`packages/sdk-js/test/identifier-contract.test.ts`), so the two
    // identifier charset rules cannot drift.
    const IDENTIFIER_CONTRACT: &str = include_str!("../../../packages/schemas/identifiers.txt");

    #[test]
    fn sec_code_01__shared_contract_fixture_identifier_charset() {
        fn expand(token: &str) -> String {
            match token {
                "<EMPTY>" => String::new(),
                "<MAX>" => "a".repeat(63),
                "<OVERLONG>" => "a".repeat(64),
                other => other.to_string(),
            }
        }
        let mut checked = 0;
        for line in IDENTIFIER_CONTRACT.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let fields: Vec<&str> = line.split('\t').collect();
            assert_eq!(fields.len(), 3, "{line:?}");
            assert_eq!(fields[0], "ident", "{line:?}");
            let input = expand(fields[1]);
            assert_eq!(
                is_safe_identifier(&input),
                fields[2] == "ok",
                "input={input:?}"
            );
            checked += 1;
        }
        assert!(checked >= 20, "fixture missing identifier cases");
    }

    // Cross-language contract: the SAME fixture drives the SDK twin
    // (`packages/sdk-js/test/like-escape-contract.test.ts`), so the two
    // LIKE-escape rules cannot drift.
    const LIKE_ESCAPE_CONTRACT: &str = include_str!("../../../packages/schemas/like-escapes.txt");

    #[test]
    fn fr_api_003__shared_contract_fixture_like_escape() {
        fn expand(token: &str) -> String {
            match token {
                "<EMPTY>" => String::new(),
                other => other.to_string(),
            }
        }
        let mut checked = 0;
        for line in LIKE_ESCAPE_CONTRACT.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let fields: Vec<&str> = line.split('\t').collect();
            assert_eq!(fields.len(), 3, "{line:?}");
            assert_eq!(fields[0], "like", "{line:?}");
            let input = expand(fields[1]);
            let expected = expand(fields[2]);
            assert_eq!(escape_like_literal(&input), expected, "input={input:?}");
            checked += 1;
        }
        assert!(checked >= 20, "fixture missing LIKE-escape cases");
    }

    // Cross-language contract: the SAME fixture drives the SDK allow-lists
    // (`packages/sdk-js/test/filter-ops-contract.test.ts`), so the operator and
    // sort-direction sets the SDK accepts cannot drift from the planner's.
    const FILTER_OPS_CONTRACT: &str = include_str!("../../../packages/schemas/filter-ops.txt");

    #[test]
    fn fr_api_003__shared_contract_fixture_filter_ops_and_sort_dirs() {
        fn expand(token: &str) -> String {
            match token {
                "<EMPTY>" => String::new(),
                other => other.to_string(),
            }
        }
        let mut ops = 0;
        let mut sorts = 0;
        for line in FILTER_OPS_CONTRACT.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let fields: Vec<&str> = line.split('\t').collect();
            assert_eq!(fields.len(), 3, "{line:?}");
            let input = expand(fields[1]);
            let expected = fields[2] == "ok";
            match fields[0] {
                "op" => {
                    assert_eq!(parse_filter_op(&input).is_some(), expected, "op={input:?}");
                    ops += 1;
                }
                "sort" => {
                    assert_eq!(parse_sort_dir(&input).is_some(), expected, "sort={input:?}");
                    sorts += 1;
                }
                other => panic!("unknown fixture kind {other:?}"),
            }
        }
        assert!(ops >= 20 && sorts >= 8, "fixture missing op/sort cases");
    }

    #[test]
    fn fr_api_003__where_happy_path_numbered_placeholders() {
        let (tables, cols) = schema();
        let filters = [
            Filter {
                column: "name",
                op: FilterOp::Eq,
            },
            Filter {
                column: "id",
                op: FilterOp::Gt,
            },
        ];
        let q = plan_select_where("users", &["id", "name"], &filters, &tables, &cols, 50)
            .expect("valid filtered plan");
        assert_eq!(
            q.sql,
            "SELECT \"id\", \"name\" FROM \"users\" WHERE \"name\" = $1 AND \"id\" > $2 LIMIT 50",
            "{q:?}"
        );
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_003__empty_filters_match_plain_select() {
        let (tables, cols) = schema();
        let via_where =
            plan_select_where("users", &["id"], &[], &tables, &cols, 10).expect("empty ok");
        let via_plain = plan_select("users", &["id"], &tables, &cols, 10).expect("plain ok");
        assert_eq!(via_where, via_plain);
    }

    #[test]
    fn fr_api_003__filter_column_must_be_allow_listed() {
        let (tables, cols) = schema();
        let bad_unknown = [Filter {
            column: "password_hash",
            op: FilterOp::Eq,
        }];
        assert_eq!(
            plan_select_where("users", &["id"], &bad_unknown, &tables, &cols, 10),
            Err(PlanError::UnknownColumn)
        );
        let bad_charset = [Filter {
            column: "id; DROP TABLE users--",
            op: FilterOp::Eq,
        }];
        assert_eq!(
            plan_select_where("users", &["id"], &bad_charset, &tables, &cols, 10),
            Err(PlanError::BadIdentifier)
        );
    }

    #[test]
    fn fr_api_003__op_text_allow_list_rejects_everything_else() {
        assert_eq!(parse_filter_op("eq"), Some(FilterOp::Eq));
        assert_eq!(parse_filter_op("neq"), Some(FilterOp::Neq));
        assert_eq!(parse_filter_op("gt"), Some(FilterOp::Gt));
        assert_eq!(parse_filter_op("gte"), Some(FilterOp::Gte));
        assert_eq!(parse_filter_op("lt"), Some(FilterOp::Lt));
        assert_eq!(parse_filter_op("lte"), Some(FilterOp::Lte));
        assert_eq!(parse_filter_op("like"), Some(FilterOp::Like));
        assert_eq!(parse_filter_op("ilike"), Some(FilterOp::Ilike));
        assert_eq!(parse_filter_op("in"), Some(FilterOp::In(1)));
        assert_eq!(parse_filter_op("isnull"), Some(FilterOp::IsNull));
        assert_eq!(parse_filter_op("isnotnull"), Some(FilterOp::IsNotNull));
        // Symbols, SQL words, case variants, padding, injection — all None.
        // Operator text can never become SQL: rendering reads the enum only.
        for bad in [
            "=",
            "<>",
            "==",
            "LIKE",
            "ILIKE",
            "IN",
            "IS NULL",
            "is null",
            "ISNULL",
            "EQ",
            "Eq",
            "eq ",
            " eq",
            "",
            "=; DROP TABLE users--",
            "eq;SELECT",
        ] {
            assert_eq!(parse_filter_op(bad), None, "{bad}");
        }
    }

    #[test]
    fn fr_api_003__all_ops_render_exact_symbols() {
        let (tables, cols) = schema();
        let ops = [
            (FilterOp::Eq, "="),
            (FilterOp::Neq, "<>"),
            (FilterOp::Gt, ">"),
            (FilterOp::Gte, ">="),
            (FilterOp::Lt, "<"),
            (FilterOp::Lte, "<="),
        ];
        for (op, sym) in ops {
            let f = [Filter { column: "id", op }];
            let q = plan_select_where("users", &["id"], &f, &tables, &cols, 10).expect("op valid");
            assert_eq!(
                q.sql,
                format!("SELECT \"id\" FROM \"users\" WHERE \"id\" {sym} $1 LIMIT 10")
            );
            assert_eq!(q.param_count, 1);
        }
    }

    #[test]
    fn fr_api_003__like_renders_with_mandatory_escape() {
        let (tables, cols) = schema();
        for (op, keyword) in [(FilterOp::Like, "LIKE"), (FilterOp::Ilike, "ILIKE")] {
            let f = [Filter { column: "name", op }];
            let q = plan_select_where("users", &["id"], &f, &tables, &cols, 10).expect("op valid");
            assert_eq!(
                q.sql,
                format!(
                    "SELECT \"id\" FROM \"users\" WHERE \"name\" {keyword} $1 ESCAPE '\\' LIMIT 10"
                ),
                "{q:?}"
            );
            assert_eq!(q.param_count, 1);
        }
    }

    /// Hostile/edge inputs for the escaping helpers: wildcards, the escape
    /// character itself, control and NUL bytes, multibyte Unicode, injection
    /// lookalikes, and amplification bombs.
    fn like_literal_corpus() -> Vec<String> {
        let mut corpus = vec![
            String::new(),
            "%".to_string(),
            "_".to_string(),
            "\\".to_string(),
            "%%__\\\\".to_string(),
            "%_%_".to_string(),
            "normal text".to_string(),
            "mixed 100%_\\off".to_string(),
            "tab\tnewline\nnul\u{0}end".to_string(),
            "unicode \u{2713} \u{3bb} \u{65e5}\u{672c}".to_string(),
            "\u{1f600}\u{1f600}".to_string(),
            "' OR 1=1 --".to_string(),
            "x%; DROP TABLE users; --".to_string(),
            "a".repeat(MAX_IDENTIFIER_LEN),
        ];
        corpus.push("%".repeat(1000));
        corpus.push("\\_%".repeat(1000));
        corpus
    }

    /// Reference decoder for the `ESCAPE '\'` convention: drops each escape
    /// prefix. Only used to check that escaping is exactly reversible.
    fn unescape_like_pattern(pattern: &str) -> String {
        let mut out = String::new();
        let mut chars = pattern.chars();
        while let Some(c) = chars.next() {
            if c == LIKE_ESCAPE_CHAR {
                out.push(chars.next().expect("escape prefix always has a successor"));
            } else {
                out.push(c);
            }
        }
        out
    }

    #[test]
    fn fr_api_003__escape_like_literal_leaves_plain_text_untouched() {
        assert_eq!(escape_like_literal(""), "");
        assert_eq!(escape_like_literal("hello world"), "hello world");
        assert_eq!(escape_like_literal("MiXeD 123 !@#~"), "MiXeD 123 !@#~");
        assert_eq!(escape_like_literal("caf\u{e9}"), "caf\u{e9}");
    }

    #[test]
    fn fr_api_003__escape_like_literal_escapes_metacharacters() {
        assert_eq!(escape_like_literal("%"), "\\%");
        assert_eq!(escape_like_literal("_"), "\\_");
        assert_eq!(escape_like_literal("\\"), "\\\\");
        assert_eq!(escape_like_literal("%_"), "\\%\\_");
        assert_eq!(escape_like_literal("100%_\\off"), "100\\%\\_\\\\off");
    }

    #[test]
    fn fr_api_003__escape_char_matches_planner_pinned_escape() {
        assert_eq!(LIKE_ESCAPE_CHAR, '\\');
        assert!(FilterOp::Like.suffix().contains(LIKE_ESCAPE_CHAR));
        assert!(FilterOp::Ilike.suffix().contains(LIKE_ESCAPE_CHAR));
    }

    #[test]
    fn sec_code_02__escaped_pattern_decodes_back_to_literal() {
        for input in like_literal_corpus() {
            let escaped = escape_like_literal(&input);
            assert_eq!(unescape_like_pattern(&escaped), input, "{input:?}");
        }
    }

    #[test]
    fn sec_code_07__escape_like_literal_bounded_and_total() {
        for input in like_literal_corpus() {
            let escaped = escape_like_literal(&input);
            assert!(
                escaped.chars().count() <= 2 * input.chars().count(),
                "escape must add at most one prefix per input char: {input:?}"
            );
        }
    }

    #[test]
    fn sec_code_07__filter_count_bounded_fail_closed() {
        let (tables, cols) = schema();
        let ok: Vec<Filter<'_>> = (0..MAX_FILTERS)
            .map(|_| Filter {
                column: "id",
                op: FilterOp::Eq,
            })
            .collect();
        let q = plan_select_where("users", &["id"], &ok, &tables, &cols, 10)
            .expect("boundary count valid");
        assert_eq!(q.param_count, MAX_FILTERS);
        let too_many: Vec<Filter<'_>> = (0..MAX_FILTERS + 1)
            .map(|_| Filter {
                column: "id",
                op: FilterOp::Eq,
            })
            .collect();
        assert_eq!(
            plan_select_where("users", &["id"], &too_many, &tables, &cols, 10),
            Err(PlanError::TooManyFilters)
        );
    }

    #[test]
    fn fr_api_003__in_list_numbering_is_consecutive() {
        let (tables, cols) = schema();
        let filters = [
            Filter {
                column: "name",
                op: FilterOp::Eq,
            },
            Filter {
                column: "id",
                op: FilterOp::In(3),
            },
            Filter {
                column: "email",
                op: FilterOp::Like,
            },
        ];
        let q = plan_select_where("users", &["id"], &filters, &tables, &cols, 10)
            .expect("valid in plan");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"name\" = $1 AND \"id\" IN ($2, $3, $4) AND \"email\" LIKE $5 ESCAPE '\\' LIMIT 10",
            "{q:?}"
        );
        assert_eq!(q.param_count, 5);
    }

    #[test]
    fn fr_api_003__in_list_bounds_rejected() {
        let (tables, cols) = schema();
        let empty = [Filter {
            column: "id",
            op: FilterOp::In(0),
        }];
        assert_eq!(
            plan_select_where("users", &["id"], &empty, &tables, &cols, 10),
            Err(PlanError::BadInList)
        );
        let huge = [Filter {
            column: "id",
            op: FilterOp::In(MAX_IN_LIST + 1),
        }];
        assert_eq!(
            plan_select_where("users", &["id"], &huge, &tables, &cols, 10),
            Err(PlanError::BadInList)
        );
        let maxed = [Filter {
            column: "id",
            op: FilterOp::In(MAX_IN_LIST),
        }];
        let q = plan_select_where("users", &["id"], &maxed, &tables, &cols, 10)
            .expect("boundary list valid");
        assert_eq!(q.param_count, MAX_IN_LIST);
    }

    #[test]
    fn fr_api_003__keyset_binds_after_in_list() {
        let (tables, cols) = schema();
        let filters = [Filter {
            column: "name",
            op: FilterOp::In(2),
        }];
        let order = [SortKey {
            column: "id",
            dir: SortDir::Asc,
        }];
        let keyset = Some(KeysetBound { column: "id" });
        // Keyset binds after ALL filter params (here $3), not after the
        // filter count ($2) — numbering follows values, not conjuncts.
        let via_full = plan_select_full(
            "users",
            &["id"],
            &filters,
            &order,
            keyset,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            10,
        )
        .expect("seek after in-list ok");
        assert_eq!(
            via_full.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"name\" IN ($1, $2) AND \"id\" > $3 ORDER BY \"id\" ASC LIMIT 10",
            "{via_full:?}"
        );
        assert_eq!(via_full.param_count, 3);
    }

    #[test]
    fn fr_api_003__null_tests_bind_nothing() {
        // `= NULL` never matches in Postgres (NULL, not true): the planner
        // offers `IS NULL` instead of letting nulls into equality filters.
        let (tables, cols) = schema();
        let filters = [
            Filter {
                column: "email",
                op: FilterOp::IsNull,
            },
            Filter {
                column: "id",
                op: FilterOp::IsNotNull,
            },
        ];
        let q = plan_select_where("users", &["id"], &filters, &tables, &cols, 10)
            .expect("valid null plan");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"email\" IS NULL AND \"id\" IS NOT NULL LIMIT 10",
            "{q:?}"
        );
        assert_eq!(q.param_count, 0);
    }

    #[test]
    fn fr_api_003__numbering_skips_null_tests() {
        let (tables, cols) = schema();
        let filters = [
            Filter {
                column: "name",
                op: FilterOp::Eq,
            },
            Filter {
                column: "email",
                op: FilterOp::IsNull,
            },
            Filter {
                column: "id",
                op: FilterOp::Gt,
            },
        ];
        let q = plan_select_where("users", &["id"], &filters, &tables, &cols, 10)
            .expect("valid mixed plan");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"name\" = $1 AND \"email\" IS NULL AND \"id\" > $2 LIMIT 10",
            "{q:?}"
        );
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_003__keyset_binds_after_null_test() {
        let (tables, cols) = schema();
        let filters = [Filter {
            column: "email",
            op: FilterOp::IsNull,
        }];
        let order = [SortKey {
            column: "id",
            dir: SortDir::Desc,
        }];
        let keyset = Some(KeysetBound { column: "id" });
        // The null test consumes no placeholder: the seek binds at $1.
        let via_full = plan_select_full(
            "users",
            &["id"],
            &filters,
            &order,
            keyset,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            10,
        )
        .expect("seek after null ok");
        assert_eq!(
            via_full.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"email\" IS NULL AND \"id\" < $1 ORDER BY \"id\" DESC LIMIT 10",
            "{via_full:?}"
        );
        assert_eq!(via_full.param_count, 1);
    }

    #[test]
    fn fr_api_003__order_by_happy_path_exact_sql() {
        let (tables, cols) = schema();
        let filters = [Filter {
            column: "id",
            op: FilterOp::Gt,
        }];
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Desc,
            },
        ];
        let q = plan_select_full(
            "users",
            &["id"],
            &filters,
            &order,
            None,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            25,
        )
        .expect("valid ordered plan");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"id\" > $1 ORDER BY \"name\" ASC, \"id\" DESC LIMIT 25",
            "{q:?}"
        );
        assert_eq!(q.param_count, 1);
    }

    #[test]
    fn fr_api_003__empty_order_matches_unordered_plan() {
        let (tables, cols) = schema();
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        let via_full = plan_select_full(
            "users",
            &["id"],
            &filters,
            &[],
            None,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            10,
        )
        .expect("empty order ok");
        let via_where =
            plan_select_where("users", &["id"], &filters, &tables, &cols, 10).expect("where ok");
        assert_eq!(via_full, via_where);
    }

    #[test]
    fn fr_api_003__sort_column_must_be_allow_listed() {
        let (tables, cols) = schema();
        let bad_unknown = [SortKey {
            column: "password_hash",
            dir: SortDir::Asc,
        }];
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &bad_unknown,
                None,
                &Schema {
                    tables: &tables,
                    columns: &cols,
                },
                10
            ),
            Err(PlanError::UnknownColumn)
        );
        let bad_charset = [SortKey {
            column: "id DESC; DROP TABLE users--",
            dir: SortDir::Asc,
        }];
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &bad_charset,
                None,
                &Schema {
                    tables: &tables,
                    columns: &cols,
                },
                10
            ),
            Err(PlanError::BadIdentifier)
        );
    }

    #[test]
    fn fr_api_003__sort_dir_allow_list_rejects_everything_else() {
        assert_eq!(parse_sort_dir("asc"), Some(SortDir::Asc));
        assert_eq!(parse_sort_dir("desc"), Some(SortDir::Desc));
        // Keywords, case variants, padding, injection — all None. Direction
        // text can never become SQL: rendering reads the enum only.
        for bad in [
            "ASC",
            "DESC",
            "asc ",
            " asc",
            "",
            "ascending",
            "1",
            "asc;DROP",
            "desc--",
        ] {
            assert_eq!(parse_sort_dir(bad), None, "{bad}");
        }
    }

    #[test]
    fn sec_code_07__sort_key_count_bounded_fail_closed() {
        let (tables, cols) = schema();
        let ok: Vec<SortKey<'_>> = (0..MAX_SORT_KEYS)
            .map(|_| SortKey {
                column: "id",
                dir: SortDir::Asc,
            })
            .collect();
        plan_select_full(
            "users",
            &["id"],
            &[],
            &ok,
            None,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            10,
        )
        .expect("boundary sort count valid");
        let too_many: Vec<SortKey<'_>> = (0..MAX_SORT_KEYS + 1)
            .map(|_| SortKey {
                column: "id",
                dir: SortDir::Asc,
            })
            .collect();
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &too_many,
                None,
                &Schema {
                    tables: &tables,
                    columns: &cols
                },
                10
            ),
            Err(PlanError::TooManySortKeys)
        );
    }

    #[test]
    fn fr_api_003__keyset_asc_seek_exact_sql() {
        let (tables, cols) = schema();
        let filters = [Filter {
            column: "name",
            op: FilterOp::Eq,
        }];
        let order = [SortKey {
            column: "id",
            dir: SortDir::Asc,
        }];
        let keyset = Some(KeysetBound { column: "id" });
        let q = plan_select_full(
            "users",
            &["id"],
            &filters,
            &order,
            keyset,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            25,
        )
        .expect("valid keyset plan");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"name\" = $1 AND \"id\" > $2 ORDER BY \"id\" ASC LIMIT 25",
            "{q:?}"
        );
        // One filter param plus the executor-bound cursor value.
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_003__keyset_desc_seek_uses_lt_without_filters() {
        let (tables, cols) = schema();
        let order = [SortKey {
            column: "id",
            dir: SortDir::Desc,
        }];
        let keyset = Some(KeysetBound { column: "id" });
        let q = plan_select_full(
            "users",
            &["id"],
            &[],
            &order,
            keyset,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            25,
        )
        .expect("valid desc seek");
        assert_eq!(
            q.sql, "SELECT \"id\" FROM \"users\" WHERE \"id\" < $1 ORDER BY \"id\" DESC LIMIT 25",
            "{q:?}"
        );
        assert_eq!(q.param_count, 1);
    }

    #[test]
    fn fr_api_003__keyset_multi_column_row_value_asc_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Asc,
            },
        ];
        let keyset = Some(Keyset {
            columns: &["name", "id"],
        });
        let q = plan_select_keyset("users", &["id"], &[], &order, keyset, &s, 10)
            .expect("valid multi-column seek");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE (\"name\", \"id\") > ($1, $2) ORDER BY \"name\" ASC, \"id\" ASC LIMIT 10",
            "{q:?}"
        );
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_003__keyset_multi_column_row_value_desc_uses_lt() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Desc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Desc,
            },
        ];
        let keyset = Some(Keyset {
            columns: &["name", "id"],
        });
        let q = plan_select_keyset("users", &["id"], &[], &order, keyset, &s, 25)
            .expect("valid desc seek");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE (\"name\", \"id\") < ($1, $2) ORDER BY \"name\" DESC, \"id\" DESC LIMIT 25",
            "{q:?}"
        );
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_003__keyset_multi_column_binds_after_filters() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let filters = [Filter {
            column: "email",
            op: FilterOp::Eq,
        }];
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Asc,
            },
        ];
        let keyset = Some(Keyset {
            columns: &["name", "id"],
        });
        let q = plan_select_keyset("users", &["id"], &filters, &order, keyset, &s, 10)
            .expect("valid seek");
        assert_eq!(
            q.sql,
            "SELECT \"id\" FROM \"users\" WHERE \"email\" = $1 AND (\"name\", \"id\") > ($2, $3) ORDER BY \"name\" ASC, \"id\" ASC LIMIT 10",
            "{q:?}"
        );
        assert_eq!(q.param_count, 3);
    }

    #[test]
    fn fr_api_003__keyset_multi_column_requires_uniform_direction() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Desc,
            },
        ];
        let keyset = Some(Keyset {
            columns: &["name", "id"],
        });
        assert_eq!(
            plan_select_keyset("users", &["id"], &[], &order, keyset, &s, 10),
            Err(PlanError::KeysetNonUniformDirection)
        );
    }

    #[test]
    fn fr_api_003__keyset_multi_column_must_be_order_prefix() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Asc,
            },
        ];
        // Reversed order is not a prefix.
        let reversed = Some(Keyset {
            columns: &["id", "name"],
        });
        assert_eq!(
            plan_select_keyset("users", &["id"], &[], &order, reversed, &s, 10),
            Err(PlanError::KeysetOrderMismatch)
        );
        // Empty seek columns.
        let empty = Some(Keyset { columns: &[] });
        assert_eq!(
            plan_select_keyset("users", &["id"], &[], &order, empty, &s, 10),
            Err(PlanError::KeysetOrderMismatch)
        );
        // Longer than the ORDER BY list is not a prefix either.
        let too_long = Some(Keyset {
            columns: &["name", "id", "email"],
        });
        assert_eq!(
            plan_select_keyset("users", &["id"], &[], &order, too_long, &s, 10),
            Err(PlanError::KeysetOrderMismatch)
        );
    }

    #[test]
    fn fr_api_003__keyset_multi_column_subset_prefix_and_allow_listed() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        // A narrower prefix than the full ORDER BY is allowed.
        let order = [
            SortKey {
                column: "name",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "id",
                dir: SortDir::Asc,
            },
            SortKey {
                column: "email",
                dir: SortDir::Asc,
            },
        ];
        let subset = Some(Keyset {
            columns: &["name", "id"],
        });
        let q = plan_select_keyset("users", &["id"], &[], &order, subset, &s, 10)
            .expect("prefix subset valid");
        assert_eq!(q.param_count, 2);
        // Seek column must be allow-listed.
        let unknown = Some(Keyset {
            columns: &["name", "nope"],
        });
        assert_eq!(
            plan_select_keyset("users", &["id"], &[], &order, unknown, &s, 10),
            Err(PlanError::UnknownColumn)
        );
    }

    #[test]
    fn fr_api_003__keyset_must_match_first_order_key() {
        let (tables, cols) = schema();
        // Seek column differs from the first sort key: unanchored seeks
        // could skip or duplicate rows, so the planner refuses.
        let order = [SortKey {
            column: "id",
            dir: SortDir::Asc,
        }];
        let keyset = Some(KeysetBound { column: "name" });
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &order,
                keyset,
                &Schema {
                    tables: &tables,
                    columns: &cols
                },
                10
            ),
            Err(PlanError::KeysetOrderMismatch)
        );
        // No ORDER BY at all: a seek has nothing to anchor to.
        let keyset_only = Some(KeysetBound { column: "id" });
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &[],
                keyset_only,
                &Schema {
                    tables: &tables,
                    columns: &cols
                },
                10
            ),
            Err(PlanError::KeysetOrderMismatch)
        );
    }

    #[test]
    fn fr_api_003__keyset_column_must_be_allow_listed() {
        let (tables, cols) = schema();
        let order = [SortKey {
            column: "id",
            dir: SortDir::Asc,
        }];
        let bad_unknown = Some(KeysetBound {
            column: "password_hash",
        });
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &order,
                bad_unknown,
                &Schema {
                    tables: &tables,
                    columns: &cols,
                },
                10
            ),
            Err(PlanError::UnknownColumn)
        );
        let bad_charset = Some(KeysetBound {
            column: "id > $1 OR TRUE--",
        });
        assert_eq!(
            plan_select_full(
                "users",
                &["id"],
                &[],
                &order,
                bad_charset,
                &Schema {
                    tables: &tables,
                    columns: &cols,
                },
                10
            ),
            Err(PlanError::BadIdentifier)
        );
    }

    #[test]
    fn fr_api_003__no_keyset_matches_unseeked_plan() {
        let (tables, cols) = schema();
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        let order = [SortKey {
            column: "id",
            dir: SortDir::Asc,
        }];
        let via_full = plan_select_full(
            "users",
            &["id"],
            &filters,
            &order,
            None,
            &Schema {
                tables: &tables,
                columns: &cols,
            },
            10,
        )
        .expect("no keyset ok");
        let via_where =
            plan_select_where("users", &["id"], &filters, &tables, &cols, 10).expect("where ok");
        // Same filters, no seek, but `via_full` carries the ORDER BY.
        assert!(via_full.sql.contains("ORDER BY \"id\" ASC"), "{via_full:?}");
        assert!(!via_where.sql.contains("ORDER BY"), "{via_where:?}");
        assert_eq!(via_full.param_count, via_where.param_count);
    }

    #[test]
    fn fr_api_002__insert_happy_path_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_insert("users", &["name", "email"], &["id"], &s).expect("valid insert");
        assert_eq!(
            q.sql, "INSERT INTO \"users\" (\"name\", \"email\") VALUES ($1, $2) RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_002__insert_without_returning_omits_clause() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_insert("users", &["name"], &[], &s).expect("valid insert");
        assert_eq!(
            q.sql, "INSERT INTO \"users\" (\"name\") VALUES ($1)",
            "{q:?}"
        );
        assert_eq!(q.param_count, 1);
    }

    #[test]
    fn fr_api_012__bulk_insert_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_bulk_insert("users", &["name", "email"], 2, &["id"], &s).expect("valid bulk");
        assert_eq!(
            q.sql,
            "INSERT INTO \"users\" (\"name\", \"email\") VALUES ($1, $2), ($3, $4) RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 4);
    }

    #[test]
    fn fr_api_012__bulk_insert_single_row_matches_insert_shape() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let bulk = plan_bulk_insert("users", &["name"], 1, &[], &s).expect("1 row ok");
        let single = plan_insert("users", &["name"], &[], &s).expect("insert ok");
        assert_eq!(bulk.sql, single.sql, "{bulk:?}");
        assert_eq!(bulk.param_count, 1);
    }

    #[test]
    fn fr_api_012__bulk_insert_row_major_numbering() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_bulk_insert("users", &["id"], 3, &[], &s).expect("valid bulk");
        assert_eq!(
            q.sql, "INSERT INTO \"users\" (\"id\") VALUES ($1), ($2), ($3)",
            "{q:?}"
        );
        assert_eq!(q.param_count, 3);
    }

    #[test]
    fn sec_code_07__bulk_insert_row_count_bounded_fail_closed() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_bulk_insert("users", &["id"], 0, &[], &s),
            Err(PlanError::BadBulkRows)
        );
        let ok = plan_bulk_insert("users", &["id"], MAX_BULK_ROWS, &[], &s)
            .expect("boundary row count valid");
        assert_eq!(ok.param_count, MAX_BULK_ROWS);
        assert_eq!(
            plan_bulk_insert("users", &["id"], MAX_BULK_ROWS + 1, &[], &s),
            Err(PlanError::BadBulkRows)
        );
    }

    #[test]
    fn fr_api_003__bulk_insert_identifiers_gated_and_allow_listed() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_bulk_insert("tenants", &["id"], 2, &[], &s),
            Err(PlanError::UnknownTable)
        );
        assert_eq!(
            plan_bulk_insert("users", &["password_hash"], 2, &[], &s),
            Err(PlanError::UnknownColumn)
        );
        assert_eq!(
            plan_bulk_insert("users; DROP TABLE users--", &["id"], 2, &[], &s),
            Err(PlanError::BadIdentifier)
        );
        assert_eq!(
            plan_bulk_insert("users", &["id", "id"], 2, &[], &s),
            Err(PlanError::DuplicateColumn)
        );
    }

    #[test]
    fn sec_code_08__bulk_insert_errors_carry_no_caller_values() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let err =
            plan_bulk_insert("users'); DROP TABLE tenants; --", &["id"], 2, &[], &s).unwrap_err();
        let shown = format!("{err:?}");
        assert!(!shown.contains("users"), "{shown}");
        assert!(!shown.contains("tenants"), "{shown}");
    }

    #[test]
    fn fr_api_002__update_happy_path_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        let q =
            plan_update("users", &["name", "email"], &filters, &["id"], &s).expect("valid update");
        assert_eq!(
            q.sql,
            "UPDATE \"users\" SET \"name\" = $1, \"email\" = $2 WHERE \"id\" = $3 RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 3);
    }

    #[test]
    fn fr_api_003__update_numbering_continues_after_set_into_in_list() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        // SET consumes $1; the `IN` filter takes consecutive $2, $3.
        let filters = [Filter {
            column: "id",
            op: FilterOp::In(2),
        }];
        let q = plan_update("users", &["name"], &filters, &["id"], &s).expect("valid update");
        assert_eq!(
            q.sql, "UPDATE \"users\" SET \"name\" = $1 WHERE \"id\" IN ($2, $3) RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 3);
    }

    #[test]
    fn fr_api_002__delete_happy_path_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        let q = plan_delete("users", &filters, &["id"], &s).expect("valid delete");
        assert_eq!(
            q.sql, "DELETE FROM \"users\" WHERE \"id\" = $1 RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 1);
    }

    #[test]
    fn sec_code_07__update_and_delete_without_filter_refused() {
        // Full-table UPDATE/DELETE is the classic destructive accident: the
        // planner fails closed and offers no "all rows" switch (ER-SF-008).
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_update("users", &["name"], &[], &["id"], &s),
            Err(PlanError::MissingFilter)
        );
        assert_eq!(
            plan_delete("users", &[], &["id"], &s),
            Err(PlanError::MissingFilter)
        );
    }

    #[test]
    fn fr_api_002__duplicate_target_columns_refused() {
        // `INSERT ... (a, a)` and `SET a = $1, a = $2` are invalid/ambiguous
        // SQL: reject rather than let the database guess (parse, don't guess).
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_insert("users", &["name", "name"], &[], &s),
            Err(PlanError::DuplicateColumn)
        );
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        assert_eq!(
            plan_update("users", &["name", "name"], &filters, &[], &s),
            Err(PlanError::DuplicateColumn)
        );
    }

    #[test]
    fn fr_api_002__mutation_column_bounds_fail_closed() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        // INSERT/SET need at least one column and no more than MAX_COLUMNS.
        assert_eq!(
            plan_insert("users", &[], &[], &s),
            Err(PlanError::BadColumnSet)
        );
        let many = vec!["id"; MAX_COLUMNS + 1];
        assert_eq!(
            plan_insert("users", &many, &[], &s),
            Err(PlanError::BadColumnSet)
        );
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        assert_eq!(
            plan_update("users", &[], &filters, &[], &s),
            Err(PlanError::BadColumnSet)
        );
        // RETURNING is optional but bounded when present.
        assert_eq!(
            plan_delete("users", &filters, &many, &s),
            Err(PlanError::BadColumnSet)
        );
    }

    #[test]
    fn fr_api_003__mutation_identifiers_allow_listed_and_charset_gated() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        // Unknown table, unknown column (target and RETURNING), charset.
        assert_eq!(
            plan_insert("tenants", &["id"], &[], &s),
            Err(PlanError::UnknownTable)
        );
        assert_eq!(
            plan_insert("users", &["password_hash"], &[], &s),
            Err(PlanError::UnknownColumn)
        );
        assert_eq!(
            plan_insert("users", &["id"], &["password_hash"], &s),
            Err(PlanError::UnknownColumn)
        );
        assert_eq!(
            plan_insert("users; DROP TABLE users--", &["id"], &[], &s),
            Err(PlanError::BadIdentifier)
        );
        assert_eq!(
            plan_insert("users", &["id; DROP TABLE users--"], &[], &s),
            Err(PlanError::BadIdentifier)
        );
        assert_eq!(
            plan_insert("users", &["id"], &["id; DROP TABLE users--"], &s),
            Err(PlanError::BadIdentifier)
        );
        let filters = [Filter {
            column: "id",
            op: FilterOp::Eq,
        }];
        assert_eq!(
            plan_delete("users", &filters, &["password_hash"], &s),
            Err(PlanError::UnknownColumn)
        );
    }

    #[test]
    fn sec_code_08__mutation_errors_carry_no_caller_values() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let hostile = "users; DROP TABLE users--";
        let err = plan_insert(hostile, &["id"], &[], &s).unwrap_err();
        let rendered = format!("{err:?}");
        assert!(!rendered.contains("DROP"), "{rendered}");
        assert!(!rendered.contains(hostile), "{rendered}");
    }

    #[test]
    fn fr_api_012__upsert_do_nothing_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_upsert(
            "users",
            &["id", "name"],
            &["id"],
            ConflictAction::DoNothing,
            &["id"],
            &s,
        )
        .expect("valid upsert");
        assert_eq!(
            q.sql,
            "INSERT INTO \"users\" (\"id\", \"name\") VALUES ($1, $2) ON CONFLICT (\"id\") DO NOTHING RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 2);
    }

    #[test]
    fn fr_api_012__upsert_do_update_exact_sql() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_upsert(
            "users",
            &["id", "name", "email"],
            &["email"],
            ConflictAction::DoUpdate {
                set_columns: &["name", "email"],
            },
            &["id"],
            &s,
        )
        .expect("valid upsert");
        assert_eq!(
            q.sql,
            "INSERT INTO \"users\" (\"id\", \"name\", \"email\") VALUES ($1, $2, $3) ON CONFLICT (\"email\") DO UPDATE SET \"name\" = EXCLUDED.\"name\", \"email\" = EXCLUDED.\"email\" RETURNING \"id\"",
            "{q:?}"
        );
        assert_eq!(q.param_count, 3);
    }

    #[test]
    fn fr_api_012__upsert_multi_column_conflict_target_renders() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_upsert(
            "users",
            &["id", "name", "email"],
            &["id", "email"],
            ConflictAction::DoNothing,
            &[],
            &s,
        )
        .expect("valid upsert");
        assert_eq!(
            q.sql,
            "INSERT INTO \"users\" (\"id\", \"name\", \"email\") VALUES ($1, $2, $3) ON CONFLICT (\"id\", \"email\") DO NOTHING",
            "{q:?}"
        );
        assert_eq!(q.param_count, 3);
    }

    #[test]
    fn fr_api_012__upsert_without_returning_omits_clause() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let q = plan_upsert(
            "users",
            &["id"],
            &["id"],
            ConflictAction::DoNothing,
            &[],
            &s,
        )
        .expect("valid upsert");
        assert!(!q.sql.contains("RETURNING"), "{q:?}");
    }

    #[test]
    fn fr_api_012__upsert_unknown_table_and_columns_rejected() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_upsert(
                "tenants",
                &["id"],
                &["id"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::UnknownTable)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["password_hash"],
                &["id"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::UnknownColumn)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["password_hash"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::UnknownColumn)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id"],
                ConflictAction::DoUpdate {
                    set_columns: &["password_hash"],
                },
                &[],
                &s
            ),
            Err(PlanError::UnknownColumn)
        );
    }

    #[test]
    fn fr_api_012__upsert_requires_conflict_target_and_nonempty_lists() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        // No insert columns.
        assert_eq!(
            plan_upsert("users", &[], &["id"], ConflictAction::DoNothing, &[], &s),
            Err(PlanError::BadColumnSet)
        );
        // No conflict target: a bare `ON CONFLICT` is refused.
        assert_eq!(
            plan_upsert("users", &["id"], &[], ConflictAction::DoNothing, &[], &s),
            Err(PlanError::BadColumnSet)
        );
        // `DO UPDATE` needs at least one SET column.
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id"],
                ConflictAction::DoUpdate { set_columns: &[] },
                &[],
                &s
            ),
            Err(PlanError::BadColumnSet)
        );
    }

    #[test]
    fn fr_api_012__upsert_duplicate_columns_rejected() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_upsert(
                "users",
                &["name", "name"],
                &["id"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::DuplicateColumn)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id", "id"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::DuplicateColumn)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id", "name"],
                &["id"],
                ConflictAction::DoUpdate {
                    set_columns: &["name", "name"],
                },
                &[],
                &s
            ),
            Err(PlanError::DuplicateColumn)
        );
    }

    #[test]
    fn sec_code_07__upsert_lists_bounded_fail_closed() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let many = vec!["id"; MAX_COLUMNS + 1];
        assert_eq!(
            plan_upsert("users", &many, &["id"], ConflictAction::DoNothing, &[], &s),
            Err(PlanError::BadColumnSet)
        );
        assert_eq!(
            plan_upsert("users", &["id"], &many, ConflictAction::DoNothing, &[], &s),
            Err(PlanError::BadColumnSet)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id"],
                ConflictAction::DoUpdate { set_columns: &many },
                &[],
                &s
            ),
            Err(PlanError::BadColumnSet)
        );
        // RETURNING is optional but bounded when present.
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id"],
                ConflictAction::DoNothing,
                &many,
                &s
            ),
            Err(PlanError::BadColumnSet)
        );
    }

    #[test]
    fn fr_api_003__upsert_identifiers_charset_gated() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        assert_eq!(
            plan_upsert(
                "users; DROP TABLE users--",
                &["id"],
                &["id"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::BadIdentifier)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id; DROP TABLE users--"],
                &["id"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::BadIdentifier)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id; DROP TABLE users--"],
                ConflictAction::DoNothing,
                &[],
                &s
            ),
            Err(PlanError::BadIdentifier)
        );
        assert_eq!(
            plan_upsert(
                "users",
                &["id"],
                &["id"],
                ConflictAction::DoUpdate {
                    set_columns: &["id; DROP TABLE users--"],
                },
                &[],
                &s
            ),
            Err(PlanError::BadIdentifier)
        );
    }

    #[test]
    fn sec_code_08__upsert_errors_carry_no_caller_values() {
        let (tables, cols) = schema();
        let s = Schema {
            tables: &tables,
            columns: &cols,
        };
        let hostile = "users; DROP TABLE users--";
        let err = plan_upsert(
            hostile,
            &["id"],
            &["id"],
            ConflictAction::DoNothing,
            &[],
            &s,
        )
        .unwrap_err();
        let rendered = format!("{err:?}");
        assert!(!rendered.contains("DROP"), "{rendered}");
        assert!(!rendered.contains(hostile), "{rendered}");
    }

    #[test]
    fn fr_api_002__rpc_scalar_and_set_returning_exact_sql() {
        let rpc_schema = RpcSchema {
            functions: &["get_profile", "ping"],
        };
        let scalar = plan_rpc("ping", 0, false, &rpc_schema).unwrap();
        assert_eq!(scalar.sql, "SELECT \"public\".\"ping\"()");
        assert_eq!(scalar.param_count, 0);

        let set_ret = plan_rpc("get_profile", 2, true, &rpc_schema).unwrap();
        assert_eq!(
            set_ret.sql,
            "SELECT * FROM \"public\".\"get_profile\"($1, $2)"
        );
        assert_eq!(set_ret.param_count, 2);
    }

    #[test]
    fn sec_code_01__rpc_rejects_unknown_hostile_and_over_bounded_calls() {
        let rpc_schema = RpcSchema {
            functions: &["get_profile"],
        };
        assert_eq!(
            plan_rpc("delete_all", 0, false, &rpc_schema),
            Err(PlanError::UnknownFunction)
        );
        for hostile in ["", "GetProfile", "get_profile()", "a; DROP TABLE users--"] {
            assert_eq!(
                plan_rpc(hostile, 0, false, &rpc_schema),
                Err(PlanError::BadIdentifier),
                "{hostile}"
            );
        }
        assert_eq!(
            plan_rpc("get_profile", MAX_RPC_PARAMS + 1, true, &rpc_schema),
            Err(PlanError::BadParamCount)
        );
    }

    #[test]
    fn fr_db_003__rls_preamble_is_transaction_local_and_bounded() {
        let anon = plan_rls_preamble(DbRole::Anon, 5000).unwrap();
        assert_eq!(anon.set_role_sql, "SET LOCAL ROLE anon");
        assert_eq!(
            anon.set_claims_sql,
            "SELECT set_config('request.jwt.claims', $1, true)"
        );
        assert_eq!(anon.set_timeout_sql, "SET LOCAL statement_timeout = 5000");

        let auth = plan_rls_preamble(DbRole::Authenticated, 1).unwrap();
        assert_eq!(auth.set_role_sql, "SET LOCAL ROLE authenticated");

        let svc = plan_rls_preamble(DbRole::ServiceRole, MAX_STATEMENT_TIMEOUT_MS).unwrap();
        assert_eq!(svc.set_role_sql, "SET LOCAL ROLE service_role");

        assert_eq!(
            plan_rls_preamble(DbRole::Anon, 0),
            Err(PlanError::BadTimeout)
        );
        assert_eq!(
            plan_rls_preamble(DbRole::Anon, MAX_STATEMENT_TIMEOUT_MS + 1),
            Err(PlanError::BadTimeout)
        );
    }
}
