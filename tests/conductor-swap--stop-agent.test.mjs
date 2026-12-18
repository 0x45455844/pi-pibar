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

test("a registered stop agent closes SM with no keystroke, and the stop files die with the leg", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // A stale sentinel from a refused leg: deleted before the fresh one goes out.
  writeFileSync(join(stopDirOf(), "request.sess-parent-1"), "stale\n");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /stop agent is registered \(sess-parent-1\)/);
  assert.match(log, /SM closed via its stop agent/);
  assert.doesNotMatch(callsText(), /C-d/, "the exit was pi's own — no keystroke at all");
  assert.equal(readState(id).phase, "done");
  for (const f of ["request.sess-parent-1", "request.sess-parent-1.consumed", "response.sess-parent-1"]) {
    assert.ok(!existsSync(join(stopDirOf(), f)), `${f} survived the leg`);
  }
});
test("the drain wait stands the engine idle between SM's close and the stop verb", async () => {
  // The knob the 144115 return asked for: SM dead, the engine standing idle while its
  // background writer flushes the last turns' restore points, and only then the SIGINT.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2", PIBAR_STOP_DRAIN_S: "1" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const smClosed = log.indexOf("SM closed via its stop agent");
  const drain = log.indexOf("drain wait 1s");
  assert.ok(smClosed >= 0, "SM closed");
  assert.ok(drain > smClosed, "the drain wait follows SM's close");
  const firstExec = log.indexOf("exec:", drain);
  assert.ok(firstExec > drain, "a verb follows the drain wait");
  assert.match(log.slice(firstExec, log.indexOf("\n", firstExec)), /exec:.*\bstop\b/,
    "the first verb after the drain wait is the EM stop");
  assert.equal(readState(id).phase, "done", "the wait did not break the leg");
});
test("a leading-zero wait is a plain integer and sleeps — only exactly 0 is off", async () => {
  // The pin: the off case is `0)`, not `0*`, so `00` — leading zero, not
  // exactly 0 — falls to the sleep. `00` exercises the same case edge as `07`
  // without paying a 7-second wait: sleep 00 is 0 seconds.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2", PIBAR_STOP_DRAIN_S: "00" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /drain wait 00s/, "a leading-zero integer waits and says so — it is not off");
  assert.equal(readState(id).phase, "done", "the wait did not break the leg");
});
test("the agent's busy refusal names the turn, sends no keystroke, and runs no engine verb", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // The agent's answer for THIS leg: it waited the bound and pi was still generating.
  writeFileSync(join(stopDirOf(), "response.sess-parent-1"),
    `${JSON.stringify({ state: "busy", request_id: id, waited_s: 2 })}\n`);
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_STOP_S: "2" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /still generating/);
  assert.match(log, /No keystroke is sent at a session mid-thought/);
  assert.doesNotMatch(callsText(), /C-d/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});
test("a stale refusal from another leg never refuses this one", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // A response left by a leg that died before its cleanup: it names another request,
  // and the id match is what keeps it from answering this one. The pane stays `node`
  // for one poll — the response is READ on that pass and must be ignored — before it
  // walks to the shell. Without the poll the pin would pass on any code at all.
  writeFileSync(join(stopDirOf(), "response.sess-parent-1"),
    `${JSON.stringify({ state: "busy", request_id: "r-some-other-leg", waited_s: 2 })}\n`);
  paneSeq("node", "node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2" } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(readLog(id), /SM closed via its stop agent/);
});
