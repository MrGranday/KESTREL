/**
 * Dynamic API docs & snippet generator (DESIGN_SYSTEM.md §3 "Copy CLI command", §6).
 *
 * Generates curl, `kestrel` CLI, and `@kestrel/sdk-js` snippets for any
 * validated table identifier without embedding secrets (placeholders only).
 */

import { isSafeTableIdentifier } from "./table-browser.ts";

export interface ApiSnippets {
  readonly table: string;
  readonly endpoint: string;
  readonly curl: string;
  readonly cli: string;
  readonly sdk: string;
}

/** Build copyable API snippets for an allow-listed table. */
export function buildTableSnippets(
  baseUrl: URL,
  table: string,
  columns: readonly string[],
): ApiSnippets {
  if (!isSafeTableIdentifier(table)) {
    throw new Error("Invalid table identifier for snippet generation.");
  }
  const safeCols = columns.filter(isSafeTableIdentifier);
  const selectCols = safeCols.length > 0 ? safeCols : ["id"];
  const origin = baseUrl.origin;
  const endpoint = `${origin}/rest/v1/${table}`;

  const curl = [
    `curl -sS "${endpoint}?select=${selectCols.join(",")}&limit=25" \\`,
    `  -H "apikey: <YOUR_PUBLISHABLE_KEY>" \\`,
    `  -H "Authorization: Bearer <USER_ACCESS_TOKEN>"`,
  ].join("\n");

  const cli = `kestrel status --json`;

  const sdkCols = selectCols.map((c) => `"${c}"`).join(", ");
  const sdk = [
    `import { createClient } from "@kestrel/sdk-js";`,
    ``,
    `const client = createClient({ url: "${origin}", apiKey: "<YOUR_PUBLISHABLE_KEY>" });`,
    `const query = client`,
    `  .from("${table}")`,
    `  .select([${sdkCols}])`,
    `  .limit(25)`,
    `  .build();`,
  ].join("\n");

  return { table, endpoint, curl, cli, sdk };
}
