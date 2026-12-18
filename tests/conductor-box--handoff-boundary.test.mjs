/**
 * the handoff boundary, the exit rule, and the box preconditions.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief, bumpTick,
} from "./conductor-harness.mjs";
function gatelessRepo() {
  const dir = join(root, `repo-${bumpTick()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Fixture\n\nNo gate here.\n");
  // A commit, because §0's `scope:` is the repo's HEAD and the linter refuses an empty one.
  // GATELESS is still the point of the fixture: no `.gate`, so the ladder answers nothing.
  return initRepo(dir);
}
function emptyHandoffFile(extra = "") {
  const file = join(root, `handoff-${bumpTick()}.md`);
  writeFileSync(file, `---
id: r-boundary
role: reviewer
engine: ED/Splash:8100
parent_session: sess-parent-1
cwd: .
scope: [HEAD]
deadline_s: 60
---

## 1. TASK

Review the conductor in the repo named in the front matter.${extra ? ` ${extra}` : ""}

## 2. REASONING

- One implementation per rule, and the drift is invisible until one side decides differently.

## 3. JOB

- Read the boundary against the pins.

## 4. STATE

## 5. RULINGS

- A hand-typed §4 stays refused.

## 6. NEXT

1. Fix every finding and re-run the gate named in §3.
`);
  return file;
}
const swapVerbs = () => verbs().filter((v) => ["up", "stop", "restart"].includes(v));


test("ask --no-measure records the waiver on the request, and §4 is previewed by the ladder", async () => {
  // Two halves of one ruling: the waiver is a FACT ON THE REQUEST rather than a flag the
  // operator re-types at every verb, and the §4 the dry run promises comes from the SAME
  // resolver the pen calls — so a preview cannot advertise a §4 the writer would refuse.
  const repo = gatelessRepo();
  writeFileSync(join(repo, ".gate"), "npm test\n");

  const dry = await pibar(["ask", "--dry-run", "--repo", repo]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(readLog(requestId(dry.stdout), true),
               /§4\s+rung: inherited — §4 will carry `- inherited: \.gate`/);

  const asked = await pibar(["ask", "--repo", repo, "--no-measure"]);
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(readState(requestId(asked.stdout)).request.no_measure, 1,
               "the waiver is not on the record, so nothing downstream can honour it");

  // And a request that waived nothing carries no waiver: the boundary's branch opens on the
  // RECORD, not on a flag some other verb remembered.
  resetHome();
  const plain = await pibar(["ask", "--repo", repo]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(readState(requestId(plain.stdout)).request.no_measure, undefined,
               "a waiver nobody asked for is not assumed");
});
test("run waives an empty §4 for the request that carries the waiver, and says so", async () => {
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /WAIVED  §4 empty by request \(request\.no_measure=1\)/, log);
  // The waived reasons are printed rather than swallowed: a reader has to be able to see
  // WHAT was let past, or the log says "ok" about a handoff that is not ok.
  assert.match(log, /~ §4 STATE \(line \d+\) is empty/, log);
  assert.doesNotMatch(log, /REFUSED  the handoff/, log);
  assert.deepEqual(swapVerbs(), ["stop", "up", "stop", "up"],
                   "the leg ran — the boundary let the request through");
  assert.equal(readState(id).phase, "done");
});
test("an empty §4 with no recorded waiver is refused at the boundary", async () => {
  // The same file, the same repo, one flag missing: the waiver is on the record or the
  // check stands, and this is the case that says a hole did not open.
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /REFUSED  the handoff fails the shape check: /);
  assert.deepEqual(swapVerbs(), [], "no engine verb runs behind a refused handoff");
  assert.equal(readState(id).phase, "failed");
});
test("run refuses a handoff the waiver does not cover, before any engine verb", async () => {
  // Emptiness is detected SEPARATELY from broken: the §4 here is empty and so is waivable,
  // and §1 carries a number with no command beside it, which is not. The waiver covers the
  // first and refuses on the second — a waiver that swallowed the whole check would send a
  // broken brief to a leg with the engine already stopped, and afterwards the emptiness and
  // the breakage are indistinguishable in the log.
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile("Twelve findings, 12 unmeasured.")]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /REFUSED  the handoff fails the shape check, and the request's --no-measure does not cover it/, log);
  assert.match(log, /number with no command/, log);
  assert.doesNotMatch(log, /WAIVED/, log);
  assert.deepEqual(swapVerbs(), [],
                   "the boundary is before the first verb: a refusal costs a minute, not a swap");
  assert.equal(readState(id).phase, "failed");
});
