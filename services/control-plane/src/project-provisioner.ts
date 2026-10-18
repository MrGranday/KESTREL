/**
 * Idempotent project provisioning — FR-PL-003 (lifecycle transitions
 * idempotent) + SRS §11.4 (`Idempotency-Key` on POST/PATCH, 24 h replay
 * window).
 *
 * Composes the pure {@link ControlStore} with the pure {@link IdempotencyStore}:
 * a replay of a completed create returns the SAME project (no second project,
 * no duplicate audit), a reused key with a different request hash is a
 * conflict, and a key still in flight is refused. If creation FAILS, the
 * in-flight claim is released (`abort`) so a retry with the same key re-runs
 * instead of being stuck as `in_progress`.
 *
 * Scope is per organisation (`projects.create:<orgId>`) so idempotency keys
 * never leak across tenants. The stored idempotency response is the created
 * project's public `ref` (a bounded string); a replay resolves it back through
 * the store and fails closed if the ref is unknown.
 *
 * No HTTP mapping, no persistence: both remain deferred.
 */

import { InputError } from "./errors.ts";
import type { IdempotencyStore } from "./idempotency.ts";
import type { ControlStore } from "./store.ts";
import type { StoredProject } from "./store.ts";

export interface ProvisionResult {
  readonly project: StoredProject;
  /** True when returned from the idempotency cache (no side effects run). */
  readonly replayed: boolean;
}

const SCOPE_PREFIX = "projects.create:";

function fail(): InputError {
  return new InputError();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class ProjectProvisioner {
  private readonly store: ControlStore;
  private readonly idempotency: IdempotencyStore;

  constructor(store: ControlStore, idempotency: IdempotencyStore) {
    this.store = store;
    this.idempotency = idempotency;
  }

  /**
   * Create a project exactly once per `(org, key)`. `input` is untrusted and
   * validated by the store. Throws {@link InputError} on conflict, in-flight,
   * or invalid input — never a partial success.
   */
  async provision(
    input: unknown,
    key: unknown,
    requestHash: unknown,
    now: unknown,
  ): Promise<ProvisionResult> {
    if (!isRecord(input) || typeof input.orgId !== "string") {
      throw fail();
    }
    const scope = `${SCOPE_PREFIX}${input.orgId}`;
    const outcome = await this.idempotency.begin(scope, key, requestHash, now);
    if (outcome.kind === "conflict" || outcome.kind === "in_progress") {
      throw fail();
    }
    if (outcome.kind === "replay") {
      const project = await this.store.getProjectByRef(outcome.response);
      if (project === undefined) {
        throw fail();
      }
      return { project, replayed: true };
    }
    let project: StoredProject;
    try {
      project = await this.store.createProject(input, now);
    } catch (error) {
      await this.idempotency.abort(scope, key, now);
      throw error;
    }
    if (!(await this.idempotency.complete(scope, key, project.ref, now))) {
      throw fail();
    }
    return { project, replayed: false };
  }
}
