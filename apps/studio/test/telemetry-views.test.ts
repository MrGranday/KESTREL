import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  filterAuthUsers,
  filterRequestLogs,
  usagePercent,
  usageSeverity,
} from "../src/lib/telemetry-views.ts";
import type { AuthUserRecord, RequestLogEntry } from "../src/lib/telemetry-views.ts";

const LOGS: readonly RequestLogEntry[] = [
  {
    requestId: "req_1",
    traceId: "tr_1",
    method: "GET",
    path: "/rest/v1/items",
    statusCode: 200,
    durationMs: 10,
    timestampIso: "2026-12-24T10:00:00Z",
    spans: [],
  },
  {
    requestId: "req_2",
    traceId: "tr_2",
    method: "POST",
    path: "/rest/v1/items",
    statusCode: 403,
    durationMs: 5,
    timestampIso: "2026-12-24T10:01:00Z",
    errorCode: "policy.denied",
    spans: [],
  },
];

const USERS: readonly AuthUserRecord[] = [
  {
    id: "usr_1",
    email: "alice@example.com",
    role: "authenticated",
    mfaEnabled: true,
    status: "active",
    lastSignInIso: null,
  },
  {
    id: "usr_2",
    email: "bob@example.com",
    role: "authenticated",
    mfaEnabled: false,
    status: "banned",
    lastSignInIso: null,
  },
];

await describe("studio telemetry views (P1-E07-T02)", async () => {
  await it("computes_usage_percent_and_severity_thresholds", () => {
    assert.equal(usagePercent(50, 100), 50);
    assert.equal(usagePercent(150, 100), 100);
    assert.equal(usagePercent(-1, 100), 0);
    assert.equal(usageSeverity(50, 100), "ok");
    assert.equal(usageSeverity(80, 100), "warn");
    assert.equal(usageSeverity(100, 100), "danger");
  });

  await it("filters_logs_by_error_status_and_trace_query", () => {
    assert.equal(filterRequestLogs(LOGS, false, "").length, 2);
    const errors = filterRequestLogs(LOGS, true, "");
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.requestId, "req_2");
    assert.equal(filterRequestLogs(LOGS, false, "policy.denied").length, 1);
  });

  await it("filters_auth_users_by_email_or_id", () => {
    assert.equal(filterAuthUsers(USERS, "alice").length, 1);
    assert.equal(filterAuthUsers(USERS, "usr_2").length, 1);
    assert.equal(filterAuthUsers(USERS, "nobody").length, 0);
  });
});
