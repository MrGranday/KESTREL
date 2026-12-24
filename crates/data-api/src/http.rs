#![forbid(unsafe_code)]
//! Pure HTTP-to-planner adapter for the Data API (`P1-E03-T02`, `FR-API-001..003`).
//!
//! Converts untrusted HTTP method + path + query string + role/claims context
//! into a validated [`TransactionPlan`] (the transaction-local RLS preamble +
//! single parameterised SQL statement + ordered bind parameters) or a
//! structured JSON error envelope. Std-only (`SEC-SC-01`).

use crate::{
    is_safe_identifier, parse_filter_op, parse_sort_dir, plan_rls_preamble, plan_rpc,
    plan_select_full, DbRole, Filter, FilterOp, PlanError, PlannedQuery, RlsPreamble, RpcSchema,
    Schema, SortDir, SortKey, MAX_COLUMNS, MAX_FILTERS, MAX_LIMIT, MAX_SORT_KEYS,
};

/// Maximum accepted raw URL path + query length (8 KiB).
pub const MAX_URL_LEN: usize = 8192;
/// Default page limit when `limit` is omitted.
pub const DEFAULT_LIMIT: u64 = 100;
/// Default per-statement timeout in milliseconds.
pub const DEFAULT_STATEMENT_TIMEOUT_MS: u32 = 10_000;

/// Parsed Data API route target.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RouteTarget {
    Table(String),
    Rpc(String),
}

/// Complete transaction plan ready for the Postgres pooler executor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransactionPlan {
    pub preamble: RlsPreamble,
    pub claims_json: String,
    pub query: PlannedQuery,
    pub params: Vec<String>,
}

/// HTTP-layer planning failure (unit/static variants only — SEC-LOG-01).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HttpPlanError {
    BadUrl,
    UnsupportedMethod,
    NotFound,
    BadQuery,
    Plan(PlanError),
}

impl HttpPlanError {
    /// HTTP status code and stable `domain.reason` code.
    pub fn status_and_code(&self) -> (u16, &'static str) {
        match self {
            HttpPlanError::BadUrl | HttpPlanError::BadQuery => (400, "gateway.bad_request"),
            HttpPlanError::UnsupportedMethod => (405, "gateway.bad_request"),
            HttpPlanError::NotFound => (404, "data.not_found"),
            HttpPlanError::Plan(PlanError::UnknownTable | PlanError::UnknownFunction) => {
                (404, "data.not_found")
            }
            HttpPlanError::Plan(_) => (400, "data.invalid_query"),
        }
    }

    /// Safe static human message (never echoes untrusted input).
    pub fn safe_message(&self) -> &'static str {
        match self {
            HttpPlanError::BadUrl => "Malformed or overlong request URL.",
            HttpPlanError::UnsupportedMethod => "HTTP method not supported for this route.",
            HttpPlanError::NotFound => "Requested table or function was not found.",
            HttpPlanError::BadQuery => "Invalid or unsupported query parameter.",
            HttpPlanError::Plan(PlanError::UnknownTable) => "Unknown table.",
            HttpPlanError::Plan(PlanError::UnknownColumn) => "Unknown column.",
            HttpPlanError::Plan(PlanError::UnknownFunction) => "Unknown RPC function.",
            HttpPlanError::Plan(PlanError::MissingFilter) => {
                "UPDATE and DELETE require at least one filter."
            }
            HttpPlanError::Plan(_) => "Query violates schema or resource bounds.",
        }
    }

    /// Render a structured JSON error envelope (`ARCHITECTURE.md` §9).
    pub fn to_error_json(&self, request_id: &str) -> String {
        let (_, code) = self.status_and_code();
        let safe_req = escape_json(request_id);
        let safe_msg = escape_json(self.safe_message());
        format!(
            "{{\"error\":{{\"code\":\"{code}\",\"message\":\"{safe_msg}\",\"request_id\":\"{safe_req}\",\"retryable\":false}}}}"
        )
    }
}

impl From<PlanError> for HttpPlanError {
    fn from(err: PlanError) -> Self {
        HttpPlanError::Plan(err)
    }
}

/// Parse `/rest/v1/<table>` or `/rest/v1/rpc/<fn>` (rejects `..` and non-identifiers).
pub fn parse_route_path(raw_path: &str) -> Result<RouteTarget, HttpPlanError> {
    if raw_path.is_empty() || raw_path.len() > MAX_URL_LEN || raw_path.contains("..") {
        return Err(HttpPlanError::BadUrl);
    }
    if let Some(fn_name) = raw_path.strip_prefix("/rest/v1/rpc/") {
        if !is_safe_identifier(fn_name) {
            return Err(HttpPlanError::BadUrl);
        }
        return Ok(RouteTarget::Rpc(fn_name.to_string()));
    }
    if let Some(table) = raw_path.strip_prefix("/rest/v1/") {
        if !is_safe_identifier(table) {
            return Err(HttpPlanError::BadUrl);
        }
        return Ok(RouteTarget::Table(table.to_string()));
    }
    Err(HttpPlanError::NotFound)
}

