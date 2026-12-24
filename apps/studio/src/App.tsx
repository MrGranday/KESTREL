import { useEffect, useState } from "react";
import { ApiDocsView } from "./components/ApiDocsView.tsx";
import { AuthUsersView } from "./components/AuthUsersView.tsx";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { LogsTracesView } from "./components/LogsTracesView.tsx";
import { SecurityAdvisorsView } from "./components/SecurityAdvisorsView.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { SqlEditor } from "./components/SqlEditor.tsx";
import { TableEditor } from "./components/TableEditor.tsx";
import { UsageView } from "./components/UsageView.tsx";
import { DEFAULT_COMMANDS } from "./lib/command-palette.ts";
import type { PaletteCommand } from "./lib/command-palette.ts";
import { fetchHealth, parseBaseUrl } from "./lib/health.ts";
import type { StudioMode, StudioSection } from "./lib/i18n.ts";
import { STUDIO_STRINGS, copyForMode } from "./lib/i18n.ts";
import type { TableMeta } from "./lib/table-browser.ts";
import type {
  AuthUserRecord,
  KeyMetadataView,
  RequestLogEntry,
  UsageMetric,
} from "./lib/telemetry-views.ts";

type HealthState =
  | { readonly kind: "loading" }
  | { readonly kind: "ok"; readonly requestId: string }
  | { readonly kind: "error"; readonly detail: string };

const DEFAULT_API_BASE = "http://127.0.0.1:3001";

const SAMPLE_TABLES: readonly TableMeta[] = [
  {
    schema: "public",
    name: "items",
    rlsEnabled: true,
    columns: [
      { name: "id", type: "uuid", nullable: false, isPrimaryKey: true },
      { name: "title", type: "text", nullable: false, isPrimaryKey: false },
      { name: "status", type: "text", nullable: false, isPrimaryKey: false },
    ],
  },
  {
    schema: "public",
    name: "audit_events",
    rlsEnabled: true,
    columns: [
      { name: "id", type: "uuid", nullable: false, isPrimaryKey: true },
      { name: "actor", type: "text", nullable: false, isPrimaryKey: false },
      { name: "action", type: "text", nullable: false, isPrimaryKey: false },
    ],
  },
];

const SAMPLE_USERS: readonly AuthUserRecord[] = [
  {
    id: "usr_019412a00001",
    email: "alice@example.com",
    role: "authenticated",
    mfaEnabled: true,
    status: "active",
    lastSignInIso: "2026-12-24T09:15:00Z",
  },
  {
    id: "usr_019412a00002",
    email: "bob@example.com",
    role: "authenticated",
    mfaEnabled: false,
    status: "active",
    lastSignInIso: "2026-12-23T18:40:00Z",
  },
];

const SAMPLE_LOGS: readonly RequestLogEntry[] = [
  {
    requestId: "req_019412a00010",
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    method: "GET",
    path: "/rest/v1/items?limit=25",
    statusCode: 200,
    durationMs: 12,
    timestampIso: "2026-12-24T10:12:00Z",
    spans: [
      { spanId: "sp_1", service: "gateway", operation: "verify_key", durationMs: 2, status: "ok" },
      {
        spanId: "sp_2",
        service: "data-api",
        operation: "plan_and_exec",
        durationMs: 4,
        status: "ok",
      },
      { spanId: "sp_3", service: "postgres", operation: "select_rls", durationMs: 6, status: "ok" },
    ],
  },
  {
    requestId: "req_019412a00011",
    traceId: "7b21a4c890123456789abcdef0123456",
    method: "POST",
    path: "/rest/v1/items",
    statusCode: 403,
    durationMs: 8,
    timestampIso: "2026-12-24T10:14:30Z",
    errorCode: "policy.denied",
    spans: [
      { spanId: "sp_4", service: "gateway", operation: "verify_key", durationMs: 2, status: "ok" },
      {
        spanId: "sp_5",
        service: "postgres",
        operation: "rls_check",
        durationMs: 6,
        status: "error",
      },
    ],
  },
];

