/**
 * Studio message catalogue and Simple/Developer mode glossary
 * (docs/standards/DESIGN_SYSTEM.md §5, §7, §10).
 *
 * Every user-visible label lives here rather than being hard-coded across
 * components. Supports switching between Simple Mode (plain-language terms)
 * and Developer Mode (technical Postgres/API terms) on the same objects.
 */

export type StudioMode = "simple" | "developer";

export type StudioSection =
  "home" | "tables" | "sql" | "auth" | "logs" | "usage" | "settings" | "api-docs" | "security";

export interface ModeCopy {
  readonly tablesLabel: string;
  readonly rowSingular: string;
  readonly rowPlural: string;
  readonly policyLabel: string;
  readonly sqlLabel: string;
  readonly authLabel: string;
  readonly logsLabel: string;
  readonly usageLabel: string;
  readonly settingsLabel: string;
  readonly advisorsLabel: string;
  readonly apiDocsLabel: string;
}

const SIMPLE_COPY: ModeCopy = {
  tablesLabel: "Lists of things",
  rowSingular: "item",
  rowPlural: "items",
  policyLabel: "Who can see or change this",
  sqlLabel: "Advanced query",
  authLabel: "Users & sign-in",
  logsLabel: "Activity",
  usageLabel: "Usage & spend cap",
  settingsLabel: "Project settings",
  advisorsLabel: "Safety check",
  apiDocsLabel: "App connection",
};

const DEVELOPER_COPY: ModeCopy = {
  tablesLabel: "Table editor",
  rowSingular: "row",
  rowPlural: "rows",
  policyLabel: "RLS policy",
  sqlLabel: "SQL editor",
  authLabel: "Auth users",
  logsLabel: "Logs & traces",
  usageLabel: "Usage & billing",
  settingsLabel: "Settings",
  advisorsLabel: "Security advisors",
  apiDocsLabel: "API docs",
};

/** Return the terminology set for the active depth mode. */
export function copyForMode(mode: StudioMode): ModeCopy {
  return mode === "simple" ? SIMPLE_COPY : DEVELOPER_COPY;
}

export const STUDIO_STRINGS = {
  appName: "Kestrel Studio",
  skipToMain: "Skip to main content",
  navLandmark: "Primary navigation",
  commandPaletteTrigger: "Command palette",
  commandPaletteShortcut: "Ctrl+K",
  commandPalettePlaceholder: "Search views, tables, or actions…",
  commandPaletteEmpty: "No matching commands.",
  modeSimple: "Simple",
  modeDeveloper: "Developer",
  themeLight: "Light",
  themeDark: "Dark",
  envLabel: "Environment",
  envProduction: "production",
  envLocal: "local",
  healthChecking: "Checking backend health…",
  healthOkPrefix: "Backend healthy",
  healthErrorWhat: "The backend could not be reached or answered unexpectedly.",
  healthErrorWhy: "The control plane may be stopped or unreachable on the configured URL.",
  healthErrorNext: "Start the control plane and reload this page.",
  prodReadOnlyBanner:
    "Read-only default is active on production. Enable write mode explicitly to run mutations.",
  prodWriteToggle: "Allow writes in production",
  sqlRunShortcut: "Run (Ctrl+Enter)",
  sqlEmptyError: "Enter a SQL statement before running.",
  sqlBlockedReadOnly:
    "Write and DDL statements are blocked while production read-only mode is active.",
  sqlMissingWhereTitle: "Missing WHERE clause",
  sqlMissingWhereDetail:
    "UPDATE and DELETE statements without a WHERE clause affect every row in the table.",
  sqlConfirmTitle: "Confirm destructive SQL",
  sqlConfirmPromptPrefix: "Type the target name to confirm:",
  sqlConfirmAction: "Execute statement",
  sqlCancelAction: "Cancel",
  stateLoading: "Loading records…",
  stateEmptyTitle: "No items yet",
  stateEmptyNext: "Insert a record or adjust your active filters.",
  stateDeniedTitle: "Permission denied",
  stateDeniedWhy: "Your current role does not have Row Level Security access to this table.",
  stateDeniedNext: "Review the table's access policies or switch to an authorised role.",
  stateErrorTitle: "Could not load records",
  stateErrorNext: "Check your connection and retry.",
  copyCliLabel: "Copy CLI command",
  copiedLabel: "Copied",
} as const;
