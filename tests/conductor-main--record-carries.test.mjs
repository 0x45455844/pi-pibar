/**
 * the session start: `pibar main` builds its own line.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";
const piArgs = () => {
  const lines = callsText().split("\n").filter((l) => /^pi( arg=|$)/.test(l));
  assert.ok(lines.length, `pibar execs no pi client. calls:\n${callsText()}`);
  return lines[lines.length - 1].split(" arg=").slice(1);
};
const noLauncher = (text) =>
  assert.doesNotMatch(text, /splash-up|strata-up/,
    "the session start is pibar's own act — the launcher's resolution rules are not it");


test("the record carries the declaration: a retry from a bare env proceeds and names the recorded session", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  assert.equal(state.engine.em.provider, "Splash", "the ask records the declaration it was given");
  assert.equal(state.engine.em.model, EM);
  assert.equal(state.parent.session_id, "sess-parent-1");
  // The retry: a launcher with NO declaration in its env — launchd's shape — walks the
  // whole swap off the record, and the resume line it types names the record's session.
  const ran = await pibar(["run", id], { env: { PI_PROVIDER: "", PI_MODEL: "", PI_SESSION_ID: "" } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(callsText(), /send-keys -t pi:@1 -l pi --session sess-parent-1/,
    "the comeback is typed from the record, not from a caller env that no longer exists");
  assert.doesNotMatch(callsText(), /pi --continue/,
    "a record that names the session must not fall to --continue");
});
