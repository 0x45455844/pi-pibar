/**
 * the swap itself: dry run, the resume line, the happy path, and kill -9 mid-flight.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, mkdirSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile, tick,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";
const stopDirOf = () => join(home, "state", "stop");
const registerAgent = (sid = "sess-parent-1") => {
  mkdirSync(stopDirOf(), { recursive: true });
  writeFileSync(join(stopDirOf(), `agent.${sid}`), `${JSON.stringify({ pid: 4242 })}\n`);
};

test("the stop bound refuses naming the pane and the agent's last answer", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // The agent never answers (it crashed, or the pane lied): the bound is what refuses,
  // and the refusal names what the code OBSERVED — the pane and the absent answer.
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_STOP_S: "0" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /did not reach a shell within the stop bound/);
  assert.match(log, /<none>/);
  assert.doesNotMatch(callsText(), /C-d/);
});
test("the polite stop wait renews the lease — a max-length wait never ages it out", async () => {
  // The polite-stop-wait mechanism: SM_STOP_S (120) > LEASE_S (90) by default, so a polite wait
  // that renews nothing ALWAYS expires the lease mid-wait, and a guard watching the
  // record reads expired lease + live pid + `ready` port as a false wedge. The fix is
  // the sd_exit_wait discipline: renew at the top of every poll. The test tunes the
  // seam the bug lives on — LEASE_S below SM_STOP_S — and samples the lease file
  // past the TTL while the wait is still running: a renewed lease reads alive.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  const leaseFile = join(home, "state", `${id}.lease`);
  const leaseExpires = () => JSON.parse(readFileSync(leaseFile, "utf8")).expires_at;
  const run = spawnPibar(["run", id], {
    env: { FAKE_PANE_CMD: "node", PIBAR_SM_STOP_S: "3", PIBAR_LEASE_S: "1" },
  });
  try {
    await waitFor("the polite wait to begin", () => readLog(id).includes("stop agent is registered"));
    // Past the TTL, still inside the wait: without the per-poll renew the lease file
    // would read expired here (it was taken before the wait began).
    await new Promise((done) => setTimeout(done, 1500));
    assert.ok(run.exitCode === null, "the leg is still inside the stop wait when the sample is taken");
    const first = leaseExpires();
    assert.ok(first > Date.now() / 1000, `the lease aged out mid-wait (expired at ${new Date(first * 1000).toISOString()})`);
    await new Promise((done) => setTimeout(done, 600));
    assert.ok(leaseExpires() >= first, "a lease that stops advancing is a wait that stopped renewing");
  } finally {
    if (run.exitCode === null) run.kill("SIGKILL");
  }
});
test("the fallback keystroke path names a ctrl+D send that failed", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  // No agent registered under the recorded session id: the keystroke path is the
  // fallback, and there the send's status is checked — a send that failed is named,
  // not burned as a bound at a session that never heard.
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", FAKE_C_D_FAIL: "1", PIBAR_SM_CLOSE_S: "2" } });
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /ctrl\+D send itself failed/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});
