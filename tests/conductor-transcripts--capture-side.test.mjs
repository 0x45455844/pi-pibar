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
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";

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
