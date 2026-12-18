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


// ---------------------------------------------------------------- the dry run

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

// ---------------------------------------------------------------- the resume line
//
// A resumed pi renders its tool declarations in an order that is a race across launches, and
// the <tools>/<rules> head sections follow it — that moved head is what made the first return
// cold (measured on the box: 4,160 of 63,706 reused, TTFT 35.5 s). A `--tools` list is a SET to
// pi: it never orders, and a resume inherits the order its transcript recorded whether the
// flag is present or not, so pinning the parent's loadout on the resume line changed nothing
// (probe in $TMPDIR/probe-lm1b2: `-p` resumes wrote no tools/rules patch with or without the
// pin, and the pin could not move the wire bytes). The fix is a payload-level canonicalizer
// (~/.pi/agent/extensions/stable-prompt-head.ts); the launcher owes no flag. This case pins
// that the resume line carries none — a re-introduced pin would be a dead mechanism back in a
// typed keystroke.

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

// ---------------------------------------------------------------- happy path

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

// THE GESTURE ONLY LANDS ON A PANE THAT IS LISTENING. Two states stop a
// `send-keys` from reaching pi, and `pane_current_command` — the only thing the close
// watched — answers `node` in both (measured: a copy-mode pane reports the command of
// the program under it, unchanged). The one that bit the box is tmux copy-mode: with
// `mouse on`, one wheel or touchpad scroll puts the pane in a mode, and the mode eats
// the keystroke — vi copy-mode binds `C-d` to `halfpage-down`, so the pane scrolls and
// pi receives nothing. tmux says the state out loud twice over (`#{pane_in_mode}`, and
// the window name, which it renames `[tmux]` for the duration) and the refused legs
// recorded `parent.tmux = pi:[tmux]`, which was read as noise. The name is tmux's own
// `automatic-rename-format` rendering a mode pane (`tmux -f /dev/null -L <fresh-socket>
// start-server ; show-options -g automatic-rename-format` prints
// `#{?pane_in_mode,[tmux],…}` with no config file anywhere), but the code reads only
// `pane_in_mode` and so never depends on how a box renders a name.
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

// A mode seen at the TIMEOUT is not a mode that ATE the gesture: the ctrl+D goes out
// only after the mode is confirmed clear, so a mode present at the end arrived after
// the keystroke, and pi did receive it. The message used to blame the mode and say pi
// "never saw it" — which is not a wording slip: it tells the operator the draft is
// intact and the leg is safe to fire again, and firing again is the second ctrl+D that
// eats a draft one character at a time. This case walks the mode in AFTER the gesture.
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

// And the branch that fires when the mode is STILL held at the timeout — a person who
// scrolls again, so the cancel does not stick. Two things must be true of its line: it
// says the ctrl+D landed and pi stayed, and it says the wait ended early because the
// pane stopped listening. It must not say the keystroke was lost, because it was not:
// the gesture went out while the pane was confirmed clear, or the leg would have
// refused before it.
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

// The other end of the same line: the bound IS watched out, and the mode is there at
// the final read because it arrived in the gap after the last poll. `SM_CLOSE_S=0`
// makes that gap the whole window — the loop breaks on the bound at its first pass, so
// the timeout's mode read is the first one taken after the gesture. Deterministic, no
// timing race, and it pins the branch the early-break case can no longer reach.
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

// ------------------------------- the post-close keystrokes
//
// The close's mode discipline stopped the CLOSE from being eaten; the keystrokes
// AFTER it had the same blind spot: `sd_open` typed the launch line and `sm_reopen`
// typed the resume line deciding on `pane_current_command` alone — and a mode held
// AFTER the close answers the shell (or whatever) underneath while `send-keys` feeds
// the MODE's key table, so the launch line lands in copy-mode and the leg never
// starts. Both typers now cancel first, and a mode that will not clear refuses the
// typing with the state named: the line lands at a listening pane or not at all.
//
// The mode walks below ride FAKE_MODE_SEQ, one line consumed per `#{pane_in_mode}`
// query: query 1 is the close's own cancel check, query 2 the launch typer's, and a
// cancel collapses the walk (FAKE_MODE_REENTER keeps it held).

