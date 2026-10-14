/**
 * Heuristic RLS policy linter, v1 — FR-PS-009 (subset), FR-SD-002.
 *
 * Text rules over single statements plus a cross-policy check. Pure,
 * bounded (1 MiB input cap, linear-safe patterns — no nested quantifiers,
 * no catastrophic backtracking), no I/O, no secrets.
 *
 * Limits (documented, not hidden): this is pattern matching, not a SQL
 * parser. Dollar-quoted bodies, quoted identifiers with spaces, and comments
 * containing keywords can fool individual rules — every rule below has a
 * true/false-positive test, and the parser-based engine (FR-PS-009 full)
 * replaces these heuristics. An empty result means "no findings from these
 * rules", never "this policy is safe".
 */

const MAX_STATEMENT_LENGTH = 1_048_576;
const MAX_DEFS = 1000;

export type RuleId =
  | "missing-to"
  | "for-all"
  | "update-without-select"
  | "null-unsafe-uid"
  | "user-metadata"
  | "unwrapped-uid"
  | "view-without-security-invoker";

export type Severity = "error" | "warning";

export interface Finding {
  readonly rule: RuleId;
  readonly severity: Severity;
  readonly message: string;
  readonly table?: string | undefined;
}

export interface PolicyDef {
  readonly table: string;
  readonly operation: "select" | "insert" | "update" | "delete";
  readonly definition: string;
}

/** Thrown on invalid linter input (not on findings — those are returned). */
export class PolicyLintError extends Error {
  readonly code = "control.bad_request" as const;

  constructor(message = "Invalid input.") {
    super(message);
    this.name = "PolicyLintError";
  }
}

function checkStatement(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_STATEMENT_LENGTH) {
    throw new PolicyLintError();
  }
  return value;
}

function tableOf(statement: string): string | undefined {
  const match = /\bon\s+([a-z_][a-z0-9_.]*)/i.exec(statement);
  return match?.[1];
}

function isCreatePolicy(statement: string): boolean {
  return /\bcreate\s+policy\b/i.test(statement);
}

function isCreateView(statement: string): boolean {
  // Flat alternatives (not `(or\s+replace\s+)?`) to stay linear-time.
  return (
    /\bcreate\s+view\b/i.test(statement) || /\bcreate\s+or\s+replace\s+view\b/i.test(statement)
  );
}

function forOperation(statement: string): string | null {
  const match = /\bfor\s+(all|select|insert|update|delete)\b/i.exec(statement);
  return match?.[1]?.toLowerCase() ?? null;
}

function hasToClause(statement: string): boolean {
  return /\bto\s+(authenticated|anon|public|service_role|[a-z_][a-z0-9_]*)/i.test(statement);
}