const SAMPLE_USAGE: readonly UsageMetric[] = [
  { id: "requests", label: "API Requests", used: 42_500, limit: 100_000, unit: "requests" },
  {
    id: "egress",
    label: "Egress Bandwidth",
    used: 850_000_000,
    limit: 1_000_000_000,
    unit: "bytes",
  },
  { id: "db", label: "Database Storage", used: 120_000_000, limit: 500_000_000, unit: "bytes" },
  { id: "mau", label: "Auth Monthly Active Users", used: 120, limit: 10_000, unit: "users" },
];

const SAMPLE_KEYS: readonly KeyMetadataView[] = [
  {
    id: "key_019412a00001",
    name: "web-client",
    kind: "publishable",
    prefix: "sb_publishable_a1b2",
    status: "active",
    createdAtIso: "2026-12-20T12:00:00Z",
  },
  {
    id: "key_019412a00002",
    name: "backend-worker",
    kind: "secret",
    prefix: "sb_secret_c3d4",
    status: "active",
    createdAtIso: "2026-12-20T12:05:00Z",
  },
];

function apiBase(): URL {
  const raw: unknown = import.meta.env["VITE_API_BASE_URL"];
  return parseBaseUrl(typeof raw === "string" && raw !== "" ? raw : DEFAULT_API_BASE);
}

/**
 * Kestrel Studio v1 shell (P1-E07-T01): App shell, Command Palette,
 * Simple/Developer depth toggle, Table Editor, SQL Editor with prod read-only
 * guard, API Docs snippets, and Security Advisors.
 */
