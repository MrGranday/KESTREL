/**
 * Command Palette registry and keyboard navigation (DESIGN_SYSTEM.md §3).
 *
 * Pure and deterministic: filters commands by case-insensitive substring
 * match and computes wrapped Next/Previous cursor indices.
 */

import type { StudioSection } from "./i18n.ts";

export interface PaletteCommand {
  readonly id: string;
  readonly label: string;
  readonly category: string;
  readonly cliEquivalent: string;
  readonly section?: StudioSection;
  readonly actionId?: "toggle-mode" | "toggle-theme" | "toggle-prod-readonly";
}

export const DEFAULT_COMMANDS: readonly PaletteCommand[] = [
  {
    id: "nav-home",
    label: "Go to Project Home",
    category: "Navigation",
    cliEquivalent: "kestrel status",
    section: "home",
  },
  {
    id: "nav-tables",
    label: "Open Table Editor",
    category: "Navigation",
    cliEquivalent: "kestrel status --json",
    section: "tables",
  },
  {
    id: "nav-sql",
    label: "Open SQL Editor",
    category: "Navigation",
    cliEquivalent: "kestrel migrate plan",
    section: "sql",
  },
  {
    id: "nav-auth",
    label: "Open Auth Users",
    category: "Navigation",
    cliEquivalent: "kestrel status",
    section: "auth",
  },
  {
    id: "nav-logs",
    label: "Open Logs & Traces",
    category: "Navigation",
    cliEquivalent: "kestrel status --json",
    section: "logs",
  },
  {
    id: "nav-usage",
    label: "Open Usage & Spend Cap",
    category: "Navigation",
    cliEquivalent: "kestrel status",
    section: "usage",
  },
  {
    id: "nav-settings",
    label: "Open Project Settings & Keys",
    category: "Navigation",
    cliEquivalent: "kestrel status",
    section: "settings",
  },
  {
    id: "nav-api-docs",
    label: "View API Docs & Snippets",
    category: "Navigation",
    cliEquivalent: "kestrel completions bash",
    section: "api-docs",
  },
  {
    id: "nav-security",
    label: "Open Security Advisors",
    category: "Navigation",
    cliEquivalent: "kestrel migrate drift --applied 1",
    section: "security",
  },
  {
    id: "act-mode",
    label: "Switch Simple / Developer Mode",
    category: "Preferences",
    cliEquivalent: "kestrel status",
    actionId: "toggle-mode",
  },
  {
    id: "act-theme",
    label: "Toggle Light / Dark Theme",
    category: "Preferences",
    cliEquivalent: "kestrel status",
    actionId: "toggle-theme",
  },
  {
    id: "act-readonly",
    label: "Toggle Production Read-Only Guard",
    category: "Safety",
    cliEquivalent: "kestrel migrate plan",
    actionId: "toggle-prod-readonly",
  },
];

/** Filter commands by substring across label, category, or CLI command. */
export function filterCommands(
  commands: readonly PaletteCommand[],
  query: string,
): readonly PaletteCommand[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return commands;
  }
  return commands.filter(
    (cmd) =>
      cmd.label.toLowerCase().includes(needle) ||
      cmd.category.toLowerCase().includes(needle) ||
      cmd.cliEquivalent.toLowerCase().includes(needle),
  );
}

/** Wrap selection index on ArrowUp / ArrowDown. */
export function stepSelection(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) {
    return 0;
  }
  return (((current + delta) % count) + count) % count;
}