/** True when every auth.uid() call is wrapped as `(select auth.uid())`. */
function allHelpersWrapped(statement: string): boolean {
  const calls = statement.matchAll(/auth\.uid\s*\(\)/gi);
  for (const call of calls) {
    const before = statement.slice(0, call.index ?? 0);
    if (!/\(\s*select\s*$/i.test(before)) {
      return false;
    }
  }
  return true;
}

function isWs(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

/**
 * Linear scan for `auth.uid() = <value>` or `<value> = auth.uid()`
 * (case-insensitive, whitespace-tolerant). Written as an explicit scan —
 * the equivalent regexes (`\s*=\s*` around the call) risk quadratic
 * backtracking on adversarial input (ReDoS; SECURITY API-abuse/DoS row).
 *
 * NOTE (reviewed): the detect-object-injection warnings below are
 * bounded numeric indices into a local string (never property access);
 * the rule stays ON for the rest of the package.
 */
function hasUidEquality(statement: string): boolean {
  const lower = statement.toLowerCase();
  const needle = "auth.uid";
  let from = 0;
  for (;;) {
    const idx = lower.indexOf(needle, from);
    if (idx === -1) {
      return false;
    }
    let j = idx + needle.length;
    while (isWs(lower[j])) {
      j++;
    }
    if (lower[j] === "(") {
      let k = j + 1;
      while (isWs(lower[k])) {
        k++;
      }
      if (lower[k] === ")") {
        let m = k + 1;
        while (isWs(lower[m])) {
          m++;
        }
        if (lower[m] === "=") {
          const after = m + 1;
          if (lower[after] !== undefined && !isWs(lower[after])) {
            return true;
          }
        }
        let p = idx - 1;
        while (isWs(lower[p])) {
          p--;
        }
        if (lower[p] === "=") {
          return true;
        }
      }
    }
    from = idx + 1;
  }
}

function hasNullGuard(statement: string): boolean {
  return /\bis\s+not\s+(null|distinct\s+from)\b/i.test(statement);
}

function lintPolicyStatement(statement: string): Finding[] {
  const findings: Finding[] = [];
  const table = tableOf(statement);
  const operation = forOperation(statement);

  if (!hasToClause(statement)) {
    findings.push({
      rule: "missing-to",
      severity: "error",
      message: "Policy has no TO clause; it applies to PUBLIC. Name the role explicitly.",
      table,
    });
  }
  if (operation === null || operation === "all") {
    findings.push({
      rule: "for-all",
      severity: "warning",
      message: "FOR ALL (or missing FOR) policy: write one policy per operation instead.",
      table,
    });
  }
  if (/user_metadata/i.test(statement)) {
    findings.push({
      rule: "user-metadata",
      severity: "error",
      message: "user_metadata is user-editable and unsafe for authorisation; use app_metadata.",
      table,
    });
  }
  if (hasUidEquality(statement) && !hasNullGuard(statement)) {
    findings.push({
      rule: "null-unsafe-uid",
      severity: "warning",
      message:
        "Equality with auth.uid() fails silently when unauthenticated (null); guard with IS NOT NULL or use IS NOT DISTINCT FROM.",
      table,
    });
  }
  if (!allHelpersWrapped(statement)) {
    findings.push({
      rule: "unwrapped-uid",
      severity: "warning",
      message:
        "Wrap helper calls as (select auth.uid()) so the planner evaluates them once per statement.",
      table,
    });
  }
  return findings;
}

function lintViewStatement(statement: string): Finding[] {
  if (/security_invoker/i.test(statement)) {
    return [];
  }
  return [
    {
      rule: "view-without-security-invoker",
      severity: "error",
      message: "Exposed views must use security_invoker (Postgres 15+) or they bypass RLS.",
      table: tableOf(statement),
    },
  ];
}

/**
 * Lint one SQL statement. Returns findings (possibly empty — see the
 * header note on what empty does and does not mean).
 */
export function lintSql(value: unknown): Finding[] {
  const statement = checkStatement(value);
  if (isCreateView(statement)) {
    return lintViewStatement(statement);
  }
  if (!isCreatePolicy(statement)) {
    return [];
  }
  return lintPolicyStatement(statement);
}

function checkDef(value: unknown): PolicyDef {
  if (typeof value !== "object" || value === null) {
    throw new PolicyLintError();
  }
  const record = value as Record<string, unknown>;
  const { table, operation, definition } = record;
  if (typeof table !== "string" || table.length === 0 || table.length > 128) {
    throw new PolicyLintError();
  }
  if (
    operation !== "select" &&
    operation !== "insert" &&
    operation !== "update" &&
    operation !== "delete"
  ) {
    throw new PolicyLintError();
  }
  checkStatement(definition);
  return { table, operation, definition: definition as string };
}

/**
 * Lint a set of policy definitions, including the cross-policy rule:
 * every table with an UPDATE policy needs a matching SELECT policy
 * (otherwise updates silently affect zero rows).
 */
export function lintPolicySet(value: unknown): Finding[] {
  if (!Array.isArray(value) || value.length > MAX_DEFS) {
    throw new PolicyLintError();
  }
  const defs = value.map(checkDef);
  const findings: Finding[] = [];
  for (const def of defs) {
    for (const finding of lintSql(def.definition)) {
      findings.push({ ...finding, table: finding.table ?? def.table });
    }
  }
  const tables = new Set(defs.map((def) => def.table));
  for (const table of tables) {
    const operations = new Set(
      defs.filter((def) => def.table === table).map((def) => def.operation),
    );
    if (operations.has("update") && !operations.has("select")) {
      findings.push({
        rule: "update-without-select",
        severity: "error",
        message: `Table ${table} has an UPDATE policy but no SELECT policy; updates will affect zero rows.`,
        table,
      });
    }
  }
  return findings;
}
