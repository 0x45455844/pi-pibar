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

test("a dry run prints the acceptance line and touches no engine", async () => {
  const r = await pibar(["ask", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const log = readLog(requestId(r.stdout), true);

  assert.match(log, new RegExp(`ACCEPT  leg=EM provider=Splash model=${EM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} port=${port}`));
  assert.match(log, new RegExp(`ACCEPT  leg=ED provider=Splash model=${ED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} port=${port}.*planned`));
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.match(log, /DRY RUN/);

  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "a dry run must not ask an engine to change state");
  assert.deepEqual(readdirSync(join(home, "state")), [], "a dry run leaves nothing to reconcile");
  // With NO brief there is nothing to compose, so this call writes no handoff either. The file
  // a dry run DOES write — `handoff/dry-<id>.md` and its receipt, once a body gives it
  // something to compose — is pinned in ask-handoff.test.mjs, where the bytes go to the linter.
  assert.equal(existsSync(join(home, "handoff")), false,
               "a body-less dry run wrote a handoff");
});
test("the resume line carries no loadout flag: the head is fixed in the payload, not the line", async () => {
  const file = join(root, "no-pin-preview.jsonl");
  writeFileSync(file, `${JSON.stringify({
    type: "message",
    message: {
      role: "system", content: "",
      sections: { tools: "<tools>\n- read: does things\n- bash: does things\n</tools>" },
    },
  })}\n`);
  const r = await pibar(["ask", "--dry-run"], { env: { PI_SESSION_FILE: file } });
  assert.equal(r.status, 0, r.stderr);
  const log = readLog(requestId(r.stdout), true);
  // The preview shows the BARE resume — the message rides state/return/msg.<sid>
  // (pibar-return.js injects it ~3s after the resumed session starts), not the line.
  assert.match(log, /RESUME  pi --session sess-parent-1   # the parent resumed on the main leg — the message rides state\/return\/msg\.sess-parent-1/);
  assert.doesNotMatch(log, /RESUME  pi --session sess-parent-1 --tools/);
});
