/**
 * The suite's doorbell: `npm test` and `npm run test:fast`.
 *
 * `node --test` runs one process per FILE and parallelizes files, so the
 * suite's wall follows the slowest file (see tests/conductor-harness.mjs).
 * The cap below — availableParallelism - 1 — leaves one core for the box.
 * It is measured, not assumed: min(12, cores − 1) was tried first and
 * cost 128 s against the uncapped 105 s, so the cap is cores − 1, not a
 * fixed number; the commit that introduced it records both walls.
 *
 * `--fast` excludes the `conductor-*` shards (the prefix is load-bearing;
 * tests/shard-ratchet.test.mjs pins that every conductor shard imports
 * the harness, so the exclusion cannot silently miss one). Extra
 * arguments pass through to `node --test` (a reporter, --test-name-pattern).
 */
import { readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const fast = process.argv.includes("--fast");
const passthrough = process.argv.slice(2).filter((a) => a !== "--fast");

const files = readdirSync(resolve(root, "tests"))
  .filter((name) => name.endsWith(".test.mjs"))
  .sort()
  .map((name) => `tests/${name}`)
  .filter((name) => !(fast && name.startsWith("tests/conductor-")));

if (files.length === 0) {
  console.error("no test files under tests/");
  process.exit(1);
}

const concurrency = Math.max(1, availableParallelism() - 1);
const child = spawn(
  process.execPath,
  ["--experimental-strip-types", "--no-warnings", "--test",
   `--test-concurrency=${concurrency}`, ...passthrough, ...files],
  { cwd: root, stdio: "inherit" },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
