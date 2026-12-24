/**
 * Studio P1-E07-T02 domain helpers: Auth users, request trace logs,
 * usage/spend-cap meters, and API key settings.
 *
 * All values are integer-based (no floats for money/usage — ARCHITECTURE.md §9),
 * secrets are never displayed in full (SEC-SEC-01), and failed requests link
 * directly to their trace waterfall (P1-E07-T02 acceptance).
 */

export interface AuthUserRecord {
  readonly id: string;
  readonly email: string;
  readonly role: "authenticated" | "anon";
  readonly mfaEnabled: boolean;
  readonly status: "active" | "banned";
  readonly lastSignInIso: string | null;
}

export interface TraceSpan {
  readonly spanId: string;
  readonly service: "gateway" | "data-api" | "auth" | "postgres";
  readonly operation: string;
  readonly durationMs: number;
  readonly status: "ok" | "error";
}

export interface RequestLogEntry {
  readonly requestId: string;
  readonly traceId: string;
  readonly method: "GET" | "POST" | "PATCH" | "DELETE";
  readonly path: string;
  readonly statusCode: number;
  readonly durationMs: number;
  readonly timestampIso: string;
  readonly errorCode?: string;
  readonly spans: readonly TraceSpan[];
}

export interface UsageMetric {
  readonly id: string;
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly unit: "requests" | "bytes" | "ms" | "users";
}

export interface KeyMetadataView {
  readonly id: string;
  readonly name: string;
  readonly kind: "publishable" | "secret";
  readonly prefix: string;
  readonly status: "active" | "retiring" | "revoked";
  readonly createdAtIso: string;
}

export function usagePercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0 || used < 0) {
    return 0;
  }
  return Math.min(100, Math.round((used / limit) * 100));
}

export function usageSeverity(used: number, limit: number): "ok" | "warn" | "danger" {
  const pct = usagePercent(used, limit);
  if (pct >= 100) {
    return "danger";
  }
  if (pct >= 80) {
    return "warn";
  }
  return "ok";
}

/** Filter request logs by status class (`all`, `errors`, `ok`) and search text. */
export function filterRequestLogs(
  logs: readonly RequestLogEntry[],
  onlyErrors: boolean,
  query: string,
): readonly RequestLogEntry[] {
  const needle = query.trim().toLowerCase();
  return logs.filter((entry) => {
    if (onlyErrors && entry.statusCode < 400) {
      return false;
    }
    if (needle === "") {
      return true;
    }
    return (
      entry.requestId.toLowerCase().includes(needle) ||
      entry.path.toLowerCase().includes(needle) ||
      (entry.errorCode?.toLowerCase().includes(needle) ?? false)
    );
  });
}

/** Filter auth users by email or ID without leaking raw tokens. */
export function filterAuthUsers(
  users: readonly AuthUserRecord[],
  query: string,
): readonly AuthUserRecord[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return users;
  }
  return users.filter(
    (u) => u.email.toLowerCase().includes(needle) || u.id.toLowerCase().includes(needle),
  );
}
