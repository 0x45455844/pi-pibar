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
// substring hunt: a commented-out import, or one named inside a string,
// is not an import. The scan skips line/block comments and string
// literals (single, double, template), then, at an `import`/`export`
// keyword, walks the declaration to its `from` specifier (or a bare
// side-effect import). Dynamic `import(...)` is not a static import.
function importedSpecifiers(text) {
  const specs = [];
  const n = text.length;
  let i = 0;
  const skipTrivia = () => {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      if (text.startsWith("//", i)) { i = text.indexOf("\n", i); if (i === -1) { i = n; return; } i++; }
      else if (text.startsWith("/*", i)) { const end = text.indexOf("*/", i + 2); i = end === -1 ? n : end + 2; }
      else return;
    }
  };
  const readString = () => {
    const quote = text[i];
    i++;
    let value = "";
    while (i < n && text[i] !== quote) {
      if (text[i] === "\\" && i + 1 < n) { value += text[i + 1]; i += 2; }
      else { value += text[i]; i++; }
    }
    i++; // closing quote
    return value;
  };
  const skipString = () => { readString(); };
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && (text.startsWith("//", i) || text.startsWith("/*", i))) { skipTrivia(); continue; }
    if (ch === '"' || ch === "'" || ch === "`") { skipString(); continue; }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(text[i])) i++;
      const word = text.slice(start, i);
      if (word !== "import" && word !== "export") continue;
      skipTrivia();
      if (text[i] === "(") continue; // dynamic import() — not a declaration
      // Walk the declaration: bindings, braces, `* as name`, until `from`
      // or a bare specifier string; stop at `;` or end of input.
      for (;;) {
        skipTrivia();
        if (i >= n || text[i] === ";") break;
        if (text[i] === '"' || text[i] === "'") { specs.push(readString()); break; }
        if (text[i] === "{") { const end = text.indexOf("}", i); i = end === -1 ? n : end + 1; continue; }
        if (/[A-Za-z_$]/.test(text[i])) {
          const wStart = i;
          while (i < n && /[A-Za-z0-9_$]/.test(text[i])) i++;
          if (text.slice(wStart, i) === "from") { skipTrivia(); if (text[i] === '"' || text[i] === "'") specs.push(readString()); break; }
          continue;
        }
        i++;
      }
      continue;
    }
    i++;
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
  assert.deepEqual(importedSpecifiers('// import { x } from "./conductor-harness.mjs";'), []);
  assert.deepEqual(importedSpecifiers('/* import { x } from "./conductor-harness.mjs"; */'), []);
  assert.deepEqual(importedSpecifiers('const s = "import { x } from \'./conductor-harness.mjs\'";'), []);
  assert.deepEqual(importedSpecifiers('const s = `import { x } from "./conductor-harness.mjs"`;'), []);
  assert.deepEqual(importedSpecifiers('import {\n  a,\n  b,\n} from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('export { helper } from "./conductor-harness.mjs";'), ["./conductor-harness.mjs"]);
  assert.deepEqual(importedSpecifiers('const m = await import("./conductor-harness.mjs");'), []);
});
