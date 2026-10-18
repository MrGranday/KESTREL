import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { DEFAULT_WINDOW_MS, InMemoryIdempotencyStore } from "../src/idempotency.ts";

function assertInputError(fn: () => unknown, hint: string): void {
  assert.throws(
    fn,
    (error: unknown) => error instanceof InputError && error.code === "control.bad_request",
    hint,
  );
}

async function assertInputErrorAsync(promise: Promise<unknown>, hint: string): Promise<void> {
  await assert.rejects(
    promise,
    (error: unknown) => error instanceof InputError && error.code === "control.bad_request",
    hint,
  );
}

await describe("control-plane idempotency store (SRS §11.4, FR-PL-003)", async () => {
  await it("fr_pl_003__first_begin_starts_and_replay_returns_stored_response", async () => {
    const store = new InMemoryIdempotencyStore();
    assert.deepEqual(await store.begin("proj", "k1", "h1", 0), { kind: "started" });
    assert.equal(await store.complete("proj", "k1", "the-response", 10), true);
    assert.deepEqual(await store.begin("proj", "k1", "h1", 20), {
      kind: "replay",
      response: "the-response",
    });
  });

  await it("fr_api_012__same_key_different_hash_is_a_conflict", async () => {
    const store = new InMemoryIdempotencyStore();
    await store.begin("proj", "k1", "h1", 0);
    assert.deepEqual(await store.begin("proj", "k1", "h2", 1), { kind: "conflict" });
  });

  await it("fr_api_012__key_in_flight_is_in_progress_not_restarted", async () => {
    const store = new InMemoryIdempotencyStore();
    assert.deepEqual(await store.begin("proj", "k1", "h1", 0), { kind: "started" });
    assert.deepEqual(await store.begin("proj", "k1", "h1", 1), { kind: "in_progress" });
  });

  await it("fr_api_012__entry_expires_after_the_window", async () => {
    const store = new InMemoryIdempotencyStore(1000);
    await store.begin("s", "k", "h", 0);
    await store.complete("s", "k", "old", 0);
    // Exactly on the deadline is expired (window is half-open).
    assert.deepEqual(await store.begin("s", "k", "h", 1000), { kind: "started" });
    assert.equal(await store.complete("s", "k", "new", 1000), true);
    assert.deepEqual(await store.begin("s", "k", "h", 1001), {
      kind: "replay",
      response: "new",
    });
  });

  await it("fr_api_012__complete_after_expiry_is_a_noop_false", async () => {
    const store = new InMemoryIdempotencyStore(1000);
    await store.begin("s", "k", "h", 0);
    assert.equal(await store.complete("s", "k", "x", 5000), false);
    // Unknown key is also a no-op.
    assert.equal(await store.complete("s", "never-begun", "x", 0), false);
  });

  await it("fr_api_012__scopes_are_independent", async () => {
    const store = new InMemoryIdempotencyStore();
    assert.deepEqual(await store.begin("a", "k", "h", 0), { kind: "started" });
    assert.deepEqual(await store.begin("b", "k", "h", 0), { kind: "started" });
  });

  await it("sec_code_07__entries_are_bounded_and_the_oldest_is_evicted", async () => {
    const store = new InMemoryIdempotencyStore(10_000, 2);
    await store.begin("s", "a", "h", 0);
    await store.begin("s", "b", "h", 0);
    await store.begin("s", "c", "h", 0); // evicts "a"
    assert.deepEqual(await store.begin("s", "b", "h", 0), { kind: "in_progress" });
    assert.deepEqual(await store.begin("s", "c", "h", 0), { kind: "in_progress" });
    assert.deepEqual(await store.begin("s", "a", "h", 0), { kind: "started" });
  });

  await it("sec_code_08__invalid_inputs_fail_closed", async () => {
    assertInputError(() => new InMemoryIdempotencyStore(0), "zero window");
    assertInputError(() => new InMemoryIdempotencyStore(-1), "negative window");
    assertInputError(() => new InMemoryIdempotencyStore(1.5), "fractional window");
    assertInputError(() => new InMemoryIdempotencyStore(DEFAULT_WINDOW_MS, 0), "zero cap");
    assertInputError(
      () => new InMemoryIdempotencyStore(DEFAULT_WINDOW_MS, 10_001),
      "cap above max",
    );

    const store = new InMemoryIdempotencyStore();
    await assertInputErrorAsync(store.begin("", "k", "h", 0), "empty scope");
    await assertInputErrorAsync(store.begin("s", "k".repeat(129), "h", 0), "long key");
    await assertInputErrorAsync(store.begin("s", "k", "", 0), "empty hash");
    await assertInputErrorAsync(store.begin("s", "k", "h", Number.NaN), "NaN now");
    await assertInputErrorAsync(store.begin("s", "k", "h", -1), "negative now");
    await assertInputErrorAsync(store.begin(42, "k", "h", 0), "non-string scope");
    await assertInputErrorAsync(store.complete("s", "k", 42, 0), "non-string response");
    await assertInputErrorAsync(
      store.complete("s", "k", "x".repeat(1_048_577), 0),
      "huge response",
    );
  });

  await it("sec_code_08__entry_id_separator_cannot_be_forged", async () => {
    const store = new InMemoryIdempotencyStore();
    // A NUL in scope or key would collide ("scope\u0000key"); it is rejected.
    await assertInputErrorAsync(store.begin("a\u0000b", "c", "h", 0), "NUL in scope");
    await assertInputErrorAsync(store.begin("a", "b\u0000c", "h", 0), "NUL in key");
    await assertInputErrorAsync(store.begin("caf\u00e9", "k", "h", 0), "non-ASCII scope");
  });

  await it("fr_pl_003__abort_releases_an_in_flight_claim", async () => {
    const store = new InMemoryIdempotencyStore();
    assert.deepEqual(await store.begin("s", "k", "h", 0), { kind: "started" });
    assert.deepEqual(await store.begin("s", "k", "h", 1), { kind: "in_progress" });
    assert.equal(await store.abort("s", "k", 2), true);
    // Claim released: the same key can run again.
    assert.deepEqual(await store.begin("s", "k", "h", 3), { kind: "started" });
  });

  await it("fr_pl_003__abort_never_undoes_a_completed_key", async () => {
    const store = new InMemoryIdempotencyStore();
    await store.begin("s", "k", "h", 0);
    await store.complete("s", "k", "resp", 1);
    assert.equal(await store.abort("s", "k", 2), false);
    assert.deepEqual(await store.begin("s", "k", "h", 3), { kind: "replay", response: "resp" });
    // Unknown / expired keys are also no-ops.
    assert.equal(await store.abort("s", "other", 3), false);
  });
});
