/**
 * Fake clock — docs/standards/TESTING.md §4: time is injected, never real (`Date.now()` in
 * tests is a determinism bug). Starts at a fixed instant; `advance()` moves
 * it forward only (time never flows backwards here).
 */

export const FIXED_START_MS = 1_760_000_000_000;

export interface Clock {
  now(): number;
}

/** Mutable fake clock for tests. Not thread-safe by design (one per test). */
export class FakeClock implements Clock {
  private current: number;

  constructor(startMs: number = FIXED_START_MS) {
    if (!Number.isInteger(startMs) || startMs < 0) {
      throw new Error("Start must be an integer >= 0.");
    }
    this.current = startMs;
  }

  now(): number {
    return this.current;
  }

  /** Move forward by a non-negative integer number of ms. */
  advance(ms: number): void {
    if (!Number.isInteger(ms) || ms < 0) {
      throw new Error("Advance must be an integer >= 0.");
    }
    this.current += ms;
  }
}
