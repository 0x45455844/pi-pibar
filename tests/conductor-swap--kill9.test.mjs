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

test("a window id that is gone, or whose session was recreated after the ask, is no window; a record with no id takes the name", async () => {
  // (a) the id is recorded and the window is not there.
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal(readState(id).parent.tmux_id, "pi:@1");
  paneSeq("gone"); // `list-panes` answers no for every target: the window is closed
  // Names are ANSWERED in this half (the fake refuses them only under FAKE_NAME_GONE), so
  // the refusal below is about the id not resolving, with the name left there to be taken.
  const ran = await pibar(["run", id], { env: { PIBAR_SM_CLOSE_S: "2", FAKE_NAME_GONE: "0" } });
  assert.equal(ran.status, 1, "a leg whose window is gone is a refused leg");
  const log = readLog(id);
  assert.match(log, /the window this request owns .* is gone/);
  assert.doesNotMatch(log, /SM window handle/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb ran for a window that is not there");
  // The name was never typed at, and never even selected: the refusal comes first.
  assert.doesNotMatch(callsText(), /-t pi:1/);

  // (b) the legacy shape: a name and no id — the old handle, unchanged.
  resetHome();
  rmSync(join(stateDir, "pane-seq"), { force: true });
  serve(EM);
  const old = requestId((await pibar(["ask"])).stdout);
  const base = join(home, "state", `${old}.json`);
  const rec = JSON.parse(readFileSync(base, "utf8"));
  delete rec.parent.tmux_id;
  writeFileSync(base, JSON.stringify(rec));
  paneSeq("node", "zsh");
  // The legacy handle IS the name, so this half runs where names are answered — typed here
  // rather than left ambient, because under FAKE_NAME_GONE the same record fails by design
  // and that failure would say nothing about the handle this half is about.
  assert.equal((await pibar(["run", old], { env: sdEnv({ FAKE_NAME_GONE: "0" }) })).status, 0);
  assert.match(readLog(old), /SM window handle pi:1 /);
  assert.match(callsText(), /select-window -t pi:1/);
  assert.equal(readState(old).sd.end, "finished", "an id-less record still runs its leg, by name");

  // (c) the id still resolves and its session name still matches, but the session was
  // CREATED AFTER THE ASK — the measured shape of a tmux server that restarted: it hands
  // `@N` out again, so the recorded `pi:@N` resolves cleanly at a different window, and no
  // name check can see it. `session_created` is the fact that moves, and it refuses.
  resetHome();
  rmSync(join(stateDir, "pane-seq"), { force: true });
  serve(EM);
  const moved = requestId((await pibar(["ask"])).stdout);
  assert.equal(String(readState(moved).parent.tmux_boot), "1700000000", "the ask records the epoch");
  const movedRan = await pibar(["run", moved],
    { env: { PIBAR_SM_CLOSE_S: "2", FAKE_NAME_GONE: "0", FAKE_TMUX_BOOT: "2" } });
  assert.equal(movedRan.status, 1, "an id whose session was recreated after the ask is no window");
  assert.match(readLog(moved), /the tmux server restarted/);
  assert.match(readLog(moved), /the window this request owns .* is gone or is not this request's/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb ran for a window a restarted server re-handed");
  assert.doesNotMatch(callsText(), /-t pi:1/);
});
test("kill -9 mid-swap: the guard notices, EM comes back, the resume line prints", async () => {
  const gate = join(root, `gate-${tick}`);
  rmSync(gate, { force: true });

  const id = requestId((await pibar(["ask"])).stdout);
  // The run is frozen inside `splash-ctl up` — the exact moment the box has no
  // engine and the delegate leg has not started. The guard is submitted WITHOUT
  // the gate, so its own restore can proceed once it takes over.
  // A long lease on purpose: the takeover this case asserts is the DEAD PID,
  // not an expired lease, and the log line says which.
  const guard = spawnPibar(["guard", id], { env: { PIBAR_LEASE_S: "60", PIBAR_STARTUP_S: "30", PIBAR_GRACE_S: "120" } });
  const run = spawnPibar(["run", id], { env: { FAKE_UP_GATE: gate, PIBAR_LEASE_S: "60" } });

  await waitFor("the run to be blocked in `up` with EM already stopped",
    () => served() === "" && verbs().includes("up"));

  run.kill("SIGKILL");
  // The gate is never opened: the splash-ctl the killed conductor left behind
  // gives up on its own, so it cannot race the guard's own restore.
  await waitFor("the guard to take over",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("guard: takeover"), 30000);
  await waitFor("the guard to finish the exit rule", () => phaseIs(id, "failed"), 30000);

  const log = readLog(id);
  assert.equal(served(), EM, "the box ends with EM serving the main leg");
  assert.match(log, /guard: takeover — conductor pid \d+ is gone/);
  assert.match(log, /ACCEPT  leg=EM .*restored/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.equal(readState(id).phase, "failed");
  assert.match(readState(id).result.exit, /conductor pid \d+ is gone/);

  await waitFor("the guard to exit", () => guard.exitCode !== null, 15000);
  rmSync(gate, { force: true });
});
