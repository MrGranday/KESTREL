/**
 * Semantic design tokens for Kestrel Studio (`DESIGN_SYSTEM.md` §2).
 *
 * Defines light and dark themes using semantic roles rather than raw colors,
 * plus 4-pt spacing scale, typography, and WCAG 2.2 AA contrast metadata.
 */

export type ThemeName = "light" | "dark";

export interface SemanticTokens {
  readonly bgCanvas: string;
  readonly bgSurface: string;
  readonly bgRaised: string;
  readonly fgPrimary: string;
  readonly fgSecondary: string;
  readonly fgInverse: string;
  readonly borderSubtle: string;
  readonly borderStrong: string;
  readonly accentPrimary: string;
  readonly statusSuccess: string;
  readonly statusWarning: string;
  readonly statusDanger: string;
  readonly statusInfo: string;
  readonly focusRing: string;
}

export const LIGHT_TOKENS: SemanticTokens = {
  bgCanvas: "#f8fafc",
  bgSurface: "#ffffff",
  bgRaised: "#f1f5f9",
  fgPrimary: "#0f172a",
  fgSecondary: "#475569",
  fgInverse: "#ffffff",
  borderSubtle: "#e2e8f0",
  borderStrong: "#94a3b8",
  accentPrimary: "#0f766e",
  statusSuccess: "#15803d",
  statusWarning: "#b45309",
  statusDanger: "#b91c1c",
  statusInfo: "#0369a1",
  focusRing: "#0d9488",
};

export const DARK_TOKENS: SemanticTokens = {
  bgCanvas: "#0b1120",
  bgSurface: "#111827",
  bgRaised: "#1e293b",
  fgPrimary: "#f8fafc",
  fgSecondary: "#cbd5e1",
  fgInverse: "#0f172a",
  borderSubtle: "#1f2937",
  borderStrong: "#475569",
  accentPrimary: "#14b8a6",
  statusSuccess: "#4ade80",
  statusWarning: "#fbbf24",
  statusDanger: "#f87171",
  statusInfo: "#38bdf8",
  focusRing: "#2dd4bf",
};

export const SPACING_GRID_PX = [4, 8, 12, 16, 24, 32, 48] as const;
export const TYPE_SCALE_PX = [12, 14, 16, 20, 24, 32] as const;

export function tokensForTheme(theme: ThemeName): SemanticTokens {
  return theme === "dark" ? DARK_TOKENS : LIGHT_TOKENS;
}

/**
 * Render semantic tokens into CSS custom properties (`--bg-canvas`, etc.)
 * with no unvalidated interpolation.
 */
export function toCssVariables(tokens: SemanticTokens): Readonly<Record<string, string>> {
  return {
    "--bg-canvas": tokens.bgCanvas,
    "--bg-surface": tokens.bgSurface,
    "--bg-raised": tokens.bgRaised,
    "--fg-primary": tokens.fgPrimary,
    "--fg-secondary": tokens.fgSecondary,
    "--fg-inverse": tokens.fgInverse,
    "--border-subtle": tokens.borderSubtle,
    "--border-strong": tokens.borderStrong,
    "--accent-primary": tokens.accentPrimary,
    "--status-success": tokens.statusSuccess,
    "--status-warning": tokens.statusWarning,
    "--status-danger": tokens.statusDanger,
    "--status-info": tokens.statusInfo,
    "--focus-ring": tokens.focusRing,
  };
}
