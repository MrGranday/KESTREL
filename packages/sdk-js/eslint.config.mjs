// ESLint flat config (ESLint 10) — docs/standards/CODING_STANDARDS.md §3.
// Recommended core + type-checked TS rules + security plugin. No rule that
// weakens a security control is disabled here (docs/agent/AGENT.md §8: relaxing one
// needs human approval).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import security from "eslint-plugin-security";
import globals from "globals";

export default tseslint.config(
  { ignores: ["node_modules/", "dist/"] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  security.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // No `any` anywhere in this package (standards ban it in exported APIs).
      "@typescript-eslint/no-explicit-any": "error",
      "no-eval": "error",
      // node:test owns subtest promises via the module runner; everything
      // else still falls under no-floating-promises.
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafePromises: [
            { from: "package", package: "node:test", name: ["describe", "it", "before", "after"] },
          ],
        },
      ],
    },
  },
  {
    // The flat config itself is not part of the TS project; lint it without
    // type information (documented typescript-eslint pattern).
    files: ["eslint.config.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
