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

test("a reopen already claimed by another exit rule is shown, never typed a second time", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // Another conductor is inside its own wait on this request: the mutex exists before
  // this one arrives at the shell. The claim names that taker — a live pid (this test
  // process, alive for the whole run) — so it is a round in flight, not a corpse.
  writeFileSync(join(home, "state", `${id}.resume-claim`), `${process.pid}\n`);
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
test("a claim whose taker died mid-window is reaped, and the later exit rule types", async () => {
  // The disk state a SIGKILL between claim and keystroke leaves behind — the exact
  // window the two-process design exists for, and the one no EXIT trap can release.
  const id = requestId((await pibar(["ask"])).stdout);
  const dead = await deadPid();
  writeFileSync(join(home, "state", `${id}.resume-claim`), `${dead}\n`);
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.doesNotMatch(log, /claimed by another exit rule/,
    "a dead taker's claim must not refuse a live comeback");
  assert.match(log, /typed into pi:@1 — Enter sent/);
  assert.match(callsText(), /send-keys -t pi:@1 -l pi --session/);
  assert.ok(readState(id).parent.resume_typed, "the line was typed and Entered, not shown");
});
test("an aged claim is abandoned even while its pid lives — the bound that outlives pid recycling", async () => {
  // A recycled pid makes a corpse look like a live round forever; the age bound is
  // what still reaps it, so a wedged comeback ages itself (the slot's own rule).
  const id = requestId((await pibar(["ask"])).stdout);
  const f = join(home, "state", `${id}.resume-claim`);
  writeFileSync(f, `${process.pid}\n`); // this pid is alive — only the age says corpse
  const old = new Date(Date.now() - 120000);
  utimesSync(f, old, old);
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(readLog(id), /typed into pi:@1 — Enter sent/);
  assert.ok(readState(id).parent.resume_typed);
});
test("a claim naming no process is abandoned — an unattributable claim must not strand the comeback", async () => {
  // The slot rule's choice: a claim that names no taker waits for nobody. This is also
  // the upgrade path — a claim written before the pid stamp existed names nothing.
  const id = requestId((await pibar(["ask"])).stdout);
  writeFileSync(join(home, "state", `${id}.resume-claim`), "");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(readLog(id), /typed into pi:@1 — Enter sent/);
  assert.ok(readState(id).parent.resume_typed);
});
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
