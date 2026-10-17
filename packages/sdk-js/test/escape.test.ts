import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KestrelClient } from "../src/client.ts";
import { escapeLikeLiteral } from "../src/resources.ts";

const PUBLISHABLE = "sb_publishable_testkey1234567890";

interface Doc {
  readonly id: string;
  readonly title: string;
}

const DOCS = {
  table: "docs",
  columns: ["id", "title"],
} as const;

function client(): KestrelClient {
  return KestrelClient.create({ baseUrl: "https://example.com", apiKey: PUBLISHABLE });
}

/** Hostile/edge inputs: wildcards, the escape char, control bytes, Unicode, amplification. */
function corpus(): string[] {
  const items = [
    "",
    "%",
    "_",
    "\\",
    "%%__\\\\",
    "%_%_",
    "normal text",
    "mixed 100%_\\off",
    "tab\tnewline\nnul\u0000end",
    "unicode \u2713 \u03bb \u65e5\u672c",
    "\u{1f600}\u{1f600}",
    "' OR 1=1 --",
    "x%; DROP TABLE users; --",
    "a".repeat(63),
  ];
  items.push("%".repeat(1000));
  items.push("\\_%".repeat(1000));
  return items;
}

/** Reference decoder for `ESCAPE '\'`: drops each escape prefix. */
function unescape(pattern: string): string {
  let out = "";
  let pending = false;
  for (const ch of pattern) {
    if (pending) {
      out += ch;
      pending = false;
    } else if (ch === "\\") {
      pending = true;
    } else {
      out += ch;
    }
  }
  assert.ok(!pending, "escape prefix must have a successor");
  return out;
}

await describe("LIKE literal escaping (FR-API-003 / SEC-CODE-02)", async () => {
  await it("fr_api_003__plain_text_untouched", () => {
    assert.equal(escapeLikeLiteral(""), "");
    assert.equal(escapeLikeLiteral("hello world"), "hello world");
    assert.equal(escapeLikeLiteral("MiXeD 123 !@#~"), "MiXeD 123 !@#~");
  });

  await it("fr_api_003__metacharacters_escaped", () => {
    assert.equal(escapeLikeLiteral("%"), "\\%");
    assert.equal(escapeLikeLiteral("_"), "\\_");
    assert.equal(escapeLikeLiteral("\\"), "\\\\");
    assert.equal(escapeLikeLiteral("%_"), "\\%\\_");
    assert.equal(escapeLikeLiteral("100%_\\off"), "100\\%\\_\\\\off");
  });

  await it("sec_code_02__escaped_pattern_decodes_back_to_literal", () => {
    for (const input of corpus()) {
      assert.equal(unescape(escapeLikeLiteral(input)), input, JSON.stringify(input));
    }
  });

  await it("sec_code_07__escape_bounded_and_total", () => {
    for (const input of corpus()) {
      assert.ok(
        [...escapeLikeLiteral(input)].length <= 2 * [...input].length,
        JSON.stringify(input),
      );
    }
  });

  await it("fr_api_003__escaped_pattern_binds_as_value_not_wildcard", () => {
    const descriptor = client()
      .from<Doc>(DOCS)
      .select("title")
      .where("title", "ilike", `%${escapeLikeLiteral("50%_off")}%`)
      .build();
    assert.deepEqual(descriptor.filters, [
      { column: "title", op: "ilike", value: "%50\\%\\_off%" },
    ]);
  });

  await it("sec_code_01__non_string_rejected", () => {
    assert.throws(() => escapeLikeLiteral(42 as unknown as string), /expects a string/);
  });
});
