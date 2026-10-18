/**
 * Tier S warm database pool — FR-PL-009 (project creation completes within the
 * published provisioning target; "Tier S can be pre-warmed with a pool of
 * pre-provisioned empty databases to reach seconds", SRS §10.2).
 *
 * The pool keeps a bounded reserve of ready project databases. Because the
 * database name is derived from the project ref (see `project-database.ts`),
 * "ready" means the pool RESERVES refs up front (SRS §10.2 step 1: "reserve
 * ... project ref") and provisions `kestrel_project_<ref>` for each. On
 * `acquire` a reserved ref is handed out together with its already-provisioned
 * database, so the caller creates the project with that ref and the data plane
 * is ready immediately.
 *
 * `acquire` never blocks on warm-up: an empty pool provisions on demand (the
 * cold path). Ownership of a ref transfers to the caller on acquire, so
 * `close` only destroys databases that were never handed out.
 */

import { REF_ATTEMPTS, checkRef, defaultNewRef, fail } from "./records.ts";
import type { ProjectDatabaseProvisioner } from "./project-database.ts";

const MAX_POOL_SIZE = 1_000;

/** A reserved ref whose database is already provisioned and ready to hand out. */
export interface WarmLease {
  /** The reserved project ref (name the project with this). */
  readonly ref: string;
  /** True when the database came from the pre-warmed reserve (fast path). */
  readonly warm: boolean;
}

export interface WarmDatabasePool {
  /** Configured reserve size (0 disables pre-warming). */
  readonly capacity: number;
  /** Reserved refs currently ready to hand out. */
  ready(): number;
  /** Top the reserve back up to `capacity` (idempotent). */
  warm(): Promise<void>;
  /** Hand out a ready database (provisioning on demand if the reserve is empty). */
  acquire(): Promise<WarmLease>;
  /** Destroy every database that was still reserved, and stop the pool. */
  close(): Promise<void>;
}

export interface WarmDatabasePoolOptions {
  readonly provisioner: ProjectDatabaseProvisioner;
  /** Ref factory for reservations (default: the shared 20-char CSPRNG ref). */
  readonly reserveRef?: () => string;
  /** Reserve size (default 2). */
  readonly capacity?: number;
}

function checkCapacity(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_POOL_SIZE) {
    throw fail();
  }
  return value;
}

export class TierSWarmDatabasePool implements WarmDatabasePool {
  readonly capacity: number;
  private readonly provisioner: ProjectDatabaseProvisioner;
  private readonly reserveRef: () => string;
  private readonly available: string[] = [];
  private readonly owned = new Set<string>();
  private closed = false;

  constructor(options: WarmDatabasePoolOptions) {
    this.provisioner = options.provisioner;
    this.reserveRef = options.reserveRef ?? defaultNewRef;
    this.capacity = checkCapacity(options.capacity === undefined ? 2 : options.capacity);
  }

  ready(): number {
    return this.available.length;
  }

  async warm(): Promise<void> {
    this.assertOpen();
    while (this.available.length < this.capacity) {
      await this.addOne();
    }
  }

  async acquire(): Promise<WarmLease> {
    this.assertOpen();
    let ref = this.available.shift();
    let warm = true;
    if (ref === undefined) {
      await this.addOne();
      ref = this.available.shift();
      warm = false;
    }
    if (ref === undefined) {
      throw fail();
    }
    this.owned.delete(ref);
    return { ref, warm };
  }

  async close(): Promise<void> {
    this.closed = true;
    const reserved = [...this.owned];
    this.owned.clear();
    this.available.length = 0;
    await Promise.all(reserved.map((ref) => this.provisioner.destroy(ref)));
  }

  private async addOne(): Promise<void> {
    for (let attempt = 0; attempt < REF_ATTEMPTS; attempt += 1) {
      const ref = checkRef(this.reserveRef());
      if (this.owned.has(ref)) {
        continue;
      }
      this.owned.add(ref);
      try {
        await this.provisioner.provision(ref);
      } catch (error) {
        this.owned.delete(ref);
        throw error;
      }
      this.available.push(ref);
      return;
    }
    throw fail();
  }

  private assertOpen(): void {
    if (this.closed) {
      throw fail();
    }
  }
}
