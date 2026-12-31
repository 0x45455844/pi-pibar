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
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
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
  "lib/ed-menu.json.example",
  "lib/models.json.example",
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

// A5: the examples SEED a box. Copying them into a scratch agent dir as the
// live names and reading them back through the readers that own them is the
// whole claim — an example that parses as JSON but refuses in engines.py /
// ed_menu.py / leg.py seeds a broken box.
test("the examples seed a scratch agent dir that parses via engines.py, ed_menu.py and leg.py", () => {
  const PY = process.env.PY || "python3";
  const agentDir = mkdtempSync(join(tmpdir(), "pibar-seed-"));
  try {
    copyFileSync(join(REPO, "lib/engines.json.example"), join(agentDir, "engines.json"));
    copyFileSync(join(REPO, "lib/ed-menu.json.example"), join(agentDir, "ed-menu.json"));

    const resolved = spawnSync(PY, [join(REPO, "lib/engines.py"), "resolve", "--provider", "Example",
                                    "--file", join(agentDir, "engines.json")], { encoding: "utf8" });
    assert.equal(resolved.status, 0, `${resolved.stdout}${resolved.stderr}`);
    assert.match(resolved.stdout, /^family=example-ctl$/m);

    const checked = spawnSync(PY, [join(REPO, "lib/ed_menu.py"), "check",
                                   "--file", join(agentDir, "ed-menu.json")], { encoding: "utf8" });
    assert.equal(checked.status, 0, `${checked.stdout}${checked.stderr}`);
    assert.match(checked.stdout, /^ok$/m);

    copyFileSync(join(REPO, "lib/models.json.example"), join(agentDir, "models.json"));
    const resolvedModels = spawnSync(PY, [join(REPO, "lib/leg.py"), "resolve", "--provider", "Example",
                                          "--file", join(agentDir, "models.json")], { encoding: "utf8" });
    assert.equal(resolvedModels.status, 0, `${resolvedModels.stdout}${resolvedModels.stderr}`);
    assert.match(resolvedModels.stdout, /^host=127\.0\.0\.1$/m);
    assert.match(resolvedModels.stdout, /^port=8100$/m);
    assert.match(resolvedModels.stdout, /^model=example-model-id$/m);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});
