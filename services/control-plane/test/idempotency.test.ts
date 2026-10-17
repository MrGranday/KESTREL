import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { DEFAULT_WINDOW_MS, IdempotencyStore } from "../src/idempotency.ts";

function assertInputError(fn: () => unknown, hint: string): void {
  assert.throws(
    fn,
    (error: unknown) => error instanceof InputError && error.code === "control.bad_request",
    hint,
  );
}

await describe("control-plane idempotency store (SRS §11.4, FR-PL-003)", async () => {
  await it("fr_pl_003__first_begin_starts_and_replay_returns_stored_response", () => {
    const store = new IdempotencyStore();
    assert.deepEqual(store.begin("proj", "k1", "h1", 0), { kind: "started" });
    assert.equal(store.complete("proj", "k1", "the-response", 10), true);
    assert.deepEqual(store.begin("proj", "k1", "h1", 20), {
      kind: "replay",
      response: "the-response",
    });
  });

  await it("fr_api_012__same_key_different_hash_is_a_conflict", () => {
    const store = new IdempotencyStore();
    store.begin("proj", "k1", "h1", 0);
    assert.deepEqual(store.begin("proj", "k1", "h2", 1), { kind: "conflict" });
  });

  await it("fr_api_012__key_in_flight_is_in_progress_not_restarted", () => {
    const store = new IdempotencyStore();
    assert.deepEqual(store.begin("proj", "k1", "h1", 0), { kind: "started" });
    assert.deepEqual(store.begin("proj", "k1", "h1", 1), { kind: "in_progress" });
  });

  await it("fr_api_012__entry_expires_after_the_window", () => {
    const store = new IdempotencyStore(1000);
    store.begin("s", "k", "h", 0);
    store.complete("s", "k", "old", 0);
    // Exactly on the deadline is expired (window is half-open).
    assert.deepEqual(store.begin("s", "k", "h", 1000), { kind: "started" });
    assert.equal(store.complete("s", "k", "new", 1000), true);
    assert.deepEqual(store.begin("s", "k", "h", 1001), { kind: "replay", response: "new" });
  });

  await it("fr_api_012__complete_after_expiry_is_a_noop_false", () => {
    const store = new IdempotencyStore(1000);
    store.begin("s", "k", "h", 0);
    assert.equal(store.complete("s", "k", "x", 5000), false);
    // Unknown key is also a no-op.
    assert.equal(store.complete("s", "never-begun", "x", 0), false);
  });

  await it("fr_api_012__scopes_are_independent", () => {
    const store = new IdempotencyStore();
    assert.deepEqual(store.begin("a", "k", "h", 0), { kind: "started" });
    assert.deepEqual(store.begin("b", "k", "h", 0), { kind: "started" });
  });

  await it("sec_code_07__entries_are_bounded_and_the_oldest_is_evicted", () => {
    const store = new IdempotencyStore(10_000, 2);
    store.begin("s", "a", "h", 0);
    store.begin("s", "b", "h", 0);
    store.begin("s", "c", "h", 0); // evicts "a"
    assert.deepEqual(store.begin("s", "b", "h", 0), { kind: "in_progress" });
    assert.deepEqual(store.begin("s", "c", "h", 0), { kind: "in_progress" });
    assert.deepEqual(store.begin("s", "a", "h", 0), { kind: "started" });
  });

  await it("sec_code_08__invalid_inputs_fail_closed", () => {
    assertInputError(() => new IdempotencyStore(0), "zero window");
    assertInputError(() => new IdempotencyStore(-1), "negative window");
    assertInputError(() => new IdempotencyStore(1.5), "fractional window");
    assertInputError(() => new IdempotencyStore(DEFAULT_WINDOW_MS, 0), "zero cap");
    assertInputError(() => new IdempotencyStore(DEFAULT_WINDOW_MS, 10_001), "cap above max");

    const store = new IdempotencyStore();
    assertInputError(() => store.begin("", "k", "h", 0), "empty scope");
    assertInputError(() => store.begin("s", "k".repeat(129), "h", 0), "long key");
    assertInputError(() => store.begin("s", "k", "", 0), "empty hash");
    assertInputError(() => store.begin("s", "k", "h", Number.NaN), "NaN now");
    assertInputError(() => store.begin("s", "k", "h", -1), "negative now");
    assertInputError(() => store.begin(42, "k", "h", 0), "non-string scope");
    assertInputError(() => store.complete("s", "k", 42, 0), "non-string response");
    assertInputError(() => store.complete("s", "k", "x".repeat(1_048_577), 0), "huge response");
  });

  await it("sec_code_08__entry_id_separator_cannot_be_forged", () => {
    const store = new IdempotencyStore();
    // A NUL in scope or key would collide ("scope\u0000key"); it is rejected.
    assertInputError(() => store.begin("a\u0000b", "c", "h", 0), "NUL in scope");
    assertInputError(() => store.begin("a", "b\u0000c", "h", 0), "NUL in key");
    assertInputError(() => store.begin("caf\u00e9", "k", "h", 0), "non-ASCII scope");
  });

  await it("fr_pl_003__abort_releases_an_in_flight_claim", () => {
    const store = new IdempotencyStore();
    assert.deepEqual(store.begin("s", "k", "h", 0), { kind: "started" });
    assert.deepEqual(store.begin("s", "k", "h", 1), { kind: "in_progress" });
    assert.equal(store.abort("s", "k", 2), true);
    // Claim released: the same key can run again.
    assert.deepEqual(store.begin("s", "k", "h", 3), { kind: "started" });
  });

  await it("fr_pl_003__abort_never_undoes_a_completed_key", () => {
    const store = new IdempotencyStore();
    store.begin("s", "k", "h", 0);
    store.complete("s", "k", "resp", 1);
    assert.equal(store.abort("s", "k", 2), false);
    assert.deepEqual(store.begin("s", "k", "h", 3), { kind: "replay", response: "resp" });
    // Unknown / expired keys are also no-ops.
    assert.equal(store.abort("s", "other", 3), false);
  });
});
