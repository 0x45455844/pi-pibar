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

test("B7: an ED absent from engines.json is not needed on a `none` leg — ask still succeeds", async () => {
  // `engines.json` is consulted for the EM at ask and for the ED only at
  // cold-start; a `none` leg drives no engine, so a missing ED row is a
  // gap named by engines.py when asked, not a refusal at the keyboard.
  const dir = mkdtempSync(join(tmpdir(), "pibar-b7-no-ed-row-"));
  const sparse = join(dir, "engines.json");
  writeFileSync(sparse, JSON.stringify({ engines: { Splash: { family: "splash", tier: 3 } } }));
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1", PIBAR_ENGINES_JSON: sparse } });
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(readState(requestId(asked.stdout)).engine.em.transition, "none");
  rmSync(dir, { recursive: true, force: true });
});

test("a `none` leg issues no verb of any kind and leaves EM exactly where it was", async () => {
  // The seam is the whole of this case: `localhost` and `127.0.0.1` are one socket and two
  // spellings, and the seam says which one names this box. With `localhost` out of the seam,
  // the pair is EM here / ED on another box, and the obligation is to touch nothing local.
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "none");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.deepEqual(ctlCalls(), [], "a `none` leg issued an engine verb against the box");
  assert.equal(served(emPort), EM, "the main leg moved on a leg that runs on another box");
  assert.equal(state.engine.ed.model, ED_REMOTE, "ED's id is not what ED's triple answered");
  assert.match(log, /ACCEPT  leg=EM .*untouched \(`none` leg/);
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});
