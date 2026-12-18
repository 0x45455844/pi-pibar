/**
 * The derived pair's verbs — clause 1, clause 2, the `stop` leg — and the cold-start
 * contract. A shard of the transition suite; see transition-harness.mjs.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, writeFileSync, tmpdir, join, resolve,
  REPO, PIBAR, FAKE_BIN, PY, EM, ED_LOCAL, ED_REMOTE,
  emPort, edLocalPort, edRemotePort, edHttpPort, edNowherePort,
  root, stateDir, home, calls, bodyFile, modelsFile, enginesFile,
  resetHome, env, pibar, run, requestId, STATE_PY, readState, readLog, recorded,
  callsText, ctlCalls, served, serve, waitFor, editTransition,
} from "./transition-harness.mjs";

test("a `stop` leg stops EM, runs on ED's own triple, and restores EM — verb for verb", async () => {
  // The transition that replaces unload: EM stops clean (the restart path's first
  // verb), ED answers on its own socket (its owner started it; pibar starts nothing), the
  // leg runs against ED's RECORDED triple, and the exit rule brings EM back.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "stop");
  assert.equal(base.engine.ed.port, edLocalPort, "the leg did not record ED's declared port");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  // THE CLAUSE, asserted on the ctl's call log: the same EM stop verb the restart path drives
  // (one stop), the EM restore on the exit rule (one up), and NO verb at all against ED's port.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "a stop leg issued a verb the transition does not own — or missed its EM restore");
  assert.equal(served(emPort), EM, "the main leg is not back after the exit rule");
  assert.equal(state.engine.ed.model, ED_LOCAL, "ED's id is not the id ED's own triple served");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.deepEqual(state.history.map((h) => h.phase),
    ["em_stopped", "ed_ready", "running", "em_starting", "done"],
    "the stop leg's phase walk — the same shape the restart leg walks, minus the reload");
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});
test("the drain wait stands before the stop leg's EM stop, and changes no verb", async () => {
  // The same knob as the conductor suite's case, on the `stop` transition's seam: SM dead,
  // the engine idle while the background writer flushes, then the SIGINT — and the leg's
  // verbs byte-identical to the pin above.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const ran = await pibar(["run", id], { env: { PIBAR_STOP_DRAIN_S: "1" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const drain = log.indexOf("drain wait 1s");
  assert.ok(drain >= 0, "the drain wait is logged on the stop leg");
  const firstExec = log.indexOf("exec:", drain);
  assert.ok(firstExec > drain, "a verb follows the drain wait");
  assert.match(log.slice(firstExec, log.indexOf("\n", firstExec)), /exec:.*\bstop\b/,
    "the first verb after the drain wait is the EM stop");
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the wait changed the stop leg's verbs");
});
test("a `stop` leg refuses a busy EM at `ask`, before the box gates let anything through", async () => {
  // The box gate exists to protect the engine stop; a leg that stops EM under a mid-turn
  // clamps the same stop the restart leg refuses. Nothing is stopped, nothing is composed.
  // The ask carries the session's declaration, so the busy turn gets the WAIT — and
  // a turn that never ends refuses at the bound, the refusal naming it.
  writeFileSync(join(stateDir, `busy-${emPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL],
    { env: { PIBAR_BUSY_WAIT_S: "1" } });
  assert.equal(asked.status, 4, `a busy EM was accepted: ${asked.stdout}${asked.stderr}`);
  assert.match(readLog(requestId(asked.stdout)), /did not end within 1s/);
  assert.deepEqual(ctlCalls(), [], "a refused stop asked the box for a verb");
  assert.deepEqual(recorded(), [], "a refused stop wrote a state file");
});
test("a `stop` leg whose ED is dead at run is refused before EM is stopped", async () => {
  // The leg gates are asked AGAIN at run — a port changes hands between `ask` and `run` —
  // and the check happens BEFORE the first verb: a leg against a dead ED never costs the box
  // a stopped EM.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  writeFileSync(join(stateDir, String(edLocalPort)), "");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, "a leg against a dead ED stopped EM anyway");
  const log = readLog(id);
  assert.match(log, /LEG-GATE FAIL  no door answers with an id on 127\.0\.0\.1:/);
  assert.deepEqual(ctlCalls(), [], "a dead-ED stop leg issued an engine verb");
  assert.equal(served(emPort), EM, "a refused stop leg stopped EM");
  assert.equal(readState(id).phase, "failed");
});
