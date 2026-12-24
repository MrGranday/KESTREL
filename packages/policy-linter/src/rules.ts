/**
 * Heuristic RLS policy linter, v1 — FR-PS-009 (subset), FR-SD-002.
 *
 * Text rules over single statements plus a cross-policy check. Pure,
 * bounded (1 MiB input cap, linear-safe patterns — no nested quantifiers,
 * no catastrophic backtracking), no I/O, no secrets.
 *
 * Parser engine + fail-closed fallback: the focused parser (`parse.ts`) is
 * the primary source for the policy shape (table, command, roles) and the
 * view option (`security_invoker`), so comments, string literals, and
 * dollar-quoted bodies can no longer fool the structural rules. The
 * *expression* rules (uid equality, helper wrapping, user_metadata) scan the
 * parsed policy body (USING/WITH CHECK) when the parser understands the
 * statement, so identifiers in the policy name and comments before the body
 * no longer trigger them. When the parser returns null (shapes it does not
 * model) the text heuristics below still govern, so behavior only ever
 * improves — never silently drops.
 *
 * Limits (documented, not hidden): the expression rules are still pattern
 * matching over the (comment-free) body text — string/quoting exotica inside
 * a value can still fool them, and view detection falls back to text on
 * unparsed shapes. Every rule has a true/false-positive test; an empty result
 * means "no findings from these rules", never "this policy is safe". The full
 * expression engine (simulator, generated tests) is Phase-2 work.
 *
 * The `missing-leading-index` rule additionally needs index metadata
 * (`PolicyDef.indexes`): without it the rule stays silent rather than
 * guessing. With it, every `auth.uid()` equality column must lead at least
 * one index on its table (only the leading column of a composite index can
 * drive an index scan — SRS FR-DB-011).
 */

import { parseSource, stripComments, tokenize } from "./parse.ts";
import type { ParsedFunction, ParsedPolicy, ParsedView, Token } from "./parse.ts";

const MAX_STATEMENT_LENGTH = 1_048_576;
const MAX_DEFS = 1000;
const MAX_INDEXES_PER_DEF = 64;
const MAX_INDEX_COLUMNS = 16;
const MAX_INDEX_IDENTIFIER_LENGTH = 63;

export type RuleId =
  | "missing-to"
  | "for-all"
  | "missing-with-check"
  | "update-without-select"
  | "null-unsafe-uid"
  | "user-metadata"
  | "unwrapped-uid"
  | "unwrapped-helper"
  | "missing-leading-index"
  | "security-definer-without-search-path"
  | "view-without-security-invoker"
  | "rls-disabled"
  | "overly-broad-grant"
  | "public-bucket";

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
  /**
   * Index metadata for the `missing-leading-index` rule. Optional:
   * absent means the rule stays silent. Entries for other tables are
   * ignored. Bounded (counts + identifier lengths validated).
   */
  readonly indexes?: readonly IndexDef[] | undefined;
}

