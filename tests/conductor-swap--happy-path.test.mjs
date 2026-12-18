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

test("the swap walks every phase, prints both acceptance lines, and hands EM back", async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).phase, "requested");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)),
    ["stop", "up", "stop", "up"], "EM down, ED up, ED down, EM up — one engine, swapped");
  assert.equal(served(), EM, "the box ends on the main leg");
  assert.equal(state.phase, "done");
  assert.equal(state.engine.ed.model, ED, "ED's id is what the engine reported, not what was asked");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.match(log, /ACCEPT  leg=ED .*pid=777/);
  assert.match(log, /ACCEPT  leg=EM .*restored/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  // The leg, not a synthetic turn: SM is closed first, the launch line is typed into
  // the SAME window (single window — SM → SD → SM in one pane), and the pane is watched.
  // Nothing launched in this case (no FAKE_TMUX_EXEC), so the honest answer is a leg that
  // never started — and the swap still ends with EM on the main leg and the parent resumed.
  assert.match(callsText(), new RegExp(`tmux send-keys -t pi:@1 -l sh .*launch/${id}\\.sh`));
  assert.match(log, /RESULT  state=none mode=return findings=0 end=never_started/);
  for (const key of ["em_stop_s", "ram_settle_s", "ed_ready_s", "delegate_wall_s", "em_ready_s"]) {
    assert.notEqual(state.timing[key], undefined, `timing.${key} was never recorded`);
  }
  assert.equal(state.lease.holder, "", "the lease is released on the way out");
  assert.match(readFileSync(join(home, "timings.tsv"), "utf8"), new RegExp(id));
});
test("SM is closed before the leg, reopened after EM is restored — typed, Enter'd, at most once", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  paneSeq("node", "zsh");
  assert.equal((await pibar(["run", id])).status, 0);
  const log1 = readLog(id);
  // SM closed before anything swung (the walk's first two lines are the close), then
  // reopened after EM stood back up.
  assert.match(log1, /SM closed in pi:@1/);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --session sess-parent-1/);
  assert.match(log1, /typed into pi:@1 — Enter sent; SM is coming back from the RESULT/);

  // A second request needs a clean home: one swap in flight, enforced. The leftover
  // pane walk from the first leg is dropped — this leg is SM-live, which is a constant
  // answer, not a walk.
  resetHome();
  rmSync(join(stateDir, "pane-seq"), { force: true });
  serve(EM);
  const id2 = requestId((await pibar(["ask"])).stdout);
  // SM refuses to close: no engine verb may run.
  const ran = await pibar(["run", id2], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_CLOSE_S: "2", PIBAR_SM_REOPEN_S: "1" } });
  assert.equal(ran.status, 1);
  const log2 = readLog(id2);
  assert.match(log2, /SM would not close/);
  assert.match(log2, /EM is still standing/);
  assert.match(log2, /shown in pi:@1/);
  assert.match(log2, /windows at the close timeout/);
  assert.match(log2, /@1 \| 1 \| node/);
  assert.doesNotMatch(log2, /typed into/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb ran for a refused close");

  // A refused leg's shown line is not a delivered keystroke, but the latch is not set —
  // a later exit rule on a shell pane must still type the line once.
  assert.equal(readState(id2).phase, "failed");
  const again = await pibar(["restore"], { env: { FAKE_PANE_CMD: "zsh" } });
  assert.equal(again.status, 0);
  // The message on a leg that never ran names NO RESULT — there is no file to read, and
  // a pointer at a missing artifact sends the returning session hunting for one. The
  // typed line is BARE, so the message rides the file the agent is keyed on.
  const msgFile = join(home, "state", "return", "msg.sess-parent-1");
  assert.ok(existsSync(msgFile), "the bare comeback's message rides the file, not the line");
  const msg = readFileSync(msgFile, "utf8");
  assert.match(msg, /left no RESULT/);
  assert.doesNotMatch(msg, /Read the delegate RESULT/);
});
test("a pane parked in a tmux mode is cancelled out of it BEFORE the gesture, and the close lands", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const mode = join(root, "mode");
  writeFileSync(mode, "1\n");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { FAKE_MODE_FILE: mode, PIBAR_SM_CLOSE_S: "5" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const at = callsText();
  assert.match(log, /the SM pane is in a tmux mode/);
  assert.match(at, /tmux send-keys -t pi:@1 -X cancel/);
  assert.match(log, /SM closed in pi:@1/);
  // ORDER is the whole fix: a cancel after the failed gesture would only explain the
  // refusal, and the leg would still be dead.
  assert.ok(at.indexOf("-X cancel") < at.indexOf("send-keys -t pi:@1 C-d"),
    "the mode is cleared before the keystroke, not after it fails");
  assert.equal((at.match(/send-keys -t pi:@1 C-d/g) || []).length, 1,
    "still exactly one ctrl+D — a second deletes a person's draft one character at a time");
});
test("a pane that will not leave the mode is refused with the mode NAMED, before any engine verb", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // No FAKE_MODE_FILE: the mode is a constant, so no cancel can clear it — a pane that
  // is simply not listening. Typing at it would feed the mode, and dropping the weights
  // under a session that cannot be closed is the state the close exists to refuse.
  const ran = await pibar(["run", id], {
    env: { FAKE_PANE_CMD: "node", FAKE_PANE_IN_MODE: "1", PIBAR_SM_CLOSE_S: "2", PIBAR_SM_REOPEN_S: "1" },
  });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /the pane will not leave its mode/);
  assert.match(log, /SM would not close/);
  assert.doesNotMatch(callsText(), /send-keys -t pi:@1 C-d/,
    "a keystroke that cannot arrive is not sent — the refusal is the answer");
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb runs for a pane that is not listening");
  assert.equal(readState(id).phase, "failed");
});
test("a pi that saw ctrl+D and stayed is refused with the OTHER owner named — the editor, not the mode", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_CLOSE_S: "2", PIBAR_SM_REOPEN_S: "1" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  // The two states have different owners, so the line names which one: a mode is a
  // scroll this side can clear; text in pi's editor is only the typist's to give up.
  assert.match(log, /pi stayed: its editor holds text/);
  assert.doesNotMatch(log, /in a mode NOW/);
  assert.doesNotMatch(log, /SM closed/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});