/// Plan a `GET /rest/v1/<table>?<query>` request into a [`TransactionPlan`].
pub fn plan_http_get(
    raw_target: &str,
    role: DbRole,
    claims_json: &str,
    schema: &Schema<'_>,
    rpc_schema: &RpcSchema<'_>,
) -> Result<TransactionPlan, HttpPlanError> {
    if raw_target.is_empty() || raw_target.len() > MAX_URL_LEN {
        return Err(HttpPlanError::BadUrl);
    }
    let (path, query_str) = match raw_target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (raw_target, ""),
    };
    let preamble = plan_rls_preamble(role, DEFAULT_STATEMENT_TIMEOUT_MS)?;
    match parse_route_path(path)? {
        RouteTarget::Rpc(fn_name) => {
            if !query_str.is_empty() {
                return Err(HttpPlanError::BadQuery);
            }
            let query = plan_rpc(&fn_name, 0, true, rpc_schema)?;
            Ok(TransactionPlan {
                preamble,
                claims_json: claims_json.to_string(),
                query,
                params: Vec::new(),
            })
        }
        RouteTarget::Table(table) => {
            let mut select_cols: Vec<&str> = Vec::new();
            let mut order_keys: Vec<(&str, SortDir)> = Vec::new();
            let mut limit: u64 = DEFAULT_LIMIT;
            let mut parsed_filters: Vec<(&str, FilterOp, Vec<&str>)> = Vec::new();

            for pair in query_str.split('&').filter(|s| !s.is_empty()) {
                let (key, val) = pair.split_once('=').ok_or(HttpPlanError::BadQuery)?;
                match key {
                    "select" => {
                        if !select_cols.is_empty() {
                            return Err(HttpPlanError::BadQuery);
                        }
                        for col in val.split(',') {
                            if select_cols.len() >= MAX_COLUMNS {
                                return Err(HttpPlanError::Plan(PlanError::BadColumnSet));
                            }
                            select_cols.push(col);
                        }
                    }
                    "order" => {
                        if !order_keys.is_empty() {
                            return Err(HttpPlanError::BadQuery);
                        }
                        for spec in val.split(',') {
                            if order_keys.len() >= MAX_SORT_KEYS {
                                return Err(HttpPlanError::Plan(PlanError::TooManySortKeys));
                            }
                            let (col, dir_str) =
                                spec.split_once('.').map_or((spec, "asc"), |(c, d)| (c, d));
                            let dir = parse_sort_dir(dir_str).ok_or(HttpPlanError::BadQuery)?;
                            order_keys.push((col, dir));
                        }
                    }
                    "limit" => {
                        if val.is_empty() || !val.bytes().all(|b| b.is_ascii_digit()) {
                            return Err(HttpPlanError::BadQuery);
                        }
                        limit = val.parse::<u64>().map_err(|_| HttpPlanError::BadQuery)?;
                        if limit == 0 || limit > MAX_LIMIT {
                            return Err(HttpPlanError::Plan(PlanError::BadLimit));
                        }
                    }
                    col => {
                        if !is_safe_identifier(col) {
                            return Err(HttpPlanError::Plan(PlanError::BadIdentifier));
                        }
                        if parsed_filters.len() >= MAX_FILTERS {
                            return Err(HttpPlanError::Plan(PlanError::TooManyFilters));
                        }
                        let (op_str, rhs) = val.split_once('.').ok_or(HttpPlanError::BadQuery)?;
                        let (op, vals) = parse_filter_rhs(op_str, rhs)?;
                        parsed_filters.push((col, op, vals));
                    }
                }
            }

            if select_cols.is_empty() {
                // Default to all schema columns when `select` is omitted.
                select_cols.extend_from_slice(schema.columns);
            }

            let filter_refs: Vec<Filter<'_>> = parsed_filters
                .iter()
                .map(|(col, op, _)| Filter {
                    column: col,
                    op: *op,
                })
                .collect();
            let sort_refs: Vec<SortKey<'_>> = order_keys
                .iter()
                .map(|(col, dir)| SortKey {
                    column: col,
                    dir: *dir,
                })
                .collect();

            let query = plan_select_full(
                &table,
                &select_cols,
                &filter_refs,
                &sort_refs,
                None,
                schema,
                limit,
            )?;

            let mut params = Vec::new();
            for (_, _, vals) in parsed_filters {
                for v in vals {
                    params.push(v.to_string());
                }
            }

            Ok(TransactionPlan {
                preamble,
                claims_json: claims_json.to_string(),
                query,
                params,
            })
        }
    }
}

