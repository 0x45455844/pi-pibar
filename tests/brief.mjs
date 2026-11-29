/**
 * The brief the suites ask with, and the two things a fixture repo now has to carry.
 *
 * Since T4b.3c2b-ii `ask` WRITES the brief: `--task` is the BODY (§1/§2/§3/§5/§6 — no §0,
 * no §4, nothing above §1) and the handoff the leg reads is composed from it on the pen's
 * one write path. So a call that names no brief is a bad call, and most of this suite's
 * `ask` sites predate the body: they were written when `ask` recorded a pointer to a file
 * somebody else had written. THIS module is what those sites are provisioned with, so the
 * suites say what they mean about the swap and not about the plumbing. A case whose subject
 * IS the missing brief opts out with `brief: false`.
 *
 * The body is deliberately pointer-free and number-free: it is composed into a handoff in
 * EVERY fixture repo and in this repo, and `handoff.check` resolves `file:line` and `§`
 * pointers and every measurement-shaped number in `--repo` — a body that named a file would
 * be a body that only passes the linter in one of them.
 *
 * A fixture repo that wants to be asked over has two things a plain directory lacks:
 *
 *   * a HEAD — `ask` passes `--scope $(git -C repo rev-parse --short HEAD)`, `handoff.py`
 *     refuses an empty `scope:`, and a repo with no commit therefore writes nothing;
 *   * a gate — §4 must be FILLABLE to write at all, and `--no-measure` waives the SEND and
 *     never the write. `gateAt` gives it a `.gate` that runs nothing: rung 2 inherits the
 *     PATH and executes none of it, so a fixture never runs a command by being asked over.
 *     (Declaring `--measure` in the helper instead would put `request.measure.1` on records
 *     that pin its ABSENCE.)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The default body: the five sections a BODY carries, and nothing the linter resolves. */
export const BODY = `## 1. TASK

Review the change in the repo named in the front matter and say what is wrong with it.

## 2. REASONING

- The leg's brief is a handoff, and a handoff has two authors: the body is the SM's half and
  §0 and §4 are the tool's, so a body that typed either is a collision the writer refuses.

## 3. JOB

- Read the diff and its tests, then name what is wrong and where.

## 5. RULINGS

- Nothing is ruled here; the leg's findings are the answer.

## 6. NEXT

1. Fix every finding and re-run the gate the front matter names.
`;

/** Write the default body where a suite keeps its fixtures; -> the path to ask with. */
export function bodyAt(dir, name = "BRIEF.md") {
  const file = join(dir, name);
  writeFileSync(file, BODY);
  return file;
}

/**
 * The argv the suites' body-less `ask` sites become: `--task <the default body>`, and
 * nothing else. A call that already names a brief (`--task`, `--handoff`) or that means to
 * have none (`--dry-run`, where a missing brief is legal and NOTHING is composed — the dry run
 * that writes is the one that names its own `--task`) is passed through untouched, so the
 * helper provisions the old sites and never overrules a case that chose its own brief.
 */
export function withBrief(args, body) {
  if (args[0] !== "ask") return args;
  const named = args.some((a) => a === "--task" || a.startsWith("--task=")
    || a === "--handoff" || a.startsWith("--handoff=") || a === "--dry-run");
  return named ? args : [...args, "--task", body];
}

/**
 * A repo the linter will scope: `git init`, an identity that does not read the operator's
 * config, and one commit. Returns the repo, because the suites pass these around.
 */
export function initRepo(dir) {
  const git = (args) => {
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  };
  git(["init", "-q"]);
  git(["config", "user.email", "tests@example.com"]);
  git(["config", "user.name", "pibar tests"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "the fixture repo"]);
  return dir;
}

/** Rung 2's gate: a `.gate` naming a command that runs nothing, so §4 is fillable. */
export function gateAt(dir, line = "printf ok\n") {
  const file = join(dir, ".gate");
  writeFileSync(file, line);
  return file;
}

/** A fixture repo `ask` can write a handoff about: a file, a HEAD, and a gate. */
export function askableRepo(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Fixture\n\nThe repo under review.\n");
  gateAt(dir);
  return initRepo(dir);
}
