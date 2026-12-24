/**
 * Core accessible component state contracts (`DESIGN_SYSTEM.md` §4, §7, §9).
 *
 * Every component supports loading, empty, error, and permission-denied states,
 * destructive confirmation requiring explicit resource-name typing, and
 * three-part error explanations (what happened, why, what next).
 */

export type AsyncResourceState<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "empty"; readonly nextStep: string }
  | { readonly kind: "ready"; readonly data: T }
  | { readonly kind: "denied"; readonly reason: string; readonly nextStep: string }
  | { readonly kind: "error"; readonly what: string; readonly why: string; readonly nextStep: string };

export type StatusChipTone =
  | "healthy"
  | "degraded"
  | "provisioning"
  | "hibernating"
  | "suspended"
  | "capped"
  | "failed";

export interface DestructiveConfirmSpec {
  readonly resourceName: string;
  readonly affectedCount: number;
  readonly restorePointAvailable: boolean;
  readonly typedValue: string;
}

/**
 * Destructive dialogs require exact resource-name match and never auto-focus
 * the destructive action (`DESIGN_SYSTEM.md` §4).
 */
export function canConfirmDestructive(spec: DestructiveConfirmSpec): boolean {
  return spec.resourceName.length > 0 && spec.typedValue === spec.resourceName;
}

/** Format a three-part accessible error summary (`DESIGN_SYSTEM.md` §7). */
export function formatThreePartError(
  what: string,
  why: string,
  nextStep: string,
  requestId?: string,
): string {
  const base = `What happened: ${what} Why: ${why} What to do: ${nextStep}`;
  return requestId !== undefined && requestId.length > 0
    ? `${base} (Request ID: ${requestId})`
    : base;
}

export function chipAriaLabel(tone: StatusChipTone): string {
  return `Status: ${tone}`;
}
