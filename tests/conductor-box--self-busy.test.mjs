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


test("a busy port whose mid-turn is the recorded launcher's own gets a wait — the leg proceeds when the turn ends", async () => {
  // The evidence: the launching session calls `ask` mid-turn; the EM serves that
  // session, so the port reports the launcher's OWN in-flight generation and the precheck
  // stands down — the swap refusing the session that ordered it. The fix's shape is
  // patience, not override: the ask carries the session's declaration, so the wait runs to
  // the turn's end and the leg proceeds.
  writeFileSync(join(stateDir, "busy"), "1");
  const child = pibar(["ask"], { env: { PIBAR_BUSY_WAIT_S: "10" } });
  // The doctrine: the release waits on an OBSERVED quantity, not a fixed sleep. The
  // log line that names the wait is the proof the pin's premise — the busy read
  // happened and the wait began — is in the tree before the turn ends, so the case
  // cannot pass on a machine too slow to have observed the busy at all.
  const logDir = join(home, "log");
  await waitFor("the pre-flight to name the wait",
    () => readdirSync(logDir).some((f) => readFileSync(join(logDir, f), "utf8")
      .includes("waiting for the turn to end")), 10000);
  rmSync(join(stateDir, "busy"), { force: true }); // the turn ends
  const r = await child;
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const log = readLog(id);
  assert.match(log, /waiting for the turn to end/);
  assert.match(log, /turn ended after/);
  assert.match(log, /PRECHECK  ok/);
  assert.ok(existsSync(join(home, "state", `${id}.json`)),
    "the wait must end in an asked-for leg, not a refusal");
});
test("a stranger's busy turn still stands down — no declaration, no wait (ruling 22)", async () => {
  // Ruling 22's column: the wait is the launcher's, and the declaration is what makes an
  // ask the launcher's. No declaration, the turn is not the launcher's own to wait through.
  writeFileSync(join(stateDir, "busy"), "1");
  const r = await pibar(["ask"], { env: { PI_SESSION_ID: "", PIBAR_BUSY_WAIT_S: "5" } });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /not idle/);
  assert.match(r.stdout, /no session declaration/);
  assert.match(r.stdout, /ruling 22/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a stood-down ask writes no state");
});
test("the wait is bounded — a turn that never ends refuses with the bound named", async () => {
  writeFileSync(join(stateDir, "busy"), "1");
  const r = await pibar(["ask"], { env: { PIBAR_BUSY_WAIT_S: "1" } });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /did not end within 1s/);
  assert.match(r.stdout, /still mid-turn/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused wait writes no state");
});
test("a live unrelated port does not refuse the leg — the box gates read the needs, not the bystanders", async () => {
  // The bystander refusal (a swap over OTHER_PORTS) was inverted: a restart leg was
  // refused because an engine that owns none of the leg's ports was resident, even when
  // EM and ED both fit the box. The gates now read what the leg needs — EM live and
  // serving the main leg, one session, the engine idle — and a port the leg does not own
  // is never a refusal. The fake lsof reports 8080 as listening; the ask must pass.
  const asked = await pibar(["ask"], { env: { FAKE_BYSTANDERS: "8080" } });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.match(readLog(id), /PRECHECK  ok/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "the ask itself must not have touched an engine — the swap runs detached");
});
test("the sampling knobs a stray shell left behind never reach the server", async () => {
  const stray = { TEMPERATURE: "0.9", TOP_P: "0.8", TOP_K: "40", SEED: "7", CTX: "128K" };
  const id = requestId((await pibar(["ask"], { env: stray })).stdout);
  assert.equal((await pibar(["run", id], { env: stray })).status, 0);

  const ups = callsText().split("\n").filter((line) => line.startsWith("cmd=up"));
  assert.ok(ups.length >= 2, "expected both legs to be started");
  for (const line of ups) {
    for (const knob of ["TEMPERATURE", "TOP_P", "TOP_K", "SEED", "CTX"]) {
      assert.match(line, new RegExp(`${knob}=( |$)`), `a stray ${knob} reached the shared settings: ${line}`);
    }
  }
  assert.match(ups.join("\n"), new RegExp(`cmd=up port=${port} MODEL=${ED}`));
  assert.match(ups.join("\n"), new RegExp(`cmd=up port=${port} MODEL=${EM}`));
});
