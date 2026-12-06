/**
 * The evidence half of the label teardown: whose pane transcripts and resume
 * claims prune keeps, and the pane capture the finished leg turns off.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */
import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile, tick,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";
test("pibar prune takes a finished leg's transcript and claim and leaves a swap in flight alone", async () => {
  const done = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", done], { env: sdEnv() })).status, 0);
  const files = {
    log: join(home, "result", `${done}.sd.log`),
    claim: join(home, "state", `${done}.resume-claim`),
    result: join(home, "result", `${done}.md`),
  };
  writeFileSync(files.log, "the leg's whole pane\n");
  writeFileSync(files.claim, "");
  assert.ok(existsSync(files.result), "the leg wrote its RESULT — the thing a prune must survive");

  // A second request, asked and never run: not terminal, so not disk yet.
  const flight = requestId((await pibar(["ask"])).stdout);
  const held = {
    log: join(home, "result", `${flight}.sd.log`),
    claim: join(home, "state", `${flight}.resume-claim`),
  };
  writeFileSync(held.log, "still writing\n");
  writeFileSync(held.claim, "");

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`removed .*${done}\\.sd\\.log`));
  assert.match(r.stdout, new RegExp(`removed .*${done}\\.resume-claim`));
  assert.ok(!existsSync(files.log) && !existsSync(files.claim),
    "a finished leg's transcript and claim are disk no more");
  assert.ok(existsSync(files.result), "the RESULT survives its own prune");
  assert.match(r.stdout, new RegExp(`keeping ${flight}: not terminal`));
  assert.ok(existsSync(held.log) && existsSync(held.claim), "a swap in flight is never touched");
});

// The phase is not the whole truth: the lease is released BEFORE the process exits, and the
// `cat` behind pipe-pane can still be appending when the terminal phase lands.
test("pibar prune keeps the files of a finished request whose process is still alive", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  writeState(id, { ...readState(id), pids: [process.pid] }); // this process: alive by definition
  const log = join(home, "result", `${id}.sd.log`);
  const claim = join(home, "state", `${id}.resume-claim`);
  writeFileSync(log, "pane\n");
  writeFileSync(claim, "");
  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`keeping ${id}: pid ${process.pid} is alive`));
  assert.ok(existsSync(log) && existsSync(claim), "a live process still owns its files");
});

// The verb deletes data, so it has a look before the cut — and the look cuts nothing.
test("pibar prune --dry-run names the files and deletes nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const log = join(home, "result", `${id}.sd.log`);
  const claim = join(home, "state", `${id}.resume-claim`);
  writeFileSync(log, "pane\n");
  writeFileSync(claim, "");
  const r = await pibar(["prune", "--dry-run"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`would remove .*${id}\\.sd\\.log`));
  assert.match(r.stdout, /nothing was deleted/);
  assert.ok(existsSync(log) && existsSync(claim), "a dry run that deletes is not a dry run");
});

// Half of what PL1 closed is that no output ever POINTED at `result/`. `doctor` names the
// disk and hands over the verb; it does not delete, because `doctor` is what you read while
// something is wrong, and the transcript of the leg you just ran is what you read then.
test("pibar doctor names the pane transcripts and points at the prune", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  writeFileSync(join(home, "result", `${id}.sd.log`), "pane\n");
  const r = await pibar(["doctor"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /disk: \d+ pane transcript\(s\), \d+ KB under .*\/result/);
  assert.match(r.stdout, /pibar prune --dry-run/);
});

