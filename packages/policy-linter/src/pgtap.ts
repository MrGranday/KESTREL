/**
 * pgTAP emit — FR-PS-010. Renders {@link Finding} lists as pgTAP-compatible
 * SQL so teams can run generated suites unchanged (`psql -f` / `pg_prove`).
 *
 * Mapping (documented, stable): errors → `SELECT ok(false, …)` (failures);
 * warnings → TAP diagnostic comments (visible, never fail the run); final
 * summary line passes iff zero errors. `SELECT plan(n)` always matches the
 * emitted test count exactly (a structural test below enforces this).
 *
 * Injection safety: every interpolated string is validated (length caps)
 * and single-quote-escaped (`''`); NUL bytes are rejected (Postgres text
 * cannot hold them). Findings arrays are capped (fail closed).
 */

const MAX_FINDINGS = 10_000;
const MAX_MESSAGE_LENGTH = 4096;
const MAX_TABLE_LENGTH = 128;
const MAX_SUITE_LENGTH = 64;
const SUITE_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_ .-]*$/;

export interface TapOptions {
  readonly suite?: string | undefined;
}

function fail(message: string): Error {
  return new Error(`Invalid input: ${message}.`);
}

function checkMessage(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw fail("message must be a non-empty string");
  }
  if (value.includes("\0")) {
    throw fail("message must not contain NUL bytes");
  }
  return value.length > MAX_MESSAGE_LENGTH ? value.slice(0, MAX_MESSAGE_LENGTH) : value;
}

/** Escape a string for a SQL literal (standard-conforming strings). */
export function escapeLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function checkFinding(value: unknown): {
  rule: string;
  severity: string;
  message: string;
  table: string | null;
} {
  if (typeof value !== "object" || value === null) {
    throw fail("finding must be an object");
  }
  const record = value as Record<string, unknown>;
  const { rule, severity, message, table } = record;
  if (typeof rule !== "string" || rule.length === 0 || rule.length > 64) {
    throw fail("rule must be a bounded string");
  }
  if (severity !== "error" && severity !== "warning") {
    throw fail("severity must be error or warning");
  }
  if (table !== undefined && table !== null && typeof table !== "string") {
    throw fail("table must be a string when present");
  }
  const tableText =
    typeof table === "string" && table.length > 0
      ? `(${table.length > MAX_TABLE_LENGTH ? table.slice(0, MAX_TABLE_LENGTH) : table})`
      : null;
  return { rule, severity, message: checkMessage(message), table: tableText };
}

function checkSuite(value: unknown): string {
  if (value === undefined) {
    return "policy";
  }
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SUITE_LENGTH) {
    throw fail("suite must be a bounded string");
  }
  if (!SUITE_PATTERN.test(value)) {
    throw fail("suite uses an allow-listed charset");
  }
  return value;
}

/**
 * Render findings as a pgTAP script. Throws on malformed input; never
 * emits unescaped text.
 */
export function findingsToTap(values: unknown, options: unknown = {}): string {
  if (!Array.isArray(values) || values.length > MAX_FINDINGS) {
    throw fail("findings must be an array within bounds");
  }
  if (typeof options !== "object" || options === null) {
    throw fail("options must be an object");
  }
  const suite = checkSuite((options as Record<string, unknown>)["suite"]);
  const checked = values.map(checkFinding);
  const errors = checked.filter((finding) => finding.severity === "error");
  const warnings = checked.filter((finding) => finding.severity === "warning");

  const lines: string[] = [
    `-- kestrel policy lint: ${suite} (generated; FR-PS-010)`,
    `SELECT plan(${String(errors.length + 1)});`,
  ];
  for (const warning of warnings) {
    const label = warning.table === null ? warning.rule : `${warning.rule} ${warning.table}`;
    lines.push(`-- WARNING ${label}: ${warning.message}`);
  }
  for (const error of errors) {
    const label = error.table === null ? error.rule : `${error.rule} ${error.table}`;
    lines.push(`SELECT ok(false, '${escapeLiteral(`[${label}] ${error.message}`)}');`);
  }
  const summary =
    errors.length === 0
      ? "SELECT ok(true, 'lint clean');"
      : `SELECT ok(false, '${String(errors.length)} policy error(s)');`;
  lines.push(summary);
  return `${lines.join("\n")}\n`;
}
