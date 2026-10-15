/**
 * `@kestrel/policy-linter` — public surface (P1-E05-T03 partial).
 * Heuristic v1; the parser-based engine replaces these internals later
 * while keeping the `Finding` shape stable.
 */

export { PolicyLintError, lintPolicySet, lintSql } from "./rules.ts";
export type { Finding, IndexDef, PolicyDef, RuleId, Severity } from "./rules.ts";
export { parseSource, tokenize } from "./parse.ts";
export type { ParsedPolicy, ParsedStatement, ParsedView, Token, TokenKind } from "./parse.ts";
export { escapeLiteral, findingsToTap } from "./pgtap.ts";
export type { TapOptions } from "./pgtap.ts";
