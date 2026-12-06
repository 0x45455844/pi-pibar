/**
 * the deadline's pane outcomes: what the window says when the leg has eaten its budget.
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



test("a pane that will not die at the deadline is reported as LEFT RUNNING, not as gone", async () => {
  // The two facts the deadline branch can be reporting are opposite, and for most of this
  // branch's life one of them had no test at all: `FAKE_KILL_PANE_FAIL` existed in the fake
  // and no case set it (R3-F1). A pane that refuses to die is left running, with a delegate
  // in it, on an engine the operator has to come and stop.
  paneSeq("pi", "zsh", "pi"); // sticky after the close: alive and it will not be killed
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", FAKE_KILL_PANE_FAIL: "1", PIBAR_SD_WARN_S: "2" }),
  });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg whose pane would not die is still a leg that ate its budget");
  assert.match(callsText(), new RegExp(`kill-pane -t pi:@1`));
  assert.match(log, /the pane would not die — it is left running, and the engine is still untouched/);
  assert.ok(!/the pane is already gone/.test(log), "the window WAS there — the two facts are not interchangeable");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "the pane survives; the engine does not stay on the delegate weights");
});

test("a deadline that lands on a window the human already closed says the window is gone", async () => {
  // The other half of the same branch: the deadline fires on the ONE poll where the target
  // has just been seen missing, so `kill-pane` fails because there is nothing to kill — and
  // the line must not claim a pane is left running when the human closed it. Measured on
  // tmux 3.8 that failure is real (`can't find window`, exit 1) and kills nobody else's
  // pane, which is why the fake now fails a gone target on its own merits.
  // Timing is the shape of the case: 2 s polls against a 2 s budget, so poll 1 sees the
  // delegate alive and poll 2 is the one that is both gone and out of time.
  paneSeq("pi", "zsh", "pi", "gone");
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "2" }) });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg that ate its whole budget is failed, whatever closed the window");
  assert.match(log, /the pane is already gone — nothing to kill, and the engine is untouched/);
  assert.ok(!/the pane would not die/.test(log), "nothing was left running");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
});

test("a leg that never starts says so and quotes what the pane printed", async () => {
  // The failure this file could not see for a month: the line was typed, the shell never ran
  // it, and the log said only `never_started` — the reason was a half-line sitting at a prompt
  // in a window nobody was watching.
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("zsh", "zsh", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_SD_START_S: "2" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /end=never_started/);
  assert.match(log, /the leg never started: the pane is a shell/);
  // The pane log exists (pipe-pane ran) and its content is quoted into the run log, so the
  // operator reads the reason without opening a window that may already be closed.
  assert.match(log, /last the pane printed \([^)]*\.sd\.log\): pane output/);
});
