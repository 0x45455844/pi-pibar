/**
 * the request's deadline and the record it writes: launch line, pane log, the process's env.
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

test("the pane log lands at the path the record names, when that path has a space in it", async () => {
  // `pipe-pane` hands its command to `sh -c`, so the pane-log path is parsed TWICE: once by the
  // `eval` that runs the conductor's command string, once by tmux's own shell. On the box the
  // home is `~/Library/Application Support/pibar`, and the second parse cut it at the space — a
  // month of pane logs appended to `~/Library/Application` while `pibar status` printed the
  // real name, and `|| true` swallowed the only evidence.
  resetHome();
  const spaced = join(root, "home with space");
  for (const d of ["state", "log", "result"]) mkdirSync(join(spaced, d), { recursive: true });
  const id = requestId((await pibar(["ask"], { env: { PIBAR_HOME: spaced } })).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ PIBAR_HOME: spaced }) })).status, 0);

  const paneLog = join(spaced, "result", `${id}.sd.log`);
  assert.ok(existsSync(paneLog), `no pane log at ${paneLog}`);
  assert.match(readFileSync(paneLog, "utf8"), /pane output/);
  assert.equal(existsSync(join(root, "home")), false,
    "the piped command was re-parsed and the log landed at the truncated path");
});
test("the invocation's number rides the request and the launch line, and a bad one is refused", async () => {
  // Declared: recorded on the request, and the launch line carries the env slot the
  // child's reader — the profile's role-temperature shim, already loaded into the leg —
  // takes over the map and the card, dying with the pane.
  resetHome();
  serve(EM);
  const id = requestId((await pibar(["ask", "--temp", "0.7"])).stdout);
  assert.ok(["0.7", 0.7].includes(readState(id).request.temp),
    `the record carries the invocation's number: ${JSON.stringify(readState(id).request.temp)}`);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const launch = readState(id).sd.launch;
  assert.ok(launch.includes("DELEGATE_TEMPERATURE=0.7"), `the line carries the number: ${launch}`);
  assert.ok(launch.indexOf("DELEGATE_TEMPERATURE=0.7") < launch.indexOf("--provider"),
    "the number rides the env prefix, ahead of the command it env's");

  // Undeclared: no slot — the line is the one it always was.
  resetHome();
  serve(EM);
  const plain = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", plain], { env: sdEnv() })).status, 0);
  assert.doesNotMatch(readState(plain).sd.launch, /DELEGATE_TEMPERATURE/,
    "an undeclared --temp adds no slot to the launch line");

  // A bad number is a bad call: refused at the declaration, nothing written, no engine verb.
  for (const bad of ["2.5", "hot", "-0.5", "1.2.3"]) {
    resetHome();
    serve(EM);
    const r = await pibar(["ask", "--temp", bad]);
    assert.equal(r.status, 2, `${bad}: expected a bad call, got ${r.status}`);
    assert.match(r.stderr, /--temp wants a number in \[0, 2\]/, `${bad}: the refusal did not name the bound`);
    const stateFiles = existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : [];
    assert.deepEqual(stateFiles, [], `${bad}: left a state file behind`);
    assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
      `${bad}: asked the box for an engine verb`);
  }
});