/** One index: ordered columns, first entry is the leading column. */
export interface IndexDef {
  readonly table: string;
  readonly columns: readonly string[];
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
  if (match?.[1] !== undefined) {
    return match[1];
  }
  // Regex path misses quoted/odd names (`ON "my table"`): the focused
  // parser reads real identifiers. Null (unparseable) keeps undefined.
  const parsed = parseSource(statement);
  if (parsed?.kind === "policy" || parsed?.kind === "view") {
    return parsed.table ?? undefined;
  }
  return undefined;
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

function isCreateFunction(statement: string): boolean {
  return (
    /\bcreate\s+function\b/i.test(statement) ||
    /\bcreate\s+or\s+replace\s+function\b/i.test(statement)
  );
}

function forOperation(statement: string): string | null {
  const match = /\bfor\s+(all|select|insert|update|delete)\b/i.exec(statement);
  return match?.[1]?.toLowerCase() ?? null;
}

function hasToClause(statement: string): boolean {
  return /\bto\s+(authenticated|anon|public|service_role|[a-z_][a-z0-9_]*)/i.test(statement);
}

/** Token-safe `WITH CHECK` detection for parser-unmodeled shapes. */
function unparsedHasWithCheck(statement: string): boolean {
  const tokens = tokenize(statement);
  if (tokens === null) {
    return false;
  }
  for (let i = 0; i + 1 < tokens.length; i++) {
    const first = tokens.at(i);
    const second = tokens.at(i + 1);
    if (
      first?.kind === "word" &&
      second?.kind === "word" &&
      first.text.toLowerCase() === "with" &&
      second.text.toLowerCase() === "check"
    ) {
      return true;
    }
  }
  return false;
}

interface FunctionSecurity {
  readonly securityDefiner: boolean;
  readonly searchPath: string | null;
}

/**
 * Token-safe SECURITY DEFINER/search_path scan for parser-unmodeled function
 * shapes. Stops at SQL-standard body markers so body identifiers are ignored.
 */
function unparsedFunctionSecurity(statement: string): FunctionSecurity {
  const tokens = tokenize(statement);
  if (tokens === null) {
    return {
      securityDefiner: /\bsecurity\s+definer\b/i.test(statement),
      searchPath: /\bset\s+search_path\s*(?:=|to)\s*''/i.test(statement) ? "" : null,
    };
  }
  let securityDefiner = false;
  let searchPath: string | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens.at(i);
    if (token?.kind !== "word") {
      continue;
    }
    const word = token.text.toLowerCase();
    const next = tokens.at(i + 1);
    if (word === "return") {
      break;
    }
    if (word === "begin" && next?.kind === "word" && next.text.toLowerCase() === "atomic") {
      break;
    }
    if (word === "security" && next?.kind === "word" && next.text.toLowerCase() === "definer") {
      securityDefiner = true;
    }
    if (word === "set" && next?.kind === "word" && next.text.toLowerCase() === "search_path") {
      let k = i + 2;
      const operator = tokens.at(k);
      if (
        (operator?.kind === "punct" && operator.text === "=") ||
        (operator?.kind === "word" && operator.text.toLowerCase() === "to")
      ) {
        k++;
      }
      const value = tokens.at(k);
      if (
        value !== undefined &&
        (value.kind === "string" || value.kind === "quoted" || value.kind === "word")
      ) {
        searchPath = value.text;
      }
    }
  }
  return { securityDefiner, searchPath };
}

interface AuthHelperCall {
  readonly name: string;
  readonly start: number;
}

/**
 * Linear scan for zero-argument `auth.<name>()` helper calls outside
 * identifier boundaries (`myauth.uid()` is not a call). Names are lower-cased.
 */
function authHelperCalls(statement: string): AuthHelperCall[] {
  const lower = statement.toLowerCase();
  const calls: AuthHelperCall[] = [];
  let from = 0;
  for (;;) {
    const idx = lower.indexOf("auth.", from);
    if (idx === -1) {
      return calls;
    }
    if (idx > 0 && isIdentChar(lower.charAt(idx - 1))) {
      from = idx + 1;
      continue;
    }
    const nameStart = idx + "auth.".length;
    if (!isIdentStart(lower.charAt(nameStart))) {
      from = idx + 1;
      continue;
    }
    let j = nameStart;
    while (j < lower.length && lower.charAt(j) !== "." && isIdentChar(lower.charAt(j))) {
      j++;
    }
    const name = lower.slice(nameStart, j);
    let k = j;
    while (isWs(lower.charAt(k))) {
      k++;
    }
    if (lower.charAt(k) !== "(") {
      from = idx + 1;
      continue;
    }
    k++;
    while (isWs(lower.charAt(k))) {
      k++;
    }
    if (lower.charAt(k) !== ")") {
      from = idx + 1;
      continue;
    }
    calls.push({ name, start: idx });
    from = k + 1;
  }
}

/** True when the call starts inside `(select …` (planner-cached wrapper). */
function isWrappedHelper(statement: string, start: number): boolean {
  return /\(\s*select\s*$/i.test(statement.slice(0, start));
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

function isIdentChar(ch: string | undefined): boolean {
  if (ch === undefined) {
    return false;
  }
  const code = ch.charCodeAt(0);
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 57) || // 0-9
    ch === "_" ||
    ch === "."
  );
}

function isIdentStart(ch: string | undefined): boolean {
  if (ch === undefined) {
    return false;
  }
  const code = ch.charCodeAt(0);
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || ch === "_";
}

/** Identifier ending just before `endExclusive` (trailing segment after any qualifier dot). */
function identifierBefore(lower: string, endExclusive: number): string | null {
  let end = endExclusive;
  while (end > 0 && isWs(lower[end - 1])) {
    end--;
  }
  let start = end;
  let lastDot = -1;
  while (start > 0 && isIdentChar(lower[start - 1])) {
    if (lower[start - 1] === ".") {
      lastDot = start - 1;
    }
    start--;
  }
  if (start === end) {
    return null;
  }
  const name = lastDot === -1 ? lower.slice(start, end) : lower.slice(lastDot + 1, end);
  return isIdentStart(name[0]) ? name : null;
}

