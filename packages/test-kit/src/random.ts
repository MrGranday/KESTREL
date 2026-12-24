/**
 * Deterministic PRNG (mulberry32) — docs/standards/TESTING.md §4: seeded, reproducible
 * fixtures. NOT cryptographic (never for keys, tokens, or IDs that must be
 * unpredictable — those use the OS CSPRNG via `crypto`).
 */

export interface Rng {
  /** Next float in [0, 1). Mutates internal state (one RNG per test). */
  next(): number;
  /** Integer in [0, bound). */
  int(bound: number): number;
  /** Lowercase alphanumeric string of exactly `length`. */
  slug(length: number): string;
}

const SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Create a PRNG from a 32-bit seed. Same seed → same sequence, always. */
export function mulberry32(seed: number): Rng {
  if (!Number.isInteger(seed)) {
    throw new Error("Seed must be an integer.");
  }
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(bound: number): number {
      if (!Number.isInteger(bound) || bound <= 0) {
        throw new Error("Bound must be a positive integer.");
      }
      return Math.floor(next() * bound);
    },
    slug(length: number): string {
      if (!Number.isInteger(length) || length <= 0 || length > 1024) {
        throw new Error("Length must be an integer in 1..1024.");
      }
      let out = "";
      for (let i = 0; i < length; i++) {
        // Reviewed: index is always in [0, 36) by construction; the
        // security/detect-object-injection warning here is known-safe.
        const index = Math.floor(next() * SLUG_ALPHABET.length);
        out += SLUG_ALPHABET[index];
      }
      return out;
    },
  };
}