export function App(): React.JSX.Element {
  const [base] = useState<URL | null>(() => {
    try {
      return apiBase();
    } catch {
      return null;
    }
  });
  const [health, setHealth] = useState<HealthState>(() =>
    base === null
      ? { kind: "error", detail: "The API address is misconfigured." }
      : { kind: "loading" },
  );
  const [section, setSection] = useState<StudioSection>("home");
  const [mode, setMode] = useState<StudioMode>("developer");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [isProduction, setIsProduction] = useState<boolean>(true);
  const [readOnlyProd, setReadOnlyProd] = useState<boolean>(true);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (base === null) {
      return;
    }
    const controller = new AbortController();
    fetchHealth(base)
      .then((status) => {
        if (controller.signal.aborted) {
          return;
        }
        if (status.ok) {
          setHealth({ kind: "ok", requestId: status.requestId });
        } else {
          setHealth({ kind: "error", detail: STUDIO_STRINGS.healthErrorWhat });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHealth({ kind: "error", detail: STUDIO_STRINGS.healthErrorWhat });
        }
      });
    return () => controller.abort();
  }, [base]);

  const copy = copyForMode(mode);

  const handlePaletteSelect = (cmd: PaletteCommand): void => {
    if (cmd.section !== undefined) {
      setSection(cmd.section);
      return;
    }
    if (cmd.actionId === "toggle-mode") {
      setMode((m) => (m === "simple" ? "developer" : "simple"));
    } else if (cmd.actionId === "toggle-theme") {
      setTheme((t) => (t === "light" ? "dark" : "light"));
    } else if (cmd.actionId === "toggle-prod-readonly") {
      setReadOnlyProd((r) => !r);
    }
  };

  const navItems: readonly { readonly id: StudioSection; readonly label: string }[] = [
    { id: "home", label: "Project Home" },
    { id: "tables", label: copy.tablesLabel },
    { id: "sql", label: copy.sqlLabel },
    { id: "auth", label: copy.authLabel },
    { id: "logs", label: copy.logsLabel },
    { id: "usage", label: copy.usageLabel },
    { id: "api-docs", label: copy.apiDocsLabel },
    { id: "security", label: copy.advisorsLabel },
    { id: "settings", label: copy.settingsLabel },
  ];

  return (
    <div className="studio-shell">
      <a href="#studio-main-content" className="skip-link">
        {STUDIO_STRINGS.skipToMain}
      </a>

      <header className="studio-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <strong>{STUDIO_STRINGS.appName}</strong>
          <button
            type="button"
            className="chip"
            onClick={() => setIsProduction((p) => !p)}
            aria-label={STUDIO_STRINGS.envLabel}
          >
            {STUDIO_STRINGS.envLabel}:{" "}
            {isProduction ? STUDIO_STRINGS.envProduction : STUDIO_STRINGS.envLocal}
          </button>
          {health.kind === "ok" && <span className="chip chip-ok">healthy</span>}
          {health.kind === "loading" && <span className="chip">checking…</span>}
          {health.kind === "error" && <span className="chip chip-danger">offline</span>}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button type="button" className="btn" onClick={() => setPaletteOpen(true)}>
            {STUDIO_STRINGS.commandPaletteTrigger} ({STUDIO_STRINGS.commandPaletteShortcut})
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setMode((m) => (m === "simple" ? "developer" : "simple"))}
          >
            Mode: {mode === "simple" ? STUDIO_STRINGS.modeSimple : STUDIO_STRINGS.modeDeveloper}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? STUDIO_STRINGS.themeDark : STUDIO_STRINGS.themeLight}
          </button>
        </div>
      </header>

      <nav className="studio-nav" aria-label={STUDIO_STRINGS.navLandmark}>
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className="btn"
            aria-current={section === item.id ? "page" : undefined}
            onClick={() => setSection(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main id="studio-main-content" className="studio-main" tabIndex={-1}>
        {section === "home" && (
          <section className="card" aria-label="Project Home">
            <h1>{STUDIO_STRINGS.appName}</h1>
            {health.kind === "loading" && <p role="status">{STUDIO_STRINGS.healthChecking}</p>}
            {health.kind === "ok" && (
              <p role="status">
                {STUDIO_STRINGS.healthOkPrefix}. Request{" "}
                <code className="mono">{health.requestId}</code>
              </p>
            )}
            {health.kind === "error" && (
              <div role="alert" className="card">
                <p>What happened: {health.detail}</p>
                <p>Why: {STUDIO_STRINGS.healthErrorWhy}</p>
                <p>What to do: {STUDIO_STRINGS.healthErrorNext}</p>
              </div>
            )}
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "12px" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setSection("tables")}
              >
                Open {copy.tablesLabel}
              </button>
              <button type="button" className="btn" onClick={() => setSection("sql")}>
                Open {copy.sqlLabel}
              </button>
              <button type="button" className="btn" onClick={() => setSection("security")}>
                Check {copy.advisorsLabel}
              </button>
            </div>
          </section>
        )}

        {section === "tables" && <TableEditor mode={mode} tables={SAMPLE_TABLES} />}

        {section === "sql" && (
          <SqlEditor
            mode={mode}
            isProduction={isProduction}
            readOnlyProd={readOnlyProd}
            onToggleReadOnlyProd={() => setReadOnlyProd((r) => !r)}
          />
        )}

        {section === "api-docs" && base !== null && (
          <ApiDocsView mode={mode} baseUrl={base} tables={SAMPLE_TABLES} />
        )}

        {section === "auth" && <AuthUsersView mode={mode} users={SAMPLE_USERS} />}

        {section === "logs" && <LogsTracesView mode={mode} logs={SAMPLE_LOGS} />}

        {section === "usage" && (
          <UsageView mode={mode} metrics={SAMPLE_USAGE} spendCents={1250} spendCapCents={2500} />
        )}

        {section === "settings" && (
          <SettingsView
            mode={mode}
            projectRef="abcdefghijklmnopqrst"
            region="eu-central-1"
            keys={SAMPLE_KEYS}
          />
        )}

        {section === "security" && <SecurityAdvisorsView mode={mode} tables={SAMPLE_TABLES} />}
      </main>

      <CommandPalette
        open={paletteOpen}
        commands={DEFAULT_COMMANDS}
        onClose={() => setPaletteOpen(false)}
        onSelect={handlePaletteSelect}
      />
    </div>
  );
}