/** Identifier starting at `pos` (trailing segment after any qualifier dot). */
function identifierAfter(lower: string, pos: number): string | null {
  let start = pos;
  while (isWs(lower[start])) {
    start++;
  }
  let end = start;
  while (isIdentChar(lower[end])) {
    end++;
  }
  if (start === end) {
    return null;
  }
  const dotted = lower.slice(start, end);
  const dot = dotted.lastIndexOf(".");
  const name = dot === -1 ? dotted : dotted.slice(dot + 1);
  return isIdentStart(name[0]) ? name : null;
}

/**
 * End offset (exclusive) just past `auth.uid()` at `idx`, or null when the
 * occurrence is not a bare no-argument call. Same shape as
 * `hasUidEquality` so the two can never disagree on what a call is.
 */
function uidCallEnd(lower: string, idx: number): number | null {
  let j = idx + "auth.uid".length;
  while (isWs(lower[j])) {
    j++;
  }
  if (lower[j] !== "(") {
    return null;
  }
  let k = j + 1;
  while (isWs(lower[k])) {
    k++;
  }
  if (lower[k] !== ")") {
    return null;
  }
  return k + 1;
}

/** Skip ASCII whitespace forward; returns first non-ws offset. */
function skipWsForward(lower: string, pos: number): number {
  let p = pos;
  while (isWs(lower[p])) {
    p++;
  }
  return p;
}

/** Skip ASCII whitespace backward; returns offset of last non-ws char (or -1). */
function skipWsBackward(lower: string, pos: number): number {
  let p = pos;
  while (p >= 0 && isWs(lower[p])) {
    p--;
  }
  return p;
}

/**
 * End offset (exclusive) just past a uid expression starting at `pos`:
 * either a bare `auth.uid()` call or a wrapped `(select auth.uid())`
 * (whitespace tolerant). Null otherwise. Forward-only linear scan.
 */
function uidExprEnd(lower: string, pos: number): number | null {
  const p = skipWsForward(lower, pos);
  if (lower.startsWith("auth.uid", p)) {
    return uidCallEnd(lower, p);
  }
  if (lower[p] !== "(") {
    return null;
  }
  const q = skipWsForward(lower, p + 1);
  if (!lower.startsWith("select", q) || isIdentChar(lower[q + "select".length])) {
    return null;
  }
  const r = skipWsForward(lower, q + "select".length);
  if (!lower.startsWith("auth.uid", r)) {
    return null;
  }
  const end = uidCallEnd(lower, r);
  if (end === null) {
    return null;
  }
  const s = skipWsForward(lower, end);
  if (lower[s] !== ")") {
    return null;
  }
  return s + 1;
}

/**
 * True when the text ending just before `eqExclusive` is a uid expression
 * (bare call or wrapped `(select auth.uid())`). Backward linear scan with
 * explicit depth counting — no regex backtracking.
 */
function uidExprEndsBefore(lower: string, eqExclusive: number): boolean {
  const p = skipWsBackward(lower, eqExclusive - 1);
  if (p < 0) {
    return false;
  }
  if (lower[p] !== ")") {
    return false;
  }
  // Walk back to the matching open paren.
  let depth = 1;
  let q = p - 1;
  while (q >= 0 && depth > 0) {
    if (lower[q] === ")") {
      depth++;
    } else if (lower[q] === "(") {
      depth--;
    }
    q--;
  }
  if (depth !== 0) {
    return false;
  }
  // `q + 1` sits on the open paren; inside must be `select auth.uid()`.
  const inner = skipWsForward(lower, q + 2);
  if (!lower.startsWith("select", inner) || isIdentChar(lower[inner + "select".length])) {
    return false;
  }
  const r = skipWsForward(lower, inner + "select".length);
  if (!lower.startsWith("auth.uid", r)) {
    return false;
  }
  const end = uidCallEnd(lower, r);
  if (end === null) {
    return false;
  }
  // The call must run right up to the paren we matched (modulo ws).
  return skipWsForward(lower, end) === p;
}

/**
 * Columns compared with `auth.uid()` via `=` (either side, whitespace
 * tolerant, e.g. `owner_id = (select auth.uid())`). The equality sits
 * outside the wrapping parens, so each `=` is examined with the uid
 * expression parsed as a unit on the opposite side. Explicit linear
 * scans — no nested-quantifier regexes (ReDoS; same rationale as
 * `hasUidEquality`). Lower-cased; deduplicated; empty when none found.
 *
 * NOTE (reviewed): the detect-object-injection warnings in this helper
 * block are bounded numeric indices into the local lower-cased statement
 * (never property access); the rule stays ON for the rest of the package.
 */
