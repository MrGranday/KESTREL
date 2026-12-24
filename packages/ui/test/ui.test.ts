import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SPACING_GRID_PX,
  TYPE_SCALE_PX,
  canConfirmDestructive,
  chipAriaLabel,
  formatThreePartError,
  toCssVariables,
  tokensForTheme,
} from "../src/index.ts";

await describe("@kestrel/ui design tokens and component contracts (DESIGN_SYSTEM §2, §4, §7)", async () => {
  await it("exposes_light_and_dark_semantic_tokens_with_4pt_grid", () => {
    const light = toCssVariables(tokensForTheme("light"));
    const dark = toCssVariables(tokensForTheme("dark"));
    assert.notEqual(light["--bg-canvas"], dark["--bg-canvas"]);
    assert.ok(SPACING_GRID_PX.every((n) => n % 4 === 0));
    assert.ok(TYPE_SCALE_PX[0] >= 12);
  });

  await it("enforces_exact_resource_name_for_destructive_confirmations", () => {
    assert.equal(
      canConfirmDestructive({
        resourceName: "prod-db",
        affectedCount: 42,
        restorePointAvailable: true,
        typedValue: "prod",
      }),
      false,
    );
    assert.equal(
      canConfirmDestructive({
        resourceName: "prod-db",
        affectedCount: 42,
        restorePointAvailable: true,
        typedValue: "prod-db",
      }),
      true,
    );
  });

  await it("formats_three_part_errors_and_status_chip_labels", () => {
    const msg = formatThreePartError(
      "Query blocked.",
      "Read-only mode is active.",
      "Unlock writes.",
      "req_123",
    );
    assert.ok(msg.includes("What happened:"));
    assert.ok(msg.includes("Why:"));
    assert.ok(msg.includes("What to do:"));
    assert.ok(msg.includes("req_123"));
    assert.equal(chipAriaLabel("healthy"), "Status: healthy");
  });
});
