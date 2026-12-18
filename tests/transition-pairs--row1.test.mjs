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

test("row 1: the swap's ctl verbs are pinned line for line, and so is the phase walk", async () => {
  // THE regression pin of the transition derivation. Everything else in this commit is a branch, and a branch is
  // only safe while the path it did not take is byte-identical to the path it replaced: stop
  // EM, load ED on the SAME port, run the leg, stop ED, bring EM back — four verbs, one port,
  // the two models in the right order. A future edit that "just reorders" one of them stops a
  // live engine in the wrong order, and the only thing between that and this file is this
  // array. Captured from the conductor suite's happy path and restated here in full.
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart",
               "the default pair no longer derives the swap this pin is about");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);

  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${ED_REMOTE}`,
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the row-1 swap changed its verbs — that is a live engine moved in a different order");

  // The phases are the same sequence seen from the record: the verbs say what the box got and
  // the history says what the conductor believed at the time, and the two disagreeing is the
  // failure the exit rule was written for.
  assert.deepEqual(readState(id).history.map((h) => h.phase),
    ["em_stopped", "ed_loading", "ed_ready", "running", "ed_stopped", "em_starting", "done"]);
  assert.equal(served(emPort), EM, "the box ends on the main leg");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});
