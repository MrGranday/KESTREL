/**
 * Client-side input validation for control-plane writes.
 *
 * Mirrors the Fastify JSON-schema bounds in
 * `services/control-plane/src/routes.ts` so callers fail fast (with
 * `client.invalid_config`) instead of paying a network round-trip for a body
 * the server would reject. Validation is an allow-list: unknown characters are
 * never a concern because every field is bounded and enum-checked.
 */

import { invalidConfig } from "../transport.ts";
import { KEY_KINDS, PROJECT_STATUSES, PROJECT_TIERS } from "./types.ts";
import type {
  CreateKeyInput,
  CreateOrgInput,
  CreateProjectInput,
  RevokeKeyInput,
  RotateKeyInput,
  TransitionInput,
} from "./types.ts";

export const MAX_ID_LENGTH = 128;
export const MAX_ORG_NAME_LENGTH = 128;
export const MAX_PLAN_LENGTH = 32;
export const MAX_PROJECT_NAME_LENGTH = 64;
export const MAX_REGION_LENGTH = 32;
export const MAX_ACTOR_LENGTH = 128;
export const MAX_KEY_NAME_LENGTH = 64;
export const MAX_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

const REF_PATTERN = /^[a-z0-9]{20}$/;

function boundedString(value: unknown, max: number, what: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw invalidConfig(`${what} must be a non-empty string of at most ${max} characters.`);
  }
  return value;
}

function optionalString(value: unknown, max: number, what: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return boundedString(value, max, what);
}

/** Validate an organisation id (route param). */
export function validateId(value: unknown, what = "id"): string {
  return boundedString(value, MAX_ID_LENGTH, what);
}

/** Validate a project ref (`^[a-z0-9]{20}$`). */
export function validateRef(value: unknown): string {
  if (typeof value !== "string" || !REF_PATTERN.test(value)) {
    throw invalidConfig("ref must be 20 characters of [a-z0-9].");
  }
  return value;
}

/** Validate a create-organisation body. */
export function validateCreateOrg(input: CreateOrgInput): CreateOrgInput {
  const name = boundedString(input.name, MAX_ORG_NAME_LENGTH, "name");
  const plan = optionalString(input.plan, MAX_PLAN_LENGTH, "plan");
  return plan === undefined ? { name } : { name, plan };
}

/** Validate a create-project body. */
export function validateCreateProject(input: CreateProjectInput): CreateProjectInput {
  const orgId = validateId(input.org_id, "org_id");
  const name = boundedString(input.name, MAX_PROJECT_NAME_LENGTH, "name");
  if (!(PROJECT_TIERS as readonly string[]).includes(input.tier)) {
    throw invalidConfig("tier must be one of S, D, E.");
  }
  const region = optionalString(input.region, MAX_REGION_LENGTH, "region");
  const ref = input.ref === undefined ? undefined : validateRef(input.ref);
  const body: {
    org_id: string;
    name: string;
    tier: CreateProjectInput["tier"];
    region?: string;
    ref?: string;
  } = { org_id: orgId, name, tier: input.tier };
  if (region !== undefined) {
    body.region = region;
  }
  if (ref !== undefined) {
    body.ref = ref;
  }
  return body;
}

/** Validate a create-key body. */
export function validateCreateKey(input: CreateKeyInput): CreateKeyInput {
  if (!(KEY_KINDS as readonly string[]).includes(input.kind)) {
    throw invalidConfig("kind must be one of publishable, secret.");
  }
  const name = boundedString(input.name, MAX_KEY_NAME_LENGTH, "name");
  return { kind: input.kind, name };
}

/** Validate a lifecycle-transition body. */
export function validateTransition(input: TransitionInput): TransitionInput {
  if (!(PROJECT_STATUSES as readonly string[]).includes(input.to)) {
    throw invalidConfig(`to must be one of ${PROJECT_STATUSES.join(", ")}.`);
  }
  const actor = boundedString(input.actor, MAX_ACTOR_LENGTH, "actor");
  return { to: input.to, actor };
}

/** Validate a key-rotation body. */
export function validateRotate(input: RotateKeyInput): RotateKeyInput {
  const actor = boundedString(input.actor, MAX_ACTOR_LENGTH, "actor");
  if (!Number.isInteger(input.grace_ms) || input.grace_ms < 1 || input.grace_ms > MAX_GRACE_MS) {
    throw invalidConfig(`grace_ms must be an integer in 1..${MAX_GRACE_MS}.`);
  }
  return { actor, grace_ms: input.grace_ms };
}

/** Validate a key-revocation body. */
export function validateRevoke(input: RevokeKeyInput): RevokeKeyInput {
  return { actor: boundedString(input.actor, MAX_ACTOR_LENGTH, "actor") };
}