function uidEqualityColumns(statement: string): string[] {
  const lower = statement.toLowerCase();
  const found: string[] = [];
  const push = (column: string | null): void => {
    if (column !== null && !found.includes(column)) {
      found.push(column);
    }
  };
  let from = 0;
  for (;;) {
    const eq = lower.indexOf("=", from);
    if (eq === -1) {
      return found;
    }
    if (uidExprEnd(lower, eq + 1) !== null) {
      // `<ident> = <uid expr>`
      push(identifierBefore(lower, eq));
    } else if (uidExprEndsBefore(lower, eq)) {
      // `<uid expr> = <ident>`
      push(identifierAfter(lower, eq + 1));
    }
    from = eq + 1;
  }
}

/**
 * The policy's expression text (USING and WITH CHECK bodies, in source
 * order, space-joined) — the only place a policy's logic lives. Empty when
 * the policy has neither clause. Used so expression rules cannot be fooled
 * by identifiers in the policy NAME or by comments before the body.
 */
function policyExpressionText(parsed: ParsedPolicy): string {
  const parts: string[] = [];
  if (parsed.using !== null) {
    parts.push(parsed.using);
  }
  if (parsed.check !== null) {
    parts.push(parsed.check);
  }
  return parts.join(" ");
}

/**
 * uid equality columns for a statement: parsed policy body when the parser
 * understands it, whole statement text otherwise (fail-closed fallback).
 */
function uidColumnsOf(statement: string): string[] {
  const parsed = parseSource(statement);
  const body = parsed?.kind === "policy" ? stripComments(policyExpressionText(parsed)) : statement;
  return uidEqualityColumns(body);
}