test("a mode held after the close is cancelled out before the SD launch line is typed", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const seq = join(root, "mode-after-close");
  writeFileSync(seq, "0\n1\n"); // listening at the close's check; in a mode before sd_open types
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { FAKE_MODE_SEQ: seq } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const at = callsText();
  assert.match(log, /the SM pane is in a tmux mode .* cancelling it/);
  const cancelAt = at.indexOf("-X cancel");
  assert.ok(cancelAt >= 0, "the mode was cancelled, not typed through");
  assert.ok(cancelAt < at.indexOf(`send-keys -t pi:@1 -l sh `),
    "the mode is cleared BEFORE the launch line goes out");
  assert.match(at, new RegExp(`send-keys -t pi:@1 -l sh .*launch/${id}\\.sh`));
  // The resume rides the same discipline and still lands — the cancel cleared the mode.
  assert.match(log, /typed into pi:@1 — Enter sent/);
});

test("a mode held at the launch that will not clear refuses the typing with the mode named", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const seq = join(root, "mode-held-at-launch");
  writeFileSync(seq, "0\n1\n");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], {
    env: { FAKE_MODE_SEQ: seq, FAKE_MODE_REENTER: "1" },
  });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /the pane will not leave its mode — refusing to type the launch/);
  assert.doesNotMatch(callsText(), /send-keys -t pi:@1 -l sh /, "the launch line was never typed");
  assert.match(log, /windows at the refused launch typing/);
  // The leg ends with no window and the box still comes back; the resume's typing meets
  // the same held mode and is refused too — the line is SHOWN, not typed.
  assert.match(log, /NO WINDOW — the SM window could not be used/);
  assert.match(log, /shown in pi:@1 \(the pane is a shell but held in a tmux mode that will not clear/);
  assert.doesNotMatch(log, /typed into/);
});

test("a mode held at the reopen is cancelled out before the resume line is typed", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const seq = join(root, "mode-at-reopen");
  // 0: the close's check; 0: the launch typer's; 1: the reopen's check at the shell.
  writeFileSync(seq, "0\n0\n1\n");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { FAKE_MODE_SEQ: seq } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const at = callsText();
  const cancelAt = at.lastIndexOf("-X cancel");
  assert.ok(cancelAt >= 0, "the mode was cancelled, not typed through");
  assert.ok(cancelAt < at.indexOf("send-keys -t pi:@1 -l pi --session"),
    "the mode is cleared BEFORE the resume line goes out");
  assert.match(at, /send-keys -t pi:@1 -l pi --session sess-parent-1/);
  assert.match(log, /typed into pi:@1 — Enter sent/);
});

// ---------------------------------------------------------------- the polite stop
//
// The stop is a request TO pi, not a keystroke AT pi: the session's stop agent
// (extensions/pibar-stop.js, pinned at the factory in pibar-stop-agent.test.mjs) saves
// any draft, waits for the turn, and calls pi's own exit. The conductor's half is the
// contract around it: the sentinel goes out for the RECORDED session id only, the
// agent's answer is read only when it names THIS leg, every terminal path cleans the
// stop directory — and the agent's absence is the fallback, which is what every case
// above rides (they register no agent, so they pin the keystroke path's regression).

const stopDirOf = () => join(home, "state", "stop");
const registerAgent = (sid = "sess-parent-1") => {
  mkdirSync(stopDirOf(), { recursive: true });
  writeFileSync(join(stopDirOf(), `agent.${sid}`), `${JSON.stringify({ pid: 4242 })}\n`);
};

