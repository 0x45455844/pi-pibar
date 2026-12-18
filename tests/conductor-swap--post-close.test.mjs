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