function lintPolicyStatement(statement: string, parsed: ParsedPolicy | null): Finding[] {
  const findings: Finding[] = [];
  // Parser first (comments/strings cannot fool it); text heuristics when the
  // statement is outside the parser's modeled shapes.
  const table = parsed?.table ?? tableOf(statement);
  const operation = parsed !== null ? (parsed.command ?? "all") : forOperation(statement);
  const hasTo = parsed !== null ? parsed.roles.length > 0 : hasToClause(statement);
  // Expression rules see only the (comment-free) policy body when the
  // parser succeeded; comments inside USING/WITH CHECK cannot fool them.
  const body = parsed !== null ? stripComments(policyExpressionText(parsed)) : statement;

  if (!hasTo) {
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
  const writeOperation =
    operation === null || operation === "all" || operation === "insert" || operation === "update";
  const hasWithCheck = parsed !== null ? parsed.check !== null : unparsedHasWithCheck(statement);
  if (writeOperation && !hasWithCheck) {
    findings.push({
      rule: "missing-with-check",
      severity: "error",
      message:
        "Write policy has no WITH CHECK expression; add an explicit check defining which new or updated rows are accepted.",
      table,
    });
  }
  if (/user_metadata/i.test(body)) {
    findings.push({
      rule: "user-metadata",
      severity: "error",
      message: "user_metadata is user-editable and unsafe for authorisation; use app_metadata.",
      table,
    });
  }
  if (hasUidEquality(body) && !hasNullGuard(body)) {
    findings.push({
      rule: "null-unsafe-uid",
      severity: "warning",
      message:
        "Equality with auth.uid() fails silently when unauthenticated (null); guard with IS NOT NULL or use IS NOT DISTINCT FROM.",
      table,
    });
  }
  const helperCalls = authHelperCalls(body);
  const unwrappedHelpers = helperCalls.filter((call) => !isWrappedHelper(body, call.start));
  if (unwrappedHelpers.some((call) => call.name === "uid")) {
    findings.push({
      rule: "unwrapped-uid",
      severity: "warning",
      message:
        "Wrap helper calls as (select auth.uid()) so the planner evaluates them once per statement.",
      table,
    });
  }
  const otherHelpers = [
    ...new Set(unwrappedHelpers.filter((call) => call.name !== "uid").map((call) => call.name)),
  ].sort();
  if (otherHelpers.length > 0) {
    const helper = otherHelpers[0];
    findings.push({
      rule: "unwrapped-helper",
      severity: "warning",
      message: `Wrap per-row helper call auth.${helper}() as (select auth.${helper}()) so the planner evaluates it once per statement.`,
      table,
    });
  }
  return findings;
}

function lintViewStatement(statement: string, parsed: ParsedView | null): Finding[] {
  // Parser first: only an explicit `security_invoker = true|on` option counts.
  // Fallback regex over statement text (pre-parser behavior) keeps the rule
  // working for view shapes the focused parser does not model.
  const secure = parsed !== null ? parsed.invoker : /security_invoker/i.test(statement);
  if (secure) {
    return [];
  }
  return [
    {
      rule: "view-without-security-invoker",
      severity: "error",
      message: "Exposed views must use security_invoker (Postgres 15+) or they bypass RLS.",
      table: parsed?.table ?? tableOf(statement),
    },
  ];
}

function functionFindings(
  securityDefiner: boolean,
  searchPath: string | null,
  table?: string,
): Finding[] {
  if (!securityDefiner || searchPath === "") {
    return [];
  }
  return [
    {
      rule: "security-definer-without-search-path",
      severity: "error",
      message:
        "SECURITY DEFINER function must pin SET search_path = ''; a caller-controlled search_path can redirect object resolution.",
      table,
    },
  ];
}

function lintParsedFunction(parsed: ParsedFunction): Finding[] {
  return functionFindings(parsed.securityDefiner, parsed.searchPath, parsed.name ?? undefined);
}

/**
 * Unquote an identifier token (`"Foo"` -> `Foo`, `public` -> `public`) and
 * lowercase for case-insensitive Postgres unquoted comparison.
 */
function normalizeIdent(token: Token): string {
  return token.text.toLowerCase();
}

/**
 * Read a possibly schema-qualified table name (`public.items` or `items`)
 * starting at `start` in `tokens`. Returns `{ schema, name, next }` or null.
 */
function readQualifiedName(
  tokens: readonly Token[],
  start: number,
): { readonly schema: string | null; readonly name: string; readonly next: number } | null {
  const first = tokens.at(start);
  if (first === undefined || (first.kind !== "word" && first.kind !== "quoted")) {
    return null;
  }
  const second = tokens.at(start + 1);
  const third = tokens.at(start + 2);
  if (
    second?.kind === "punct" &&
    second.text === "." &&
    third !== undefined &&
    (third.kind === "word" || third.kind === "quoted")
  ) {
    return {
      schema: normalizeIdent(first),
      name: normalizeIdent(third),
      next: start + 3,
    };
  }
  return {
    schema: null,
    name: normalizeIdent(first),
    next: start + 1,
  };
}

/** True if `schema` is an exposed schema (unqualified defaults to `public`). */
function isExposedSchema(schema: string | null): boolean {
  return schema === null || schema === "public";
}

function lintGrantTokens(tokens: readonly Token[]): Finding[] {
  if (tokens.at(0)?.kind !== "word" || tokens.at(0)?.text.toLowerCase() !== "grant") {
    return [];
  }
  const findings: Finding[] = [];
  const second = tokens.at(1);
  const grantAll = second?.kind === "word" && second.text.toLowerCase() === "all";
  let toIndex = -1;
  let onObject: string | undefined;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens.at(i);
    if (tok?.kind !== "word") {
      continue;
    }
    const lower = tok.text.toLowerCase();
    if (lower === "on" && onObject === undefined) {
      let cursor = i + 1;
      const kw = tokens.at(cursor);
      if (
        kw?.kind === "word" &&
        ["table", "function", "sequence", "schema", "database"].includes(kw.text.toLowerCase())
      ) {
        cursor++;
      }
      const qn = readQualifiedName(tokens, cursor);
      if (qn !== null) {
        onObject = qn.schema !== null ? `${qn.schema}.${qn.name}` : qn.name;
      }
    }
    if (lower === "to") {
      toIndex = i;
      break;
    }
  }
  const grantees: string[] = [];
  if (toIndex !== -1) {
    for (let i = toIndex + 1; i < tokens.length; i++) {
      const tok = tokens.at(i);
      if (tok === undefined) {
        break;
      }
      if (tok.kind === "word" && tok.text.toLowerCase() === "with") {
        break;
      }
      if (tok.kind === "word" || tok.kind === "quoted") {
        grantees.push(normalizeIdent(tok));
      }
    }
  }
  const broadGrantee = grantees.find((g) => g === "public" || g === "anon");
  if (grantAll || broadGrantee !== undefined) {
    const reason =
      broadGrantee !== undefined
        ? `GRANT to ${broadGrantee} exposes database objects broadly`
        : "GRANT ALL grants excessive privileges";
    findings.push({
      rule: "overly-broad-grant",
      severity: "error",
      message: `${reason}; grant only explicit least-privilege permissions to named roles (SEC-AUTHZ-03).`,
      ...(onObject !== undefined ? { table: onObject } : {}),
    });
  }
  return findings;
}