fn parse_filter_rhs<'a>(
    op_str: &str,
    rhs: &'a str,
) -> Result<(FilterOp, Vec<&'a str>), HttpPlanError> {
    if op_str == "is" {
        return match rhs {
            "null" => Ok((FilterOp::IsNull, Vec::new())),
            "notnull" => Ok((FilterOp::IsNotNull, Vec::new())),
            _ => Err(HttpPlanError::BadQuery),
        };
    }
    if op_str == "in" {
        let inner = rhs
            .strip_prefix('(')
            .and_then(|s| s.strip_suffix(')'))
            .ok_or(HttpPlanError::BadQuery)?;
        if inner.is_empty() {
            return Err(HttpPlanError::Plan(PlanError::BadInList));
        }
        let items: Vec<&'a str> = inner.split(',').collect();
        return Ok((FilterOp::In(items.len()), items));
    }
    let op = parse_filter_op(op_str).ok_or(HttpPlanError::BadQuery)?;
    if matches!(op, FilterOp::IsNull | FilterOp::IsNotNull | FilterOp::In(_)) {
        return Err(HttpPlanError::BadQuery);
    }
    Ok((op, vec![rhs]))
}

fn escape_json(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: requirement IDs in test names
mod tests {
    use super::*;

    fn test_schema() -> Schema<'static> {
        Schema {
            tables: &["items", "users"],
            columns: &["id", "title", "status"],
        }
    }

    fn test_rpc() -> RpcSchema<'static> {
        RpcSchema {
            functions: &["ping", "get_items"],
        }
    }

    #[test]
    fn fr_api_002__http_get_plans_select_filters_order_and_rls_preamble() {
        let plan = plan_http_get(
            "/rest/v1/items?select=id,title&status=eq.active&order=id.desc&limit=10",
            DbRole::Authenticated,
            "{\"sub\":\"user_1\"}",
            &test_schema(),
            &test_rpc(),
        )
        .unwrap();

        assert_eq!(plan.preamble.set_role_sql, "SET LOCAL ROLE authenticated");
        assert_eq!(
            plan.query.sql,
            "SELECT \"id\", \"title\" FROM \"items\" WHERE \"status\" = $1 ORDER BY \"id\" DESC LIMIT 10"
        );
        assert_eq!(plan.params, vec!["active".to_string()]);
    }

    #[test]
    fn fr_api_003__http_get_supports_in_and_is_null_filters() {
        let plan = plan_http_get(
            "/rest/v1/items?select=id&status=in.(active,draft)&title=is.notnull",
            DbRole::Anon,
            "{}",
            &test_schema(),
            &test_rpc(),
        )
        .unwrap();

        assert_eq!(
            plan.query.sql,
            "SELECT \"id\" FROM \"items\" WHERE \"status\" IN ($1, $2) AND \"title\" IS NOT NULL LIMIT 100"
        );
        assert_eq!(plan.params, vec!["active".to_string(), "draft".to_string()]);
    }

    #[test]
    fn fr_api_002__http_get_rpc_plans_set_returning_call() {
        let plan = plan_http_get(
            "/rest/v1/rpc/ping",
            DbRole::Anon,
            "{}",
            &test_schema(),
            &test_rpc(),
        )
        .unwrap();

        assert_eq!(plan.query.sql, "SELECT * FROM \"public\".\"ping\"()");
        assert!(plan.params.is_empty());
    }

    #[test]
    fn sec_code_01__http_get_rejects_traversal_bad_ops_and_unknown_tables() {
        let s = test_schema();
        let r = test_rpc();
        assert_eq!(
            plan_http_get("/rest/v1/../users", DbRole::Anon, "{}", &s, &r),
            Err(HttpPlanError::BadUrl)
        );
        assert_eq!(
            plan_http_get("/rest/v1/secrets", DbRole::Anon, "{}", &s, &r),
            Err(HttpPlanError::Plan(PlanError::UnknownTable))
        );
        assert_eq!(
            plan_http_get("/rest/v1/items?status=evil.1", DbRole::Anon, "{}", &s, &r),
            Err(HttpPlanError::BadQuery)
        );
        assert_eq!(
            plan_http_get("/unknown/path", DbRole::Anon, "{}", &s, &r),
            Err(HttpPlanError::NotFound)
        );
    }

    #[test]
    fn sec_code_08__error_json_escapes_request_id_and_never_leaks_sql() {
        let err = HttpPlanError::Plan(PlanError::UnknownTable);
        let json = err.to_error_json("req_\"bad\"\\1");
        assert!(json.contains("\"code\":\"data.not_found\""));
        assert!(json.contains("req_\\\"bad\\\"\\\\1"));
        assert!(!json.contains("SELECT"));
    }
}
