/**
 * The shard ratchet — a test file may not grow back into a serial monolith.
 *
 * `node --test` parallelizes FILES, never cases inside one, so the wall
 * follows the slowest file: conductor.test.mjs once held 388 s of a 391 s
 * suite. The split fixed that once; new cases appended to the biggest
 * files drifted the wall back to 173 s. Lines are not time — a file's
 * weight is its measured seconds — but a line count is a deterministic
 * tripwire where a wall-time assertion would be a load flake. Every
 * `tests/*.test.mjs` must stay under CAP below (current maximum 848);
 * a file that outgrows it is split at a `// ----` fence (or by case
 * groups), and the CAP moves consciously, in the commit message, the
 * way the spawn ratchet's CAP moves.
 *
 * The prefix half pins the other half of the split: `test:fast` excludes
 * `tests/conductor-*` by name, so every conductor shard must import the
 * conductor harness (and every transition shard its own) — a shard that
 * grows its own setup has already stopped being a shard.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "..");
const CAP = 900;

const files = readdirSync(join(REPO, "tests"))
  .filter((name) => name.endsWith(".test.mjs"))
  .sort();

test(`no test file exceeds ${CAP} lines (current maximum 848)`, () => {
  const over = [];
  for (const name of files) {
    const lines = readFileSync(join(REPO, "tests", name), "utf8").split("\n").length;
    if (lines > CAP) over.push(`${name} (${lines} lines)`);
  }
  assert.deepEqual(over, [],
    `test files over the ${CAP}-line CAP — split at a section fence or move the CAP consciously:\n  ${over.join("\n  ")}`);
});

// The specifiers a file actually imports, read as declarations — not a
// substring hunt: a commented-out import, an `import` object key, or an
// `import.meta.resolve` call is not an import. Node ships no public
// module parser, so this parses the import/export declaration grammar
// over a token stream (comments and strings are tokens' absence, never
// their content): a declaration is an `import`/`export` keyword in
// statement position (start of file, or after `;`/`}`), followed by the
// binding forms the grammar allows, ending in a `from` specifier (or a
// bare side-effect import). Dynamic `import(...)` and `import.meta` are
// not declarations. Nothing else in the file is judged.
function tokenize(text) {
  const tokens = [];
  const n = text.length;
  let i = 0;
  let nlBefore = false;
  const isLineTerminator = (c) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";
  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) { if (isLineTerminator(ch)) nlBefore = true; i++; continue; }
    if (text.startsWith("//", i)) {
      let end = i;
      while (end < n && !isLineTerminator(text[end])) end++;
      if (end < n) nlBefore = true; // the terminator that ends the comment
      i = end;
      continue;
    }
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      const bodyEnd = end === -1 ? n : end;
      for (let j = i + 2; j < bodyEnd; j++) if (isLineTerminator(text[j])) { nlBefore = true; break; }
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      let value = "";
      while (i < n && text[i] !== quote) {
        if (text[i] === "\\" && i + 1 < n) { value += text[i + 1]; i += 2; }
        else { value += text[i]; i++; }
      }
      i++; // closing quote
      tokens.push({ type: "string", value, nlBefore });
      nlBefore = false;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(text[i])) i++;
      tokens.push({ type: "ident", value: text.slice(start, i), nlBefore });
      nlBefore = false;
      continue;
    }
    // Multi-character operators are one token: `++`/`--` must not read
    // as two continuing `+`/`-` operators (postfix vs prefix matters).
    const OPS = [">>>=", "...", "**=", "<<=", ">>=", "&&=", "||=", "??=",
      "===", "!==", "++", "--", "**", "<<", ">>", ">>>", "&&", "||", "??", "?.", "=>",
      "==", "!=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^="];
    const op = OPS.find((o) => text.startsWith(o, i)); // longest first
    if (op) { tokens.push({ type: "punct", value: op, nlBefore }); i += op.length; }
    else { tokens.push({ type: "punct", value: ch, nlBefore }); i++; }
    nlBefore = false;
  }
  return tokens;
}

function importedSpecifiers(text) {
  const tokens = tokenize(text);
  const specs = [];
  const at = (j) => tokens[j];
  const isIdent = (j, v) => at(j)?.type === "ident" && (v === undefined || at(j).value === v);
  const isPunct = (j, v) => at(j)?.type === "punct" && at(j).value === v;
  const isString = (j) => at(j)?.type === "string";
  // Skip a `{ ... }` binding list, counting braces token by token (a
  // brace inside a comment is already gone; nesting cannot occur in
  // import/export lists, but counting keeps the walk honest).
  const skipBraces = (j) => {
    let depth = 0;
    while (at(j)) {
      if (isPunct(j, "{")) depth++;
      else if (isPunct(j, "}")) { depth--; if (depth === 0) return j + 1; }
      j++;
    }
    return j;
  };
  const fromSpecifier = (j) => { // tokens[j] is `from`; return [specifier, next]
    if (isString(j + 1)) return [at(j + 1).value, j + 2];
    return [undefined, j + 1];
  };
  // Statement position: start of file, after `;`/`}`, or after a line
  // terminator that ends the previous statement (ASI) — but not when the
  // previous token continues it (an operator, a `.`/`(`/`[`, or a
  // keyword that takes an expression next).
  const CONTINUES = new Set([
    ".", ",", "(", "[", "+", "-", "*", "/", "%", "=", "<", ">", "!", "&", "|", "?", ":",
    "return", "typeof", "instanceof", "in", "of", "new", "delete", "void",
    "yield", "await", "case", "do", "else", "extends", "catch", "finally", "throw",
  ]);
  const valueEnding = (t) => t && (t.type === "ident" || t.type === "string"
    || (t.type === "punct" && (t.value === "]" || t.value === ")" || t.value === "++" || t.value === "--")));
  for (let k = 0; k < tokens.length; k++) {
    if (!isIdent(k, "import") && !isIdent(k, "export")) continue;
    const prev = tokens[k - 1];
    // A `++`/`--` is a continuation only as a prefix operator; after a
    // value-ending token it is postfix and the statement may end.
    const prevContinues = prev && (prev.value === "++" || prev.value === "--")
      ? !valueEnding(tokens[k - 2])
      : prev && CONTINUES.has(prev.value);
    const atStatement = !prev
      || (prev.type === "punct" && (prev.value === ";" || prev.value === "}"))
      || (tokens[k].nlBefore && !prevContinues);
    if (!atStatement) continue; // not statement position
    if (isIdent(k, "import")) {
      const j = k + 1;
      if (isString(j)) { specs.push(at(j).value); continue; } // bare import
      if (isPunct(j, ".") || isPunct(j, "(")) continue; // import.meta / dynamic
      if (isPunct(j, "*")) { // * as name from "..."
        if (isIdent(j + 1, "as") && isIdent(j + 2) && isIdent(j + 3, "from")) {
          const [spec] = fromSpecifier(j + 3); if (spec !== undefined) specs.push(spec);
        }
        continue;
      }
      if (isPunct(j, "{")) { // { ... } from "..."
        const after = skipBraces(j);
        if (isIdent(after, "from")) { const [spec] = fromSpecifier(after); if (spec !== undefined) specs.push(spec); }
        continue;
      }
      if (isIdent(j)) { // default binding, then `from`, `, { ... } from`, or `, * as name from`
        if (isIdent(j + 1, "from")) { const [spec] = fromSpecifier(j + 1); if (spec !== undefined) specs.push(spec); }
        else if (isPunct(j + 1, ",") && isPunct(j + 2, "{")) {
          const after = skipBraces(j + 2);
          if (isIdent(after, "from")) { const [spec] = fromSpecifier(after); if (spec !== undefined) specs.push(spec); }
        } else if (isPunct(j + 1, ",") && isPunct(j + 2, "*")) {
          if (isIdent(j + 3, "as") && isIdent(j + 4) && isIdent(j + 5, "from")) {
            const [spec] = fromSpecifier(j + 5); if (spec !== undefined) specs.push(spec);
          }
        }
      }
    } else { // export
      const j = k + 1;
      if (isPunct(j, "*")) { // * [as name | as "name"] from "..."
        if (isIdent(j + 1, "from")) { const [spec] = fromSpecifier(j + 1); if (spec !== undefined) specs.push(spec); }
        else if (isIdent(j + 1, "as") && (isIdent(j + 2) || isString(j + 2)) && isIdent(j + 3, "from")) {
          const [spec] = fromSpecifier(j + 3); if (spec !== undefined) specs.push(spec);
        }
        continue;
      }
      if (isPunct(j, "{")) { // { ... } [from "..."]
        const after = skipBraces(j);
        if (isIdent(after, "from")) { const [spec] = fromSpecifier(after); if (spec !== undefined) specs.push(spec); }
      }
    }
  }
  return specs;
}

test("every conductor shard imports the conductor harness; every transition shard its own", () => {
  const stray = [];
  for (const name of files) {
    const specs = importedSpecifiers(readFileSync(join(REPO, "tests", name), "utf8"));
    if (name.startsWith("conductor-") && !specs.includes("./conductor-harness.mjs")) {
      stray.push(`${name} does not import ./conductor-harness.mjs`);
    }
    if (name.startsWith("transition-") && !specs.includes("./transition-harness.mjs")) {
      stray.push(`${name} does not import ./transition-harness.mjs`);
    }
  }
  assert.deepEqual(stray, [],
    `shards without their harness — test:fast's prefix exclusion assumes the split:\n  ${stray.join("\n  ")}`);
});

test("the import scan reads declarations, not mentions", () => {
  assert.deepEqual(importedSpecifiers('import { test } from "node:test";'), ["node:test"]);
  assert.deepEqual(importedSpecifiers('import "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import def from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import def, { a } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import * as ns from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import * as from from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import def, * as ns from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import {\n  a,\n  b,\n} from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('import { a /* } */ } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('export { helper } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('export * as ns from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('export { helper };'), []);
  assert.deepEqual(importedSpecifiers('// import { x } from "./conductor-harness.mjs";'), []);
  assert.deepEqual(importedSpecifiers('/* import { x } from "./conductor-harness.mjs"; */'), []);
  assert.deepEqual(importedSpecifiers('const s = "import { x } from \'./conductor-harness.mjs\'";'), []);
  assert.deepEqual(importedSpecifiers('const s = `import { x } from "./conductor-harness.mjs"`;'), []);
  assert.deepEqual(importedSpecifiers('const m = await import("./conductor-harness.mjs");'), []);
  assert.deepEqual(importedSpecifiers('const x = { import: "./conductor-harness.mjs" };'), []);
  assert.deepEqual(importedSpecifiers('const r = import.meta.resolve("./conductor-harness.mjs");'), []);
  assert.deepEqual(importedSpecifiers('const x = { import: 1 }; import { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('const x = 1\nimport { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('const x = 1\nimport def, { a } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('const x = {\n  import: "./conductor-harness.mjs"\n};'), []);
  assert.deepEqual(importedSpecifiers('export * as "harness" from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('// note\nimport { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('/* multi\nline */ import { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('const x = 1 /* multi\nline */ import { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('value++\nimport { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('++value\nimport { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('const x = value++\nimport { y } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
});