test("a mode that arrives AFTER the gesture is named as after it — the log never claims pi missed the keystroke", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const seq = join(root, "mode-seq");
  writeFileSync(seq, "0\n1\n"); // listening at the gesture, scrolled into a mode after it
  paneSeq("node");               // a shell never arrives: the leg is refused
  const ran = await pibar(["run", id], {
    env: { FAKE_MODE_SEQ: seq, FAKE_PANE_CMD: "node", PIBAR_SM_CLOSE_S: "2", PIBAR_SM_REOPEN_S: "1" },
  });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  const at = callsText();
  assert.equal((at.match(/send-keys -t pi:@1 C-d/g) || []).length, 1,
    "one ctrl+D, and a mode appearing mid-window does not earn a second");
  assert.ok(at.indexOf("send-keys -t pi:@1 C-d") < at.indexOf("-X cancel"),
    "the cancel here follows the gesture — the pane was listening when the keystroke went out");
  assert.match(log, /pi stayed: its editor holds text/);
  assert.doesNotMatch(log, /eaten|never saw|never received/,
    "the refusal may not tell the operator the keystroke was lost: it was not");
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});
test("a mode that comes back and will not clear stops the wait, and the line names the mode instead of the bound", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const seq = join(root, "mode-reenter");
  writeFileSync(seq, "0\n1\n"); // listening when the gesture goes out, scrolled after it
  paneSeq("node");
  const ran = await pibar(["run", id], {
    env: { FAKE_MODE_SEQ: seq, FAKE_MODE_REENTER: "1", FAKE_PANE_CMD: "node",
           PIBAR_SM_CLOSE_S: "3", PIBAR_SM_REOPEN_S: "1" },
  });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  const at = callsText();
  assert.match(log, /the wait stopped on the mode \(/);
  assert.match(log, /pi was still running there when last checked/);
  // The bound was never watched out, and the last pane check is stale at the break — so
  // neither may be claimed. Nor may the line call itself EARLY: that is a time
  // comparison, and a mode arriving in the window's last POLL_S breaks the loop AFTER
  // the bound has passed (the bound check runs before the mode check, and the cancel
  // sleeps a POLL_S before its recheck), which would print "early" over a number past
  // the bound the operator can see for themselves.
  assert.doesNotMatch(log, /SM did not exit within/);
  assert.doesNotMatch(log, /ended early|too early|within \d/);
  // and no present tense about pi: the last pane check is stale at the break
  assert.doesNotMatch(log, /pi stayed: its editor holds text/);
  // THE BREAK IS THE THING THIS CASE IS ABOUT. Without it the loop re-logs the same
  // sentence every ~2*POLL_S for the rest of the window — the repetition, back.
  assert.equal((log.match(/went back into a mode mid-window/g) || []).length, 1,
    "the mid-window line is said once, because the wait ends there");
  assert.equal((at.match(/-X cancel/g) || []).length, 1,
    "one cancel: the loop does not keep asking a pane that answered");
  assert.equal((at.match(/send-keys -t pi:@1 C-d/g) || []).length, 1,
    "the early end sends no extra gesture");
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});
test("a mode found at the timeout, after the bound ran out, is named as a scroll after the gesture", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const seq = join(root, "mode-at-timeout");
  writeFileSync(seq, "0\n1\n"); // listening at the gesture; in a mode at the final read
  paneSeq("node");
  const ran = await pibar(["run", id], {
    env: { FAKE_MODE_SEQ: seq, FAKE_PANE_CMD: "node", PIBAR_SM_CLOSE_S: "0", PIBAR_SM_REOPEN_S: "1" },
  });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /SM did not exit within 0s/);
  assert.match(log, /in a mode NOW, which is a scroll AFTER the gesture/);
  assert.match(log, /pi stayed: its editor holds text/);
  assert.doesNotMatch(log, /the wait stopped on the mode/);
  assert.doesNotMatch(log, /eaten|never saw|never received/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});
