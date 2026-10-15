import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_ERROR_CODES } from "../src/errors.ts";

interface RegistryEntry {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly docs: string;
}

function loadRegistry(): RegistryEntry[] {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const raw = readFileSync(join(root, "packages", "schemas", "errors.json"), "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || !("codes" in parsed)) {
    throw new Error("registry has no codes array");
  }
  const { codes } = parsed;
  if (!Array.isArray(codes)) {
    throw new Error("registry codes is not an array");
  }
  return codes.map((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) {
      throw new Error("registry entry is not an object");
    }
    const record = entry as Record<string, unknown>;
    if (
      typeof record["code"] !== "string" ||
      typeof record["message"] !== "string" ||
      typeof record["retryable"] !== "boolean" ||
      typeof record["docs"] !== "string"
    ) {
      throw new Error("registry entry has a bad shape");
    }
    return {
      code: record["code"],
      message: record["message"],
      retryable: record["retryable"],
      docs: record["docs"],
    };
  });
}

await describe("error registry contract (SRS 11.4)", async () => {
  await it("fr_dx_002__sdk_codes_are_a_subset_of_the_registry", () => {
    const registered = new Set(loadRegistry().map((entry) => entry.code));
    for (const code of KNOWN_ERROR_CODES) {
      assert.ok(registered.has(code), `SDK code missing from registry: ${code}`);
    }
  });

  await it("fr_dx_002__registry_codes_are_unique_and_well_formed", () => {
    const codes = loadRegistry();
    const seen = new Set<string>();
    for (const entry of codes) {
      assert.match(entry.code, /^[a-z_]+\.[a-z_]+$/, `bad code shape: ${entry.code}`);
      assert.ok(entry.message.length > 0, `empty message: ${entry.code}`);
      assert.ok(entry.docs.length > 0, `empty docs: ${entry.code}`);
      assert.ok(!seen.has(entry.code), `duplicate code: ${entry.code}`);
      seen.add(entry.code);
    }
  });

  await it("fr_dx_002__server_gateway_codes_parse_through", () => {
    // Spot-check that newly registered gateway codes are known client-side.
    for (const code of ["gateway.bad_request", "gateway.payload_too_large"] as const) {
      assert.ok((KNOWN_ERROR_CODES as readonly string[]).includes(code), `SDK must know ${code}`);
    }
  });
});
