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


test("pre-flight refuses before touching anything, and says why", async () => {
  const cases = [
    { name: "engine down", env: {}, seed: () => serve(""), code: 3, why: /no engine answers/ },
    { name: "EM on the wrong weights", env: {}, seed: () => serve(ED), code: 3, why: /not the main leg/ },
    { name: "engine busy, stranger", env: { PI_SESSION_ID: "" }, seed: () => writeFileSync(join(stateDir, "busy"), "1"), code: 4, why: /not idle/ },
    { name: "another live session", env: { FAKE_PI_PIDS: "4242 5150" }, seed: () => {}, code: 5, why: /exactly one live pi session/ },
  ];
  for (const row of cases) {
    row.seed();
    const r = await pibar(["ask"], { env: row.env });
    assert.equal(r.status, row.code, `${row.name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, row.why, row.name);
    assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
      `${row.name}: a refused ask must not have stopped anything`);
    assert.deepEqual(readdirSync(join(home, "state")), [], `${row.name}: a refused ask writes no state`);
    rmSync(join(stateDir, "busy"), { force: true });
    serve(EM);
  }
});
