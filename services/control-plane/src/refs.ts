/**
 * Project references — docs/architecture/ARCHITECTURE.md §9, SRS §11.2.
 *
 * The public ref (`^[a-z0-9]{20}$`) is the tenant handle used in routing
 * (host → ref → registry, SEC-TEN-01). Client-supplied refs are never
 * authoritative; this module only validates shape. Parse, don't validate:
 * validated code receives {@link ProjectRef}, never raw strings.
 */

import { InputError } from "./errors.ts";

const PROJECT_REF_PATTERN = /^[a-z0-9]{20}$/;

/** A validated project public ref (branded; construct via {@link parseProjectRef}). */
export type ProjectRef = string & { readonly __brand: "ProjectRef" };

/** Parse an untrusted value into a {@link ProjectRef}; throws on anything else. */
export function parseProjectRef(value: unknown): ProjectRef {
  if (typeof value !== "string" || !PROJECT_REF_PATTERN.test(value)) {
    throw new InputError();
  }
  return value as ProjectRef;
}