function lintPublicBucketTokens(tokens: readonly Token[]): Finding[] {
  const first = tokens.at(0);
  if (first?.kind !== "word") {
    return [];
  }
  const head = first.text.toLowerCase();
  if (head === "update") {
    const qn = readQualifiedName(tokens, 1);
    if (qn?.schema !== "storage" || qn.name !== "buckets") {
      return [];
    }
    for (let i = qn.next; i + 2 < tokens.length; i++) {
      const col = tokens.at(i);
      const eq = tokens.at(i + 1);
      const val = tokens.at(i + 2);
      if (
        (col?.kind === "word" || col?.kind === "quoted") &&
        normalizeIdent(col) === "public" &&
        eq?.kind === "punct" &&
        eq.text === "=" &&
        val?.kind === "word" &&
        val.text.toLowerCase() === "true"
      ) {
        return [
          {
            rule: "public-bucket",
            severity: "error",
            message:
              "Storage bucket created/updated with public = true; buckets must be private by default with signed URLs (FR-PS-001).",
            table: "storage.buckets",
          },
        ];
      }
    }
    return [];
  }
  if (
    head === "insert" &&
    tokens.at(1)?.kind === "word" &&
    tokens.at(1)?.text.toLowerCase() === "into"
  ) {
    const qn = readQualifiedName(tokens, 2);
    if (qn?.schema !== "storage" || qn.name !== "buckets") {
      return [];
    }
    let idx = qn.next;
    let publicColPos = -1;
    if (tokens.at(idx)?.kind === "punct" && tokens.at(idx)?.text === "(") {
      idx++;
      let colPos = 0;
      while (idx < tokens.length) {
        const tok = tokens.at(idx);
        if (tok === undefined || (tok.kind === "punct" && tok.text === ")")) {
          idx++;
          break;
        }
        if (tok.kind === "punct" && tok.text === ",") {
          colPos++;
        } else if (
          (tok.kind === "word" || tok.kind === "quoted") &&
          normalizeIdent(tok) === "public"
        ) {
          publicColPos = colPos;
        }
        idx++;
      }
    }
    if (publicColPos === -1) {
      return [];
    }
    while (idx < tokens.length) {
      const tok = tokens.at(idx);
      if (tok?.kind === "word" && tok.text.toLowerCase() === "values") {
        idx++;
        break;
      }
      idx++;
    }
    // Scan each VALUES tuple at depth 1.
    while (idx < tokens.length) {
      const open = tokens.at(idx);
      if (open?.kind !== "punct" || open.text !== "(") {
        idx++;
        continue;
      }
      idx++;
      let depth = 1;
      let valPos = 0;
      while (idx < tokens.length && depth > 0) {
        const tok = tokens.at(idx);
        if (tok === undefined) {
          break;
        }
        if (tok.kind === "punct" && tok.text === "(") {
          depth++;
        } else if (tok.kind === "punct" && tok.text === ")") {
          depth--;
          if (depth === 0) {
            idx++;
            break;
          }
        } else if (depth === 1 && tok.kind === "punct" && tok.text === ",") {
          valPos++;
        } else if (
          depth === 1 &&
          valPos === publicColPos &&
          tok.kind === "word" &&
          tok.text.toLowerCase() === "true"
        ) {
          return [
            {
              rule: "public-bucket",
              severity: "error",
              message:
                "Storage bucket created/updated with public = true; buckets must be private by default with signed URLs (FR-PS-001).",
              table: "storage.buckets",
            },
          ];
        }
        idx++;
      }
    }
  }
  return [];
}

