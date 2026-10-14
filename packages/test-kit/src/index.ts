/**
 * `@kestrel/test-kit` — public surface. Test-only helpers; importing this
 * package from production code paths is a review failure.
 */

export { FakeClock, FIXED_START_MS } from "./clock.ts";
export type { Clock } from "./clock.ts";
export { makePublishableKey, makeSecretKey, makeTenant } from "./fixtures.ts";
export type { FixtureKeys, FixtureOrg, FixtureProject, FixtureTenant } from "./fixtures.ts";
export { mulberry32 } from "./random.ts";
export type { Rng } from "./random.ts";