test("a registered stop agent closes SM with no keystroke, and the stop files die with the leg", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // A stale sentinel from a refused leg: deleted before the fresh one goes out.
  writeFileSync(join(stopDirOf(), "request.sess-parent-1"), "stale\n");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /stop agent is registered \(sess-parent-1\)/);
  assert.match(log, /SM closed via its stop agent/);
  assert.doesNotMatch(callsText(), /C-d/, "the exit was pi's own — no keystroke at all");
  assert.equal(readState(id).phase, "done");
  for (const f of ["request.sess-parent-1", "request.sess-parent-1.consumed", "response.sess-parent-1"]) {
    assert.ok(!existsSync(join(stopDirOf(), f)), `${f} survived the leg`);
  }
});

test("the drain wait stands the engine idle between SM's close and the stop verb", async () => {
  // The knob the 144115 return asked for: SM dead, the engine standing idle while its
  // background writer flushes the last turns' restore points, and only then the SIGINT.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2", PIBAR_STOP_DRAIN_S: "1" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const smClosed = log.indexOf("SM closed via its stop agent");
  const drain = log.indexOf("drain wait 1s");
  assert.ok(smClosed >= 0, "SM closed");
  assert.ok(drain > smClosed, "the drain wait follows SM's close");
  const firstExec = log.indexOf("exec:", drain);
  assert.ok(firstExec > drain, "a verb follows the drain wait");
  assert.match(log.slice(firstExec, log.indexOf("\n", firstExec)), /exec:.*\bstop\b/,
    "the first verb after the drain wait is the EM stop");
  assert.equal(readState(id).phase, "done", "the wait did not break the leg");
});

test("a leading-zero wait is a plain integer and sleeps — only exactly 0 is off", async () => {
  // The pin: the off case is `0)`, not `0*`, so `00` — leading zero, not
  // exactly 0 — falls to the sleep. `00` exercises the same case edge as `07`
  // without paying a 7-second wait: sleep 00 is 0 seconds.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2", PIBAR_STOP_DRAIN_S: "00" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /drain wait 00s/, "a leading-zero integer waits and says so — it is not off");
  assert.equal(readState(id).phase, "done", "the wait did not break the leg");
});

test("the agent's busy refusal names the turn, sends no keystroke, and runs no engine verb", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // The agent's answer for THIS leg: it waited the bound and pi was still generating.
  writeFileSync(join(stopDirOf(), "response.sess-parent-1"),
    `${JSON.stringify({ state: "busy", request_id: id, waited_s: 2 })}\n`);
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_STOP_S: "2" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /still generating/);
  assert.match(log, /No keystroke is sent at a session mid-thought/);
  assert.doesNotMatch(callsText(), /C-d/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});

test("a stale refusal from another leg never refuses this one", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // A response left by a leg that died before its cleanup: it names another request,
  // and the id match is what keeps it from answering this one. The pane stays `node`
  // for one poll — the response is READ on that pass and must be ignored — before it
  // walks to the shell. Without the poll the pin would pass on any code at all.
  writeFileSync(join(stopDirOf(), "response.sess-parent-1"),
    `${JSON.stringify({ state: "busy", request_id: "r-some-other-leg", waited_s: 2 })}\n`);
  paneSeq("node", "node", "zsh");
  const ran = await pibar(["run", id], { env: { PIBAR_SM_STOP_S: "2" } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(readLog(id), /SM closed via its stop agent/);
});

test("the stop bound refuses naming the pane and the agent's last answer", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  // The agent never answers (it crashed, or the pane lied): the bound is what refuses,
  // and the refusal names what the code OBSERVED — the pane and the absent answer.
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_STOP_S: "0" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /did not reach a shell within the stop bound/);
  assert.match(log, /<none>/);
  assert.doesNotMatch(callsText(), /C-d/);
});

