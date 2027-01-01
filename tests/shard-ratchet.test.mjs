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

test("every conductor shard imports the conductor harness; every transition shard its own", () => {
  const stray = [];
  for (const name of files) {
    const text = readFileSync(join(REPO, "tests", name), "utf8");
    if (name.startsWith("conductor-") && !text.includes("./conductor-harness.mjs")) {
      stray.push(`${name} does not import ./conductor-harness.mjs`);
    }
    if (name.startsWith("transition-") && !text.includes("./transition-harness.mjs")) {
      stray.push(`${name} does not import ./transition-harness.mjs`);
    }
  }
  assert.deepEqual(stray, [],
    `shards without their harness — test:fast's prefix exclusion assumes the split:\n  ${stray.join("\n  ")}`);
});

