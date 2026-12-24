/**
 * `@kestrel/policy-linter` — public surface (P1-E05-T03 partial).
 * The focused parser drives the structural rules; text heuristics remain
 * as a fail-closed fallback. The `Finding` shape stays stable.
 */

export { PolicyLintError, lintMigrationSql, lintPolicySet, lintSql } from "./rules.ts";
export type { Finding, IndexDef, PolicyDef, RuleId, Severity } from "./rules.ts";
export { parseSource, stripComments, tokenize } from "./parse.ts";
export type {
  ParsedFunction,
  ParsedPolicy,
  ParsedStatement,
  ParsedView,
  Token,
  TokenKind,
} from "./parse.ts";
export { escapeLiteral, findingsToTap } from "./pgtap.ts";
export type { TapOptions } from "./pgtap.ts";
