/**
 * Number formatting — docs/standards/DESIGN_SYSTEM.md §7: show units and periods, money
 * with currency. Pure helpers (node:test-covered); locale-aware via
 * Intl, deterministic for the `en` default used in tests.
 */

/** e.g. `2.3 GB of 5 GB`. Units binary (1024-based), one decimal. */
export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Bytes must be a finite number >= 0.");
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let scaled = value;
  let unit = units[0] ?? "B";
  for (const candidate of units) {
    unit = candidate;
    if (scaled < 1024 || candidate === "TB") {
      break;
    }
    scaled /= 1024;
  }
  const rounded = Math.round(scaled * 10) / 10;
  return `${String(rounded)} ${unit}`;
}

/** Integer cents → e.g. `$12.50`. Never floats for money (ARCHITECTURE §9). */
export function formatMoneyCents(cents: number, currency = "USD"): string {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error("Cents must be an integer >= 0.");
  }
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
  }).format(cents / 100);
}
