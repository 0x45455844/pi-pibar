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



test("the deadline leaves the window standing — the operator closes it", async () => {
  // Ruling 14: the window is named for the leg, nothing kills it — not the deadline
  // path — and the operator closes it. What the flip keeps is the record, not the
  // scene: SD's pi session writes its transcript to disk as it runs, named for the
  // leg, and it outlives the pane (measured on a CS1 review leg).
  paneSeq("pi", "zsh", "pi"); // sticky after the close: the delegate keeps thinking
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_SD_WARN_S: "2" }),
  });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg that ate its budget is still a failed leg");
  assert.ok(!callsText().includes("kill-pane"), "the deadline kills no pane — ruling 14");
  assert.match(log, /the window is left standing for the operator/);
  assert.ok(!/already gone/.test(log), "the window WAS there — the two facts are not interchangeable");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "the window survives; the engine does not stay on the delegate weights");
});

test("a deadline that lands on a window the human already closed says the window is gone", async () => {
  // The other half of the same branch: the deadline fires on the ONE poll where the
  // target has just been seen missing, and the line must not claim a window is left
  // standing when the human closed it. No kill is attempted either way now — the
  // two facts are told apart by the fresh `list-panes` at the fire instant, not by a
  // failed write.
  // Timing is the shape of the case: 2 s polls against a 2 s budget, so poll 1 sees
  // the delegate alive and poll 2 is the one that is both gone and out of time.
  paneSeq("pi", "zsh", "pi", "gone");
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "2" }) });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg that ate its whole budget is failed, whatever closed the window");
  assert.match(log, /the window is already gone — nothing left standing/);
  assert.ok(!/left standing for the operator/.test(log), "nothing was left standing");
  assert.ok(!callsText().includes("kill-pane"), "nothing to kill — and nothing killed either");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
});

test("the fire-instant read, not the poll's, decides gone vs standing", async () => {
  // R2-F1's pin (R2's major): the walk flips the head to `gone` BETWEEN the poll's
  // own list-panes and the deadline's fresh re-read — the poll saw the window, the
  // fire instant did not — so the stale `$gone` fact would log "left standing" and
  // the fresh read logs "already gone". The log must carry the fresh one: a
  // regression to the poll's read fails HERE, and the full suite alone did not.
  paneSeq("pi", "zsh", "pi", "pi", "gone");
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "2" }) });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg that ate its budget is failed, whatever the window did");
  assert.match(log, /the window is already gone — nothing left standing/);
  assert.ok(!/left standing for the operator/.test(log), "the fire instant is the fresher fact — it wins");
  assert.ok(!callsText().includes("kill-pane"), "nothing to kill — and nothing killed either");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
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