// Pruning the file does not stop the WRITER. `pipe-pane` hands its command to the tmux
// SERVER and nothing closed it, so the next leg replaced the writer and the LAST leg of the
// day left one running forever: measured on this box, a finished leg's `cat` still appending
// to a transcript `pibar prune` had already deleted — 20 MB held on an unlinked inode `du`
// cannot see, and the bytes were the parent session's own output. So the leg closes capture,
// and closes it BEFORE the comeback is typed, or SM's own session lands in the transcript.
test("a finished leg turns pane capture off, and turns it off before the comeback is typed", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("node", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const c = callsText();
  const attach = c.search(/tmux pipe-pane -t pi:@1 -O cat/);
  const detach = c.search(/^tmux pipe-pane -t pi:@1$/m);
  const reopen = c.search(/send-keys -t pi:@1 -l pi --session/);
  assert.ok(attach >= 0, "the leg attaches its transcript pipe");
  assert.ok(detach >= 0, `the leg has to CLOSE the capture; calls:\n${c}`);
  assert.ok(detach > attach, "capture is closed after it was opened, not instead of it");
  assert.ok(reopen >= 0 && detach < reopen,
    "capture goes off before the reopen is typed, or the returning session is captured too");
});

// THE TRAP PATH, not the normal end. A conductor interrupted mid-leg never reaches the tail
// of `sd_leg`, so a detach that lived there was skipped: the `signal` trap and the
// `conductor died` EXIT trap both land in the exit rule, which restores the box and reopens
// SM and was the one place that could close the capture for EVERY path. SIGKILL still leaks
// — no trap fires — and no in-process fix can cover that.
test("a leg interrupted mid-flight still closes its pane capture", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // `node zsh node`: SM closes, the delegate launches, and the LAST line sticks, so the
  // pane stays busy and the leg keeps watching; `none` means no RESULT ever lands, so the
  // only way the leg ends is the signal.
  paneSeq("node", "zsh", "node");
  const run = spawnPibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "1", PIBAR_SM_REOPEN_S: "1" }),
  });
  try {
    await waitFor("the leg attaches its transcript pipe",
      () => /tmux pipe-pane -t pi:@1 -O cat/.test(callsText()), 30000);
  } finally {
    run.kill("SIGTERM");
  }
  await new Promise((resolve) => run.on("close", resolve));
  const c = callsText();
  assert.match(c, /tmux pipe-pane -t pi:@1 -O cat/, "the leg attached its pipe before the signal");
  assert.match(c, /^tmux pipe-pane -t pi:@1$/m,
    "an interrupted leg closes the capture, or the server's cat outlives the leg");
});

// A FAILED leg's transcript is the account of the failure, and terminality does not say
// otherwise: a leg whose RESULT never parsed reads terminal with no live pid, so the two
// gates above would let it go. The transcript goes only when `result.state=valid` — the same
// verdict `sd_fork` reaches with `result.py check`, which is also what decides whether a
// `forward` may ride it. `invalid` is a RESULT that did not parse; `none` is nothing landing
// at all. The claim mutex is 0 bytes and a name, not evidence, so it still goes.
test("pibar prune keeps the transcript of a leg whose RESULT is not sound, and says why", async () => {
  for (const [mode, state] of [["verdictless", "invalid"], ["none", "none"]]) {
    const id = requestId((await pibar(["ask"])).stdout);
    const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: mode }) });
    assert.ok([0, 1].includes(ran.status), ran.stdout + ran.stderr);
    assert.equal(readState(id).result.state, state, `the leg did not record state=${state}`);
    const log = join(home, "result", `${id}.sd.log`);
    const claim = join(home, "state", `${id}.resume-claim`);
    writeFileSync(log, "the pane's account of the failure\n");
    writeFileSync(claim, "");
    const p = await pibar(["prune"]);
    assert.equal(p.status, 0, p.stdout + p.stderr);
    assert.match(p.stdout, new RegExp(`keeping .*${id}\\.sd\\.log: result\\.state=${state}`));
    assert.ok(existsSync(log), `a ${state} leg's transcript is evidence, not disk`);
    assert.ok(!existsSync(claim), "the claim mutex is not evidence and goes with the record");
    assert.match(p.stdout, /transcript\(s\) kept as evidence/);
  }
});

