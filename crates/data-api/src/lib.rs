#![forbid(unsafe_code)]
//! Data API planner stub — P1-E03-T02 (FR-API-002/003, FR-DB-002/003 partial).
//!
//! Pure one-statement `SELECT` planner. Security contract (SEC-CODE-01/02,
//! SEC-TEN-05 groundwork):
//! - identifiers (table, columns) come from the caller's schema snapshot and
//!   must additionally pass the charset gate — never from raw user text;
//! - filter **values** are never rendered into SQL (this revision plans no
//!   filters at all; `param_count` reserves the positional-binding shape the
//!   executor will use);
//! - exactly one statement is ever produced (no `;`, no stacked queries);
//! - everything is bounded (identifier length, column count, row limit).
//!
//! Deferred (same task, later slices): filter grammar + fuzz corpus,
//! execution via pooler with `SET LOCAL ROLE` + statement timeout, HTTP
//! wiring, RLS allow/deny tests against real Postgres. No DB, no network,
//! no auth decisions here — and no new dependencies (std-only, SEC-SC-01).

/// Postgres `NAMEDATALEN - 1`: identifiers longer than this cannot exist.
pub const MAX_IDENTIFIER_LEN: usize = 63;
/// Max columns per planned statement (bounded serialise groundwork).
pub const MAX_COLUMNS: usize = 64;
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
    /// Limit outside `1..=[MAX_LIMIT]`.
    BadLimit,
}

/// Planned query. `sql` carries `$n` placeholders only for future filters;
/// this revision emits `param_count: 0`. Values always stay with the caller
/// and are bound positionally by the executor — never interpolated.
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
    if !is_safe_identifier(table) {
        return Err(PlanError::BadIdentifier);
    }
    if !schema_tables.contains(&table) {
        return Err(PlanError::UnknownTable);
    }
    if columns.is_empty() || columns.len() > MAX_COLUMNS {
        return Err(PlanError::BadColumnSet);
    }
    for col in columns {
        if !is_safe_identifier(col) {
            return Err(PlanError::BadIdentifier);
        }
        if !schema_columns.contains(col) {
            return Err(PlanError::UnknownColumn);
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
    sql.push_str("\" LIMIT ");
    sql.push_str(&limit.to_string());
    Ok(PlannedQuery {
        sql,
        param_count: 0,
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
}
