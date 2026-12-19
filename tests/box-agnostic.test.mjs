/**
 * Box-facts-outside pin: pibar code is box-agnostic — box facts live outside
 * the component (the agent dir holds the configs; the *.example.* files beside
 * the code that reads them teach the schema).
 *
 * Fails when a code file bakes an ABSOLUTE personal home path (/Users/<name>,
 * /home/<name> not rooted at a variable); fixtures root fake paths at tmpdir
 * or a neutral "/repo". Variable-rooted paths ("$t/home/...") are not baked
 * facts. Doc prose and ruling attributions in comments are the narration class
 * (migrate per touch, not mass-rewrite) and are not scanned; naming a box in
 * code is review-visible, not grep-able.
 *
 * Run:  npm run test:fast   (the iteration gate runs this file too)
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const BAKED_HOME = /(^|[^A-Za-z0-9_])\/(Users|home)\//;
const CODE_EXT = new Set([".ts", ".js", ".mjs", ".cjs", ".py", ".sh", ".json", ".toml"]);
const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", ".pytest_cache"]);
const PIN_FILE = join(REPO, "tests", "box-agnostic.test.mjs");
const EXAMPLES = [
  "extensions/delegate-temperature.json.example",
  "extensions/delegate-repeat.json.example",
  "lib/engines.json.example",
];

function* codeFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (SKIP_DIRS.has(entry) || entry.endsWith(".egg-info")) continue;
    let st;
    try {
      st = statSync(p);
    } catch {
      continue; // broken symlink or unreadable: not code this pin scans
    }
    if (st.isDirectory()) yield* codeFiles(p);
    else if (st.isFile()) yield p;
  }
}

const isCode = (p) => {
  const dot = p.lastIndexOf(".");
  const ext = dot === -1 ? "" : p.slice(dot);
  return CODE_EXT.has(ext) || /\.(json|toml)\.example$/.test(p);
};

test("no code file bakes an absolute personal home path", () => {
  const offenders = [];
  for (const p of codeFiles(REPO)) {
    if (p === PIN_FILE || !isCode(p)) continue;
    let text;
    try {
      text = readFileSync(p, "utf8");
    } catch {
      continue; // binary: not code this pin scans
    }
    text.split("\n").forEach((line, i) => {
      if (BAKED_HOME.test(line)) offenders.push(`${relative(REPO, p)}:${i + 1}`);
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `baked personal paths in code — derive them or root fixtures at tmpdir:\n  ${offenders.join("\n  ")}`,
  );
});

test("the example configs parse and carry the house comment key", () => {
  for (const rel of EXAMPLES) {
    const parsed = JSON.parse(readFileSync(join(REPO, rel), "utf8"));
    assert.ok(
      Object.keys(parsed).some((k) => k.startsWith("_")),
      `${rel} has no _-prefixed comment key (house pattern: keys starting with _ are never names)`,
    );
  }
});