function lintRlsToggleTokens(tokens: readonly Token[]): Finding[] {
  if (
    tokens.at(0)?.kind !== "word" ||
    tokens.at(0)?.text.toLowerCase() !== "alter" ||
    tokens.at(1)?.kind !== "word" ||
    tokens.at(1)?.text.toLowerCase() !== "table"
  ) {
    return [];
  }
  let idx = 2;
  if (
    tokens.at(idx)?.kind === "word" &&
    tokens.at(idx)?.text.toLowerCase() === "if" &&
    tokens.at(idx + 1)?.kind === "word" &&
    tokens.at(idx + 1)?.text.toLowerCase() === "exists"
  ) {
    idx += 2;
  }
  const qn = readQualifiedName(tokens, idx);
  if (qn === null) {
    return [];
  }
  const tableName = qn.schema !== null ? `${qn.schema}.${qn.name}` : qn.name;
  for (let i = qn.next; i + 3 < tokens.length; i++) {
    const t0 = tokens.at(i);
    const t1 = tokens.at(i + 1);
    const t2 = tokens.at(i + 2);
    const t3 = tokens.at(i + 3);
    if (
      t0?.kind === "word" &&
      t0.text.toLowerCase() === "disable" &&
      t1?.kind === "word" &&
      t1.text.toLowerCase() === "row" &&
      t2?.kind === "word" &&
      t2.text.toLowerCase() === "level" &&
      t3?.kind === "word" &&
      t3.text.toLowerCase() === "security"
    ) {
      return [
        {
          rule: "rls-disabled",
          severity: "error",
          message: `Table ${tableName} disables Row Level Security; exposed tables must keep RLS enabled (FR-PS-001, FR-SD-001).`,
          table: tableName,
        },
      ];
    }
  }
  return [];
}

/**
 * Lint one SQL statement. Returns findings (possibly empty — see the
 * header note on what empty does and does not mean).
 */
export function lintSql(value: unknown): Finding[] {
  const statement = checkStatement(value);
  const parsed = parseSource(statement);
  if (parsed?.kind === "view") {
    return lintViewStatement(statement, parsed);
  }
  if (parsed?.kind === "policy") {
    return lintPolicyStatement(statement, parsed);
  }
  if (parsed?.kind === "function") {
    return lintParsedFunction(parsed);
  }
  // Parser could not model it: text heuristics decide (fail closed to the
  // pre-parser behavior, never to "no findings").
  if (isCreateView(statement)) {
    return lintViewStatement(statement, null);
  }
  if (isCreateFunction(statement)) {
    const security = unparsedFunctionSecurity(statement);
    return functionFindings(security.securityDefiner, security.searchPath);
  }
  if (isCreatePolicy(statement)) {
    return lintPolicyStatement(statement, null);
  }
  const tokens = tokenize(statement);
  if (tokens === null) {
    return [];
  }
  return [
    ...lintGrantTokens(tokens),
    ...lintPublicBucketTokens(tokens),
    ...lintRlsToggleTokens(tokens),
  ];
}

/** Split a SQL migration script at top-level `;` tokens (string/dollar-quote safe). */
function splitStatements(sql: string): string[] {
  const tokens = tokenize(sql);
  if (tokens === null) {
    const trimmed = sql.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  }
  const statements: string[] = [];
  let start = 0;
  for (const tok of tokens) {
    if (tok.kind === "punct" && tok.text === ";") {
      const slice = sql.slice(start, tok.end).trim();
      if (slice.length > 0) {
        statements.push(slice);
      }
      start = tok.end;
    }
  }
  const tail = sql.slice(start).trim();
  if (tail.length > 0) {
    statements.push(tail);
  }
  return statements;
}

function createdExposedTable(tokens: readonly Token[]): string | null {
  if (tokens.at(0)?.kind !== "word" || tokens.at(0)?.text.toLowerCase() !== "create") {
    return null;
  }
  let idx = 1;
  const second = tokens.at(idx)?.text.toLowerCase();
  if (second === "temp" || second === "temporary" || second === "unlogged") {
    if (second === "temp" || second === "temporary") {
      return null;
    }
    idx++;
  }
  if (tokens.at(idx)?.kind !== "word" || tokens.at(idx)?.text.toLowerCase() !== "table") {
    return null;
  }
  idx++;
  if (
    tokens.at(idx)?.kind === "word" &&
    tokens.at(idx)?.text.toLowerCase() === "if" &&
    tokens.at(idx + 1)?.kind === "word" &&
    tokens.at(idx + 1)?.text.toLowerCase() === "not" &&
    tokens.at(idx + 2)?.kind === "word" &&
    tokens.at(idx + 2)?.text.toLowerCase() === "exists"
  ) {
    idx += 3;
  }
  const qn = readQualifiedName(tokens, idx);
  if (qn === null || !isExposedSchema(qn.schema)) {
    return null;
  }
  return `${qn.schema ?? "public"}.${qn.name}`;
}