test("the polite stop wait renews the lease — a max-length wait never ages it out", async () => {
  // The polite-stop-wait mechanism: SM_STOP_S (120) > LEASE_S (90) by default, so a polite wait
  // that renews nothing ALWAYS expires the lease mid-wait, and a guard watching the
  // record reads expired lease + live pid + `ready` port as a false wedge. The fix is
  // the sd_exit_wait discipline: renew at the top of every poll. The test tunes the
  // seam the bug lives on — LEASE_S below SM_STOP_S — and samples the lease file
  // past the TTL while the wait is still running: a renewed lease reads alive.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  registerAgent();
  const leaseFile = join(home, "state", `${id}.lease`);
  const leaseExpires = () => JSON.parse(readFileSync(leaseFile, "utf8")).expires_at;
  const run = spawnPibar(["run", id], {
    env: { FAKE_PANE_CMD: "node", PIBAR_SM_STOP_S: "3", PIBAR_LEASE_S: "1" },
  });
  try {
    await waitFor("the polite wait to begin", () => readLog(id).includes("stop agent is registered"));
    // Past the TTL, still inside the wait: without the per-poll renew the lease file
    // would read expired here (it was taken before the wait began).
    await new Promise((done) => setTimeout(done, 1500));
    assert.ok(run.exitCode === null, "the leg is still inside the stop wait when the sample is taken");
    const first = leaseExpires();
    assert.ok(first > Date.now() / 1000, `the lease aged out mid-wait (expired at ${new Date(first * 1000).toISOString()})`);
    await new Promise((done) => setTimeout(done, 600));
    assert.ok(leaseExpires() >= first, "a lease that stops advancing is a wait that stopped renewing");
  } finally {
    if (run.exitCode === null) run.kill("SIGKILL");
  }
});

test("the fallback keystroke path names a ctrl+D send that failed", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  // No agent registered under the recorded session id: the keystroke path is the
  // fallback, and there the send's status is checked — a send that failed is named,
  // not burned as a bound at a session that never heard.
  const ran = await pibar(["run", id], { env: { FAKE_PANE_CMD: "node", FAKE_C_D_FAIL: "1", PIBAR_SM_CLOSE_S: "2" } });
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /ctrl\+D send itself failed/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});

// THE REOPEN WAITS FOR THE PANE. `finish` writes the RESULT and the delegate's process
// exits some seconds later, and the exit rule runs the moment the FILE lands — so at the
// reopen the window is routinely still running the delegate. Measured on
// r-2026-12-04-102149: the single check read `node`, took the refusal branch, logged
// `shown in pi:@0 (SM is still running there; nothing typed)`, wrote the terminal phase and
// released the lease — no second attempt ever, and the SM never came back while its RESULT
// sat valid on disk. The line is typed at a shell and never at a live session, so the fix
// is to wait for the walk, not to guess at one instant.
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

// The other half: a window that is STILL somebody's session when the bound runs out is not
// typed into. Typing the resume line at a live pi types INTO that session, so the bound
// ends in the shown line, the latch stays down, and a later exit rule on a shell pane can
// still deliver it.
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

// THE WAIT WIDENED AN OLD RACE, SO THE KEYSTROKE IS CLAIMED BEFORE IT IS PRESSED. The
// `parent.resume_typed` check sits at the top of the reopen and the stamp at the bottom, so
// the wait put the whole bound between reading the latch and writing it — and `pibar restore`
// force-takes the lease and runs the exit rule in its OWN process (`EXIT_DONE` is
// per-process), so two conductors can wait on the same shell and both type. A second copy of
// the line concatenates into one broken input line, which is the fact the latch exists for.
// The mutex is the filesystem: `set -C` makes `: > file` an O_CREAT|O_EXCL.
test("a reopen already claimed by another exit rule is shown, never typed a second time", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // Another conductor is inside its own wait on this request: the mutex exists before
  // this one arrives at the shell.
  writeFileSync(join(home, "state", `${id}.resume-claim`), "");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  // The box outranks the comeback: EM is restored and the run succeeds whatever the pane did.
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /the reopen is claimed by another exit rule — showing it, not typing it twice/);
  assert.doesNotMatch(log, /typed into/);
  assert.ok(!callsText().includes("send-keys -t pi:@1 -l pi --session"),
    `two conductors, one keystroke, typed line seen in:\n${callsText()}`);
  assert.equal(readState(id).parent.resume_typed, undefined,
    "the record stamps only a line that actually went out");
});

