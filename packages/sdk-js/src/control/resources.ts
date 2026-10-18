/**
 * Control-plane resource namespaces (orgs, projects, keys, audit).
 *
 * Each method mirrors exactly one route in
 * `services/control-plane/src/routes.ts`: same path, method, query names
 * (`page_size`, `cursor`, `org_id`), and body fields. Writes that the server
 * guards with `Idempotency-Key` (organisation/project/key creation) always
 * send one; lifecycle transition, rotate, and revoke are not idempotent on the
 * server and do not.
 */

import { invalidConfig, newIdempotencyKey } from "../transport.ts";
import type { ControlClient, ControlResponse } from "./client.ts";
import {
  parseAudit,
  parseKey,
  parseOrg,
  parsePage,
  parseProject,
  parseTransition,
} from "./parse.ts";
import {
  validateCreateKey,
  validateCreateOrg,
  validateCreateProject,
  validateId,
  validateRef,
  validateRevoke,
  validateRotate,
  validateTransition,
} from "./validate.ts";
import type {
  AuditEvent,
  CreateKeyInput,
  CreateOrgInput,
  CreateProjectInput,
  KeyMetadata,
  ListOptions,
  MutationOptions,
  Org,
  Page,
  Project,
  ProjectListOptions,
  ControlRequestOptions,
  RevokeKeyInput,
  RotateKeyInput,
  TransitionInput,
  TransitionResult,
} from "./types.ts";

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 1000;
const MAX_CURSOR_LENGTH = 4096;

function resolveIdempotencyKey(options: MutationOptions | undefined): string {
  const provided = options?.idempotencyKey;
  return provided === undefined ? newIdempotencyKey() : provided;
}

/** Build the `page_size`/`cursor` query map (validated, bounded). */
function listQuery(options: ListOptions | undefined): Record<string, string> {
  const query: Record<string, string> = {};
  if (options?.pageSize !== undefined) {
    if (
      !Number.isInteger(options.pageSize) ||
      options.pageSize < 1 ||
      options.pageSize > MAX_PAGE_SIZE
    ) {
      throw invalidConfig(`pageSize must be an integer in 1..${MAX_PAGE_SIZE}.`);
    }
    query["page_size"] = String(options.pageSize);
  }
  if (options?.cursor !== undefined) {
    if (
      typeof options.cursor !== "string" ||
      options.cursor.length === 0 ||
      options.cursor.length > MAX_CURSOR_LENGTH
    ) {
      throw invalidConfig("cursor must be a bounded, non-empty string.");
    }
    query["cursor"] = options.cursor;
  }
  return query;
}

/**
 * Yield every item across a keyset-paginated list, following `next_cursor`.
 * Fails closed if the server repeats a cursor (guards against a proxy loop
 * silently returning the same page forever).
 */
async function* paginate<T>(
  base: ListOptions | undefined,
  fetchPage: (options: ListOptions) => Promise<ControlResponse<Page<T>>>,
): AsyncGenerator<T, void, void> {
  const seen = new Set<string>();
  let cursor = base?.cursor;
  if (cursor !== undefined) {
    seen.add(cursor);
  }
  for (;;) {
    const options: ListOptions = cursor === undefined ? { ...base } : { ...base, cursor };
    const { data } = await fetchPage(options);
    for (const item of data.items) {
      yield item;
    }
    const next = data.next_cursor;
    if (next === null) {
      return;
    }
    if (seen.has(next)) {
      throw invalidConfig("Server returned a repeated pagination cursor.");
    }
    seen.add(next);
    cursor = next;
  }
}

/** Organisations: create, read, list, and iterate. */
export class OrgsResource {
  private readonly client: ControlClient;

  constructor(client: ControlClient) {
    this.client = client;
  }

  /** Create an organisation. Idempotent: sends (or generates) an idempotency key. */
  create(input: CreateOrgInput, options?: MutationOptions): Promise<ControlResponse<Org>> {
    return this.client.request({
      method: "POST",
      path: "/v1/orgs",
      body: validateCreateOrg(input),
      idempotencyKey: resolveIdempotencyKey(options),
      signal: options?.signal,
      parse: parseOrg,
    });
  }

  /** Fetch an organisation by id (404 -> `control.not_found`). */
  get(id: string): Promise<ControlResponse<Org>> {
    return this.client.request({
      method: "GET",
      path: `/v1/orgs/${encodeURIComponent(validateId(id))}`,
      parse: parseOrg,
    });
  }

  /** List one page of organisations. */
  list(options?: ListOptions): Promise<ControlResponse<Page<Org>>> {
    return this.client.request({
      method: "GET",
      path: "/v1/orgs",
      query: listQuery(options),
      parse: (value) => parsePage(value, parseOrg),
    });
  }

  /** Iterate every organisation across pages. */
  iterate(options?: ListOptions): AsyncGenerator<Org, void, void> {
    return paginate(options, (page) => this.list(page));
  }
}

/** Projects: create, read, list, iterate, and lifecycle transitions. */
export class ProjectsResource {
  private readonly client: ControlClient;

