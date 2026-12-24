import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildTableSnippets } from "../src/lib/api-docs.ts";
import { DEFAULT_COMMANDS, filterCommands, stepSelection } from "../src/lib/command-palette.ts";
import { copyForMode } from "../src/lib/i18n.ts";

await describe("studio api-docs, command-palette, and i18n", async () => {
  await it("generates_snippets_without_embedding_secrets", () => {
    const snippets = buildTableSnippets(new URL("http://127.0.0.1:3001"), "items", ["id", "title"]);
    assert.equal(snippets.endpoint, "http://127.0.0.1:3001/rest/v1/items");
    assert.ok(snippets.curl.includes("<YOUR_PUBLISHABLE_KEY>"));
    assert.ok(snippets.sdk.includes('.from("items")'));
    assert.ok(snippets.cli.includes("kestrel"));
    assert.throws(
      () => buildTableSnippets(new URL("http://127.0.0.1:3001"), "BadTable;DROP", ["id"]),
      /Invalid table/,
    );
  });

  await it("filters_and_steps_command_palette_deterministically", () => {
    assert.equal(filterCommands(DEFAULT_COMMANDS, "").length, DEFAULT_COMMANDS.length);
    const sqlMatches = filterCommands(DEFAULT_COMMANDS, "sql");
    assert.ok(sqlMatches.some((c) => c.id === "nav-sql"));
    assert.equal(stepSelection(0, -1, 5), 4);
    assert.equal(stepSelection(4, 1, 5), 0);
    assert.equal(stepSelection(0, 1, 0), 0);
  });

  await it("switches_between_simple_and_developer_glossary", () => {
    const simple = copyForMode("simple");
    const dev = copyForMode("developer");
    assert.equal(simple.tablesLabel, "Lists of things");
    assert.equal(dev.tablesLabel, "Table editor");
  });
});
