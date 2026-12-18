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

test("a RESULT that lands while the delegate is still in the window waits for the pane to walk back to a shell", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // One cursor for the whole window: the close eats lines 1-2 (SM, then the shell it
  // drops to); the RESULT lands while the launch runs, so the watch never reads the pane;
  // the reopen then finds the window STILL running the delegate (lines 3-4) and only gets
  // its shell on line 5. Without the wait, the reopen reads line 3 and refuses: the exact
  // fact r-2026-12-04-102149 logged.
  paneSeq("node", "zsh", "node", "node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_POLL_S: "1", PIBAR_SM_REOPEN_S: "15" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.equal(readState(id).result.state, "valid", "the leg finished — the RESULT is what opened the race");
  assert.doesNotMatch(log, /shown in pi:@1/, "the delegate still being there is not a refusal");
  assert.match(log, /typed into pi:@1 — Enter sent; SM is coming back from the RESULT/);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --session sess-parent-1/);
  assert.ok(readState(id).parent.resume_typed,
    "the wait ends in the typed stamp — the comeback is latched as delivered");
});
test("a window that never walks back to a shell gets the line shown, not typed, and the latch stays down", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // Close eats 1-2; the reopen then reads a delegate that never leaves (line 3 sticks).
  // The exit wait is not this case's subject — with the pane never a shell it would pay
  // the SD_EXIT_S default (120 s) before the reopen even starts — so it is tuned down
  // like the other clocks; the case is about the REOPEN bound and its 2 s stands.
  paneSeq("node", "zsh", "node");
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_POLL_S: "1", PIBAR_SM_REOPEN_S: "2", PIBAR_SD_EXIT_S: "1" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /shown in pi:@1 \(pane still 'node' after 2s — not a shell, nothing typed\)/);
  assert.doesNotMatch(log, /typed into/);
  assert.ok(!callsText().includes("send-keys -t pi:@1 -l pi --session"), "nothing was typed at a live session");
  assert.equal(readState(id).parent.resume_typed, undefined, "not typed means not latched");
});
