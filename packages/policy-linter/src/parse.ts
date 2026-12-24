/**
 * Focused SQL front end — P1-E05-T03 parser engine, FR-PS-009.
 *
 * A tiny tokenizer plus a recursive-descent parser for exactly three shapes:
 * `CREATE POLICY …`, `CREATE [OR REPLACE] VIEW …`, and
 * `CREATE [OR REPLACE] FUNCTION …`. `rules.ts` uses the structured output to
 * drive the structural findings (table, command, roles, `security_invoker`,
 * `SECURITY DEFINER`, `search_path`), so comments/strings cannot fool them.
 * Everything else returns null (fail closed — callers fall back to the
 * heuristic text rules). Output carries input offsets so later slices
 * (simulator, pgTAP explanations) can slice exact source ranges.
 *
 * Deliberate limits (documented, not hidden): single statements only;
 * dollar-quoted bodies are opaque; exotic quoting outside `"…"`/`'…'` bails
 * to null. No I/O, no dependencies, bounded input (callers enforce the
 * 1 MiB cap before calling).
 *
 * NOTE (reviewed): the detect-object-injection warnings in this file are
 * bounded numeric indices into the local input string and token array
 * (never property access); the rule stays ON for the rest of the package.
 */

export type TokenKind = "word" | "quoted" | "string" | "punct";

export interface Token {
  readonly kind: TokenKind;
  /** Inner text: quotes stripped for `quoted`/`string`, raw char for `punct`. */
  readonly text: string;
  /** Offsets into the original input (cover delimiters for quoted/string). */
  readonly start: number;
  readonly end: number;
}

export interface ParsedPolicy {
  readonly kind: "policy";
  /** Quoted or bare policy name; null when absent (malformed). */
  readonly name: string | null;
  /** Dotted table path with quotes stripped (`public.docs`, `"my table"`). */
  readonly table: string | null;
  readonly command: "all" | "select" | "insert" | "update" | "delete" | null;
  /** Empty when the TO clause is absent. */
  readonly roles: string[];
  /** Raw `USING (...)` inner text (offsets into input), or null. */
  readonly using: string | null;
  /** Raw `WITH CHECK (...)` inner text, or null. */
  readonly check: string | null;
}

export interface ParsedView {
  readonly kind: "view";
  /** View name (dotted, quotes stripped); null when absent. */
  readonly table: string | null;
  /** True only for an explicit `security_invoker = true/on` option. */
  readonly invoker: boolean;
}

export interface ParsedFunction {
  readonly kind: "function";
  /** Function name (dotted, quotes stripped); null when absent. */
  readonly name: string | null;
  /** True when the option list contains `SECURITY DEFINER`. */
  readonly securityDefiner: boolean;
  /**
   * Raw `SET search_path` value (normalised to token text; `""` means the
   * empty string was pinned), or null when no such setting is present.
   */
  readonly searchPath: string | null;
}

export type ParsedStatement = ParsedPolicy | ParsedView | ParsedFunction | null;

function isWordChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 57) || // 0-9
    code === 95 || // _
    code === 36 // $ (dollar-quote detection needs it)
  );
}

function isTagChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57) ||
    code === 95
  );
}

/**
 * Dollar-quote tag: bare `$$` or `$name$` where the name starts with a
 * letter/underscore and continues with `[A-Za-z0-9_]`. Linear scan, no regex
 * (avoids backtracking on adversarial `$`-heavy input).
 */