  constructor(client: ControlClient) {
    this.client = client;
  }

  /** Create a project. Idempotent: sends (or generates) an idempotency key. */
  create(input: CreateProjectInput, options?: MutationOptions): Promise<ControlResponse<Project>> {
    return this.client.request({
      method: "POST",
      path: "/v1/projects",
      body: validateCreateProject(input),
      idempotencyKey: resolveIdempotencyKey(options),
      signal: options?.signal,
      parse: parseProject,
    });
  }

  /** Fetch a project by ref (404 -> `control.not_found`). */
  get(ref: string): Promise<ControlResponse<Project>> {
    return this.client.request({
      method: "GET",
      path: `/v1/projects/${encodeURIComponent(validateRef(ref))}`,
      parse: parseProject,
    });
  }

  /** List one page of a single organisation's projects. */
  list(options: ProjectListOptions): Promise<ControlResponse<Page<Project>>> {
    const query = { org_id: validateId(options.orgId, "orgId"), ...listQuery(options) };
    return this.client.request({
      method: "GET",
      path: "/v1/projects",
      query,
      parse: (value) => parsePage(value, parseProject),
    });
  }

  /** Iterate every project of an organisation across pages. */
  iterate(options: ProjectListOptions): AsyncGenerator<Project, void, void> {
    return paginate(options, (page) => this.list({ ...options, ...page }));
  }

  /**
   * Request a lifecycle transition. Not idempotent on the server; an invalid
   * transition returns `control.conflict` (409).
   */
  transition(
    ref: string,
    input: TransitionInput,
    options?: ControlRequestOptions,
  ): Promise<ControlResponse<TransitionResult>> {
    return this.client.request({
      method: "POST",
      path: `/v1/projects/${encodeURIComponent(validateRef(ref))}/transition`,
      body: validateTransition(input),
      signal: options?.signal,
      parse: parseTransition,
    });
  }
}

/** API keys for a project: create, list, iterate, get, rotate, revoke. */
export class KeysResource {
  private readonly client: ControlClient;

  constructor(client: ControlClient) {
    this.client = client;
  }

  /** Create a key for a project. Idempotent; returns metadata only. */
  create(
    ref: string,
    input: CreateKeyInput,
    options?: MutationOptions,
  ): Promise<ControlResponse<KeyMetadata>> {
    return this.client.request({
      method: "POST",
      path: `/v1/projects/${encodeURIComponent(validateRef(ref))}/keys`,
      body: validateCreateKey(input),
      idempotencyKey: resolveIdempotencyKey(options),
      signal: options?.signal,
      parse: parseKey,
    });
  }

  /** List one page of a project's keys. */
  list(ref: string, options?: ListOptions): Promise<ControlResponse<Page<KeyMetadata>>> {
    return this.client.request({
      method: "GET",
      path: `/v1/projects/${encodeURIComponent(validateRef(ref))}/keys`,
      query: listQuery(options),
      parse: (value) => parsePage(value, parseKey),
    });
  }

  /** Iterate every key of a project across pages. */
  iterate(ref: string, options?: ListOptions): AsyncGenerator<KeyMetadata, void, void> {
    return paginate(options, (page) => this.list(ref, page));
  }

  /** Fetch a key's metadata by id. */
  get(id: string): Promise<ControlResponse<KeyMetadata>> {
    return this.client.request({
      method: "GET",
      path: `/v1/keys/${encodeURIComponent(validateId(id))}`,
      parse: parseKey,
    });
  }

  /** Rotate a key; `grace_ms` bounds how long the retiring key stays valid. */
  rotate(
    id: string,
    input: RotateKeyInput,
    options?: ControlRequestOptions,
  ): Promise<ControlResponse<KeyMetadata>> {
    return this.client.request({
      method: "POST",
      path: `/v1/keys/${encodeURIComponent(validateId(id))}/rotate`,
      body: validateRotate(input),
      signal: options?.signal,
      parse: parseKey,
    });
  }

  /** Revoke a key immediately. */
  revoke(
    id: string,
    input: RevokeKeyInput,
    options?: ControlRequestOptions,
  ): Promise<ControlResponse<KeyMetadata>> {
    return this.client.request({
      method: "POST",
      path: `/v1/keys/${encodeURIComponent(validateId(id))}/revoke`,
      body: validateRevoke(input),
      signal: options?.signal,
      parse: parseKey,
    });
  }
}

/** Audit log: list and iterate. */
export class AuditResource {
  private readonly client: ControlClient;

  constructor(client: ControlClient) {
    this.client = client;
  }

  /** List one page of audit events. */
  list(options?: ListOptions): Promise<ControlResponse<Page<AuditEvent>>> {
    return this.client.request({
      method: "GET",
      path: "/v1/audit",
      query: listQuery(options),
      parse: (value) => parsePage(value, parseAudit),
    });
  }

  /** Iterate every audit event across pages. */
  iterate(options?: ListOptions): AsyncGenerator<AuditEvent, void, void> {
    return paginate(options, (page) => this.list(page));
  }
}