function enabledRlsTable(tokens: readonly Token[]): string | null {
  if (
    tokens.at(0)?.kind !== "word" ||
    tokens.at(0)?.text.toLowerCase() !== "alter" ||
    tokens.at(1)?.kind !== "word" ||
    tokens.at(1)?.text.toLowerCase() !== "table"
  ) {
    return null;
  }
  let idx = 2;
  if (
    tokens.at(idx)?.kind === "word" &&
    tokens.at(idx)?.text.toLowerCase() === "if" &&
    tokens.at(idx + 1)?.kind === "word" &&
    tokens.at(idx + 1)?.text.toLowerCase() === "exists"
  ) {
    idx += 2;
  }
  const qn = readQualifiedName(tokens, idx);
  if (qn === null || !isExposedSchema(qn.schema)) {
    return null;
  }
  for (let i = qn.next; i + 3 < tokens.length; i++) {
    const t0 = tokens.at(i);
    const t1 = tokens.at(i + 1);
    const t2 = tokens.at(i + 2);
    const t3 = tokens.at(i + 3);
    if (
      t0?.kind === "word" &&
      t0.text.toLowerCase() === "enable" &&
      t1?.kind === "word" &&
      t1.text.toLowerCase() === "row" &&
      t2?.kind === "word" &&
      t2.text.toLowerCase() === "level" &&
      t3?.kind === "word" &&
      t3.text.toLowerCase() === "security"
    ) {
      return `${qn.schema ?? "public"}.${qn.name}`;
    }
  }
  return null;
}

/**
 * Lint a multi-statement SQL migration script (FR-PS-001). Runs `lintSql` on
 * every statement and additionally checks that every `CREATE TABLE` in an
 * exposed schema (`public` or unqualified) enables Row Level Security in the
 * same migration script.
 */
export function lintMigrationSql(value: unknown): Finding[] {
  const sql = checkStatement(value);
  const statements = splitStatements(sql);
  const findings: Finding[] = [];
  const createdTables = new Set<string>();
  const rlsEnabledTables = new Set<string>();

  for (const stmt of statements) {
    const tokens = tokenize(stmt);
    if (tokens !== null) {
      const created = createdExposedTable(tokens);
      if (created !== null) {
        createdTables.add(created);
      }
      const enabled = enabledRlsTable(tokens);
      if (enabled !== null) {
        rlsEnabledTables.add(enabled);
      }
    }
    for (const finding of lintSql(stmt)) {
      findings.push(finding);
    }
  }

  for (const table of createdTables) {
    if (!rlsEnabledTables.has(table)) {
      findings.push({
        rule: "rls-disabled",
        severity: "error",
        message: `Table ${table} is created in an exposed schema without ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY (FR-PS-001, FR-SD-001).`,
        table,
      });
    }
  }

  return findings;
}

function checkIndexDef(value: unknown): IndexDef {
  if (typeof value !== "object" || value === null) {
    throw new PolicyLintError();
  }
  const record = value as Record<string, unknown>;
  const { table, columns } = record;
  if (typeof table !== "string" || table.length === 0 || table.length > 128) {
    throw new PolicyLintError();
  }
  if (!Array.isArray(columns) || columns.length === 0 || columns.length > MAX_INDEX_COLUMNS) {
    throw new PolicyLintError();
  }
  for (const column of columns) {
    if (
      typeof column !== "string" ||
      column.length === 0 ||
      column.length > MAX_INDEX_IDENTIFIER_LENGTH
    ) {
      throw new PolicyLintError();
    }
  }
  return { table, columns: columns as string[] };
}

function checkDef(value: unknown): PolicyDef {
  if (typeof value !== "object" || value === null) {
    throw new PolicyLintError();
  }
  const record = value as Record<string, unknown>;
  const { table, operation, definition, indexes } = record;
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
  if (indexes === undefined) {
    return { table, operation, definition: definition as string };
  }
  if (!Array.isArray(indexes) || indexes.length > MAX_INDEXES_PER_DEF) {
    throw new PolicyLintError();
  }
  const checked = indexes.map(checkIndexDef);
  return { table, operation, definition: definition as string, indexes: checked };
}

/**
 * Lint a set of policy definitions, including the cross-policy rules:
 * every table with an UPDATE policy needs a matching SELECT policy
 * (otherwise updates silently affect zero rows), and every `auth.uid()`
 * equality column must lead an index on its table when index metadata is
 * supplied (otherwise reads scan — SRS FR-DB-011).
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
    for (const column of uidColumnsOf(def.definition)) {
      const led = (def.indexes ?? []).some(
        (index) => index.table === def.table && index.columns[0]?.toLowerCase() === column,
      );
      if (!led && def.indexes !== undefined) {
        findings.push({
          rule: "missing-leading-index",
          severity: "warning",
          message: `Column ${column} is compared with auth.uid() but leads no index on ${def.table}; add it as the leading index column or reads will scan.`,
          table: def.table,
        });
      }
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
