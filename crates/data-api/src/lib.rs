#![forbid(unsafe_code)]
//! Data API planner stub — P1-E03-T02 (FR-API-002/003, FR-DB-002/003 partial).
//!
//! Pure one-statement `SELECT` planner. Security contract (SEC-CODE-01/02,
//! SEC-TEN-05 groundwork):
//! - identifiers (table, columns) come from the caller's schema snapshot and
//!   must additionally pass the charset gate — never from raw user text;
//! - filter **values** are never rendered into SQL (filters bind by
//!   position: each conjunct consumes one `$n` placeholder; values stay with
//!   the caller and are bound by the executor);
//! - exactly one statement is ever produced (no `;`, no stacked queries);
//! - everything is bounded (identifier length, column count, filter count,
//!   sort-key count, row limit).
//!
//! Deferred (same task, later slices): literal-match escaping helpers +
//! fuzz corpus, multi-column keysets (row-value syntax), execution via
//! pooler with `SET LOCAL ROLE` + statement timeout, HTTP wiring, RLS
//! allow/deny tests against real Postgres. No DB, no network, no auth
//! decisions here — and no new dependencies (std-only, SEC-SC-01).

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
    /// was planned, or the seek column differs from the first sort key.
    /// An unanchored seek could silently skip or duplicate rows, so the
    /// planner fails closed instead of guessing.
    KeysetOrderMismatch,
    /// Limit outside `1..=[MAX_LIMIT]`.
    BadLimit,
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

/// Sort direction (CODING_STANDARDS.md §5: sorting with allow-listed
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

/// Single-column keyset seek (ARCHITECTURE.md §9: keyset cursors).
/// Carries the seek **column** only — the last-seen **value** stays with the
/// caller and is bound by the executor to the next `$n` after the filters,
/// so hostile cursor values cannot reach SQL. Multi-column seeks (row-value
/// syntax) are a later slice; a single ordered unique-ish column covers the
/// v1 pagination path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeysetBound<'a> {
    pub column: &'a str,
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
/// Keyset rules (`keyset`, [`KeysetBound`]):
/// - `None` plans the first page; `Some` seeks past the executor-bound
///   value using the first sort key's direction (`ASC` → `>`, `DESC` → `<`);
/// - the seek column must pass [`check_column`] AND equal the first sort
///   key's column, otherwise [`PlanError::KeysetOrderMismatch`];
/// - the seek consumes placeholder `$k+1` after the `k` filters, so
///   `param_count` is `filters.len() + 1` when seeking.
pub fn plan_select_full(
    table: &str,
    columns: &[&str],
    filters: &[Filter<'_>],
    order: &[SortKey<'_>],
    keyset: Option<KeysetBound<'_>>,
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
    if filters.len() > MAX_FILTERS {
        return Err(PlanError::TooManyFilters);
    }
    for f in filters {
        check_column(f.column, schema.columns)?;
        // Arity lives on the operator: only `IN` carries a count, and it
        // must be a real list (empty lists match nothing-or-everything by
        // dialect — refused outright instead of guessed).
        if let FilterOp::In(count) = f.op {
            if count == 0 || count > MAX_IN_LIST {
                return Err(PlanError::BadInList);
            }
        }
    }
    if order.len() > MAX_SORT_KEYS {
        return Err(PlanError::TooManySortKeys);
    }
    for s in order {
        check_column(s.column, schema.columns)?;
    }
    // Keyset coupling: the seek is only meaningful anchored to the first
    // sort key. Anything else fails closed (no silent row skipping).
    if let Some(bound) = keyset {
        check_column(bound.column, schema.columns)?;
        match order.first() {
            Some(first) if first.column == bound.column => {}
            _ => return Err(PlanError::KeysetOrderMismatch),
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
        // Running placeholder counter: single-value ops consume one,
        // `IN` lists consume their whole count consecutively.
        let mut next_param = 1usize;
        for (i, f) in filters.iter().enumerate() {
            if i > 0 {
                sql.push_str(" AND ");
            }
            sql.push('"');
            sql.push_str(f.column);
            sql.push_str("\" ");
            sql.push_str(f.op.sql());
            if let FilterOp::In(count) = f.op {
                sql.push_str(" (");
                for k in 0..count {
                    if k > 0 {
                        sql.push_str(", ");
                    }
                    sql.push('$');
                    sql.push_str(&(next_param + k).to_string());
                }
                sql.push(')');
                next_param += count;
            } else if matches!(f.op, FilterOp::IsNull | FilterOp::IsNotNull) {
                // Null tests bind nothing: no placeholder, no param.
            } else {
                sql.push_str(" $");
                sql.push_str(&next_param.to_string());
                sql.push_str(f.op.suffix());
                next_param += 1;
            }
        }
    }
    // Total filter params (keyset seeks bind right after them).
    let filter_params: usize = filters
        .iter()
        .map(|f| match f.op {
            FilterOp::In(count) => count,
            FilterOp::IsNull | FilterOp::IsNotNull => 0,
            _ => 1,
        })
        .sum();
    if let Some(bound) = keyset {
        // First sort key exists here (coupling checked above): its direction
        // picks the seek operator. The value binds to the next placeholder.
        let first = order.first().expect("keyset implies order");
        let seek_op = match first.dir {
            SortDir::Asc => ">",
            SortDir::Desc => "<",
        };
        if filters.is_empty() {
            sql.push_str(" WHERE ");
        } else {
            sql.push_str(" AND ");
        }
        sql.push('"');
        sql.push_str(bound.column);
        sql.push_str("\" ");
        sql.push_str(seek_op);
        sql.push_str(" $");
        sql.push_str(&(filter_params + 1).to_string());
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
        param_count: filter_params + usize::from(keyset.is_some()),
    })
}

#[cfg(test)]
#[allow(non_snake_case)] // TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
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
}