function isDollarTag(tag: string): boolean {
  const n = tag.length;
  if (n < 2 || tag.charCodeAt(0) !== 36 || tag.charCodeAt(n - 1) !== 36) {
    return false;
  }
  if (n === 2) {
    return true;
  }
  const first = tag.charCodeAt(1);
  if (!isTagChar(first) || (first >= 48 && first <= 57)) {
    return false;
  }
  for (let i = 2; i < n - 1; i++) {
    if (!isTagChar(tag.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

/**
 * Tokenize `input`. Returns null on unterminated quotes/comments (fail
 * closed). Single linear pass; every branch advances — no backtracking.
 */
export function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i] ?? "";
    // Whitespace.
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      i++;
      continue;
    }
    // Line comment.
    if (ch === "-" && input[i + 1] === "-") {
      while (i < n && input[i] !== "\n") {
        i++;
      }
      continue;
    }
    // Block comment (unterminated → null).
    if (ch === "/" && input[i + 1] === "*") {
      const close = input.indexOf("*/", i + 2);
      if (close === -1) {
        return null;
      }
      i = close + 2;
      continue;
    }
    // Dollar-quoted body: opaque, skipped to the matching tag.
    if (ch === "$") {
      const tagEnd = input.indexOf("$", i + 1);
      if (tagEnd === -1) {
        return null;
      }
      const tag = input.slice(i, tagEnd + 1);
      if (!isDollarTag(tag)) {
        return null;
      }
      const bodyEnd = input.indexOf(tag, tagEnd + 1);
      if (bodyEnd === -1) {
        return null;
      }
      tokens.push({ kind: "string", text: "", start: i, end: bodyEnd + tag.length });
      i = bodyEnd + tag.length;
      continue;
    }
    // Quoted identifier or string literal ("" / '' doubled = escape).
    if (ch === '"' || ch === "'") {
      const kind: TokenKind = ch === '"' ? "quoted" : "string";
      let j = i + 1;
      let text = "";
      let closed = false;
      while (j < n) {
        const c = input[j] ?? "";
        if (c === ch) {
          if (input[j + 1] === ch) {
            text += ch;
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        text += c;
        j++;
      }
      if (!closed) {
        return null;
      }
      tokens.push({ kind, text, start: i, end: j + 1 });
      i = j + 1;
      continue;
    }
    // Words (identifiers, keywords, numbers — classified later).
    const code = ch.charCodeAt(0);
    if (isWordChar(code)) {
      let j = i + 1;
      while (j < n && isWordChar(input[j]?.charCodeAt(0) ?? -1)) {
        j++;
      }
      tokens.push({ kind: "word", text: input.slice(i, j), start: i, end: j });
      i = j;
      continue;
    }
    // Any other single char is punctuation.
    tokens.push({ kind: "punct", text: ch, start: i, end: i + 1 });
    i++;
  }
  return tokens;
}

/**
 * Return a copy of `input` with line and block comments replaced by a single
 * space, preserving everything else verbatim. String literals, quoted
 * identifiers, and dollar-quoted bodies are copied through untouched, so
 * comment markers inside them are never mistaken for comments (a naive
 * regex stripper would). Linear single pass; no I/O, bounded.
 *
 * Used by the expression rules so a comment *inside* `USING`/`WITH CHECK`
 * cannot fool them (comments before the body are already excluded by the
 * parser). An unterminated block comment is left as-is (fail closed to the
 * pre-strip behavior rather than dropping the tail).
 */
export function stripComments(input: string): string {
  const out: string[] = [];
  const n = input.length;
  let i = 0;
  while (i < n) {
    const ch = input[i] ?? "";
    if (ch === "-" && input[i + 1] === "-") {
      out.push(" ");
      i += 2;
      while (i < n && input[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const close = input.indexOf("*/", i + 2);
      if (close === -1) {
        out.push(input.slice(i));
        break;
      }
      out.push(" ");
      i = close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const start = i;
      i++;
      while (i < n) {
        if (input[i] === ch) {
          if (input[i + 1] === ch) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      out.push(input.slice(start, i));
      continue;
    }
    if (ch === "$") {
      const tagEnd = input.indexOf("$", i + 1);
      if (tagEnd !== -1) {
        const tag = input.slice(i, tagEnd + 1);
        if (isDollarTag(tag)) {
          const bodyEnd = input.indexOf(tag, tagEnd + 1);
          if (bodyEnd !== -1) {
            const end = bodyEnd + tag.length;
            out.push(input.slice(i, end));
            i = end;
            continue;
          }
        }
      }
      out.push(ch);
      i++;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

interface Cursor {
  readonly tokens: Token[];
  readonly input: string;
  pos: number;
}

function peek(cursor: Cursor): Token | undefined {
  return cursor.tokens[cursor.pos];
}

function isWord(token: Token | undefined, word: string): boolean {
  return token !== undefined && token.kind === "word" && token.text.toLowerCase() === word;
}

function takeWord(cursor: Cursor): string | null {
  const token = peek(cursor);
  if (token === undefined || token.kind !== "word") {
    return null;
  }
  cursor.pos++;
  return token.text;
}

/** Dotted name from `word`/`quoted` segments (`public."my table"`). */
function takeDottedName(cursor: Cursor): string | null {
  const parts: string[] = [];
  for (;;) {
    const token = peek(cursor);
    if (token === undefined || (token.kind !== "word" && token.kind !== "quoted")) {
      break;
    }
    cursor.pos++;
    parts.push(token.text);
    const dot = peek(cursor);
    if (dot !== undefined && dot.kind === "punct" && dot.text === ".") {
      cursor.pos++;
      continue;
    }
    break;
  }
  return parts.length > 0 ? parts.join(".") : null;
}

/**
 * Balanced `( … )` starting at the current token. Returns the raw inner
 * source slice, or null when unbalanced. Depth-counted linear scan.
 */
function takeParenInner(cursor: Cursor): string | null {
  const open = peek(cursor);
  if (open === undefined || open.kind !== "punct" || open.text !== "(") {
    return null;
  }
  let depth = 0;
  let j = cursor.pos;
  while (j < cursor.tokens.length) {
    const token = cursor.tokens[j];
    if (token === undefined) {
      return null;
    }
    if (token.kind === "punct" && token.text === "(") {
      depth++;
    } else if (token.kind === "punct" && token.text === ")") {
      depth--;
      if (depth === 0) {
        const inner = cursor.input.slice(open.end, token.start);
        cursor.pos = j + 1;
        return inner;
      }
    }
    j++;
  }
  return null;
}

/** Only statement terminators may trail a parsed statement. */
function onlySemicolonsRemain(cursor: Cursor): boolean {
  while (cursor.pos < cursor.tokens.length) {
    const token = cursor.tokens[cursor.pos];
    if (token === undefined || token.kind !== "punct" || token.text !== ";") {
      return false;
    }
    cursor.pos++;
  }
  return true;
}

const POLICY_COMMANDS = ["all", "select", "insert", "update", "delete"] as const;

function parsePolicy(cursor: Cursor): ParsedPolicy | null {
  const nameToken = peek(cursor);
  if (nameToken === undefined || (nameToken.kind !== "word" && nameToken.kind !== "quoted")) {
    return null;
  }
  cursor.pos++;
  if (!isWord(peek(cursor), "on")) {
    return null;
  }
  cursor.pos++;
  const table = takeDottedName(cursor);
  if (table === null) {
    return null;
  }
  let command: ParsedPolicy["command"] = null;
  if (isWord(peek(cursor), "for")) {
    cursor.pos++;
    const word = takeWord(cursor)?.toLowerCase() ?? "";
    if (!(POLICY_COMMANDS as readonly string[]).includes(word)) {
      return null;
    }
    command = word as ParsedPolicy["command"];
  }
  const roles: string[] = [];
  if (isWord(peek(cursor), "to")) {
    cursor.pos++;
    for (;;) {
      const role = peek(cursor);
      if (role === undefined || (role.kind !== "word" && role.kind !== "quoted")) {
        break;
      }
      cursor.pos++;
      roles.push(role.text);
      const comma = peek(cursor);
      if (comma !== undefined && comma.kind === "punct" && comma.text === ",") {
        cursor.pos++;
        continue;
      }
      break;
    }
  }
  let using: string | null = null;
  if (isWord(peek(cursor), "using")) {
    cursor.pos++;
    using = takeParenInner(cursor);
    if (using === null) {
      return null;
    }
  }
  let check: string | null = null;
  if (isWord(peek(cursor), "with")) {
    cursor.pos++;
    if (!isWord(peek(cursor), "check")) {
      return null;
    }
    cursor.pos++;
    check = takeParenInner(cursor);
    if (check === null) {
      return null;
    }
  }
  if (!onlySemicolonsRemain(cursor)) {
    return null;
  }
  return { kind: "policy", name: nameToken.text, table, command, roles, using, check };
}

function parseView(cursor: Cursor): ParsedView | null {
  // Optional OR REPLACE (already past CREATE; caller handles plain VIEW).
  if (isWord(peek(cursor), "or")) {
    const saved = cursor.pos;
    cursor.pos++;
    if (!isWord(peek(cursor), "replace")) {
      cursor.pos = saved;
      return null;
    }
    cursor.pos++;
  }
  if (!isWord(peek(cursor), "view")) {
    return null;
  }
  cursor.pos++;
  const table = takeDottedName(cursor);
  if (table === null) {
    return null;
  }
  // Optional column list `(a, b)` — skipped, not interpreted.
  const maybeOpen = peek(cursor);
  if (maybeOpen !== undefined && maybeOpen.kind === "punct" && maybeOpen.text === "(") {
    if (takeParenInner(cursor) === null) {
      return null;
    }
  }
  let invoker = false;
  if (isWord(peek(cursor), "with")) {
    cursor.pos++;
    const innerStart = peek(cursor);
    if (innerStart === undefined || innerStart.kind !== "punct" || innerStart.text !== "(") {
      return null;
    }
    // Scan the option list tokens for `security_invoker = true|on`.
    let depth = 0;
    let j = cursor.pos;
    let seenName = false;
    while (j < cursor.tokens.length) {
      const token = cursor.tokens.at(j);
      if (token === undefined) {
        return null;
      }
      if (token.kind === "punct" && token.text === "(") {
        depth++;
      } else if (token.kind === "punct" && token.text === ")") {
        depth--;
        if (depth === 0) {
          cursor.pos = j + 1;
          break;
        }
      } else if (
        depth === 1 &&
        token.kind === "word" &&
        token.text.toLowerCase() === "security_invoker"
      ) {
        seenName = true;
      } else if (
        depth === 1 &&
        seenName &&
        token.kind === "punct" &&
        token.text === "=" &&
        j + 1 < cursor.tokens.length
      ) {
        const value = cursor.tokens[j + 1];
        if (
          value !== undefined &&
          value.kind === "word" &&
          (value.text.toLowerCase() === "true" || value.text.toLowerCase() === "on")
        ) {
          invoker = true;
        }
        seenName = false;
      }
      j++;
    }
    if (depth !== 0) {
      return null;
    }
  }
  // The query tail (`AS SELECT …`) is opaque to this focused parser: the
  // security-relevant parts (name, options) are already parsed. `AS` itself
  // is required so `CREATE VIEW v WITH (...)` alone still fails closed.
  if (!isWord(peek(cursor), "as")) {
    return null;
  }
  return { kind: "view", table, invoker };
}

/**
 * `CREATE [OR REPLACE] FUNCTION name(args) … AS 'body' …` focused shape.
 *
 * Only the security-relevant options are interpreted: the `SECURITY DEFINER`
 * pair and a `SET search_path` value. The options are scanned token-by-token
 * after the parameter list; string/dollar-quoted bodies are single opaque
 * tokens, so their contents can never look like options. A function without
 * an `AS <string>` body (e.g. SQL-standard `RETURN` bodies) returns null and
 * falls back to the text rules. Multiple statements or an unbalanced
 * parameter list fail closed.
 */
function parseFunction(cursor: Cursor): ParsedFunction | null {
  if (isWord(peek(cursor), "or")) {
    cursor.pos++;
    if (!isWord(peek(cursor), "replace")) {
      return null;
    }
    cursor.pos++;
  }
  if (!isWord(peek(cursor), "function")) {
    return null;
  }
  cursor.pos++;
  const name = takeDottedName(cursor);
  if (name === null || takeParenInner(cursor) === null) {
    return null;
  }
  let end = cursor.tokens.length;
  while (end > cursor.pos) {
    const tail = cursor.tokens.at(end - 1);
    if (tail?.kind === "punct" && tail.text === ";") {
      end--;
    } else {
      break;
    }
  }
  let securityDefiner = false;
  let searchPath: string | null = null;
  let hasStringBody = false;
  for (let j = cursor.pos; j < end; j++) {
    const token = cursor.tokens.at(j);
    if (token === undefined) {
      return null;
    }
    if (token.kind === "punct" && token.text === ";") {
      return null;
    }
    if (token.kind !== "word") {
      continue;
    }
    const word = token.text.toLowerCase();
    const next = cursor.tokens.at(j + 1);
    if (word === "security" && next?.kind === "word" && next.text.toLowerCase() === "definer") {
      securityDefiner = true;
    }
    if (word === "as" && next?.kind === "string") {
      hasStringBody = true;
    }
    if (word === "set" && next?.kind === "word" && next.text.toLowerCase() === "search_path") {
      let k = j + 2;
      const operator = cursor.tokens.at(k);
      if (
        (operator?.kind === "punct" && operator.text === "=") ||
        (operator?.kind === "word" && operator.text.toLowerCase() === "to")
      ) {
        k++;
      }
      const value = cursor.tokens.at(k);
      if (
        value !== undefined &&
        (value.kind === "string" || value.kind === "quoted" || value.kind === "word")
      ) {
        searchPath = value.text;
      }
    }
  }
  if (!hasStringBody) {
    return null;
  }
  return { kind: "function", name, securityDefiner, searchPath };
}

/**
 * Parse one statement. Tokenizes `source`, then parses with offsets intact,
 * so `using` and `check` are exact source slices. Returns the structured
 * form, or null for anything else (other statements, malformed shapes,
 * unterminated quotes/comments — fail closed, the heuristic rules take
 * over). Never a partial structure.
 */
export function parseSource(source: string): ParsedStatement {
  const tokens = tokenize(source);
  if (tokens === null || tokens.length === 0) {
    return null;
  }
  if (!isWord(tokens[0], "create")) {
    return null;
  }
  const cursor: Cursor = { tokens, input: source, pos: 1 };
  if (isWord(peek(cursor), "policy")) {
    cursor.pos++;
    return parsePolicy(cursor);
  }
  // CREATE [OR REPLACE] VIEW — parseView handles the optional prefix.
  const view = parseView(cursor);
  if (view !== null) {
    return view;
  }
  // CREATE [OR REPLACE] FUNCTION — parseView may have advanced the cursor
  // while rejecting another shape, so restart at the token after CREATE.
  cursor.pos = 1;
  return parseFunction(cursor);
}