// The claim is a mutex, not a receipt. A keystroke that FAILED must hand it back, or one
// lost line would lock out every later attempt to bring SM back — including the manual
// `pibar restore` the operator reaches for when the pane did not take the line.
test("a reopen whose keystroke failed gives the claim back so a later exit rule can deliver it", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SEND_KEYS_FAIL: "pi --session" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /could not type into pi:@1/);
  assert.match(log, /the claim is given back — a later exit rule can still deliver the comeback/);
  assert.equal(readState(id).parent.resume_typed, undefined, "a failed keystroke stamps nothing");
  assert.ok(!existsSync(join(home, "state", `${id}.resume-claim`)),
    "the mutex goes back with the failed keystroke");
  // And the comeback is still live: the next exit rule, on a shell pane, types it once.
  assert.equal((await pibar(["restore"])).status, 0);
  assert.match(callsText(), /send-keys -t pi:@1 -l pi --session/);
  assert.ok(readState(id).parent.resume_typed, "the retry stamped the latch");
});

// THE WINDOW IS ADDRESSED BY ID, not by name. A window NAME is a label the window
// outgrows: automatic-rename names it after the command the pane runs, so the window is
// `node` while pi is up and the shell's name the moment SM exits — and the name recorded
// at ask time then names nothing. Measured on tmux 3.8: after the close, `select-window
// -t pi:node` answers `can't find window: node` and exits 1, so the leg dies `no_window`
// without ever launching (the leg r-2026-12-03-115501 died exactly that way). The id is
// stable and never reused, so it names the same window or names nothing — never another
// window. `FAKE_NAME_GONE` makes the fake answer every name-shaped target the way the
// real server does, which makes this case the falsifier: point the handle back at the
// name and the leg below never starts.
test("the window handle is the id; the name the close leaves behind is refused", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const asked = readState(id);
  // The record carries BOTH handles: the name for the human reading a plan or a log,
  // the id for the keystroke that has to survive the close.
  assert.equal(asked.parent.tmux, "pi:1");
  assert.equal(asked.parent.tmux_id, "pi:@1");
  assert.equal(String(asked.parent.tmux_boot), "1700000000", "the ask records the session's epoch");
  // The plan a person reads before submitting keeps the readable name.
  assert.match(readLog(id), /close SM in pi:1/);

  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_NAME_GONE: "1" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.match(log, /SM window handle pi:@1/);
  assert.doesNotMatch(log, /NO WINDOW/);
  assert.match(callsText(), /select-window -t pi:@1/);
  assert.match(callsText(), new RegExp(`send-keys -t pi:@1 -l sh .*launch/${id}\\.sh`));
  assert.equal(state.sd.end, "finished", "the leg ran in a window whose NAME was gone");
  assert.equal(state.result.state, "valid");
  // The reopen is the other keystroke that lands after the close, and it takes the
  // same handle — the comeback is the step a name can least afford to miss.
  assert.match(log, /typed into pi:@1 — Enter sent; SM is coming back from the RESULT/);
});

// A recorded id that does not resolve is NO WINDOW. It must not degrade into the name in
// the same record: the name is exactly the handle auto-rename can hand to a DIFFERENT
// window, so typing at it would C-d someone else's pi and run the leg in a window this
// request does not own — the failure the id was ruled to eliminate. Only a record that
// carries no id at all (one written before the id existed) is addressed by name. And an id
// that resolves into a session CREATED AFTER THE ASK is no window either: measured on tmux
// 3.8, a server that restarts re-hands `@N` out and the recorded `pi:@N` then resolves
// cleanly at a DIFFERENT window with the same session name, so the session's creation epoch
// is the witness — the one fact that moves when the number lies.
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

// ---------------------------------------------------------------- the kill -9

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

