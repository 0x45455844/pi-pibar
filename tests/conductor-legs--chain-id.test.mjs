/**
 * the leg's failure modes, first half: dead ED, wrong weights, forwards and returns — and the RAM floor, now an observation.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, mkdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, bumpTick, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";
function seedChain({ sid, role = "reviewer", edProvider = "Splash", edModel = ED, sessionFile }) {
  const rid = `r-seed-${String(bumpTick()).padStart(6, "0")}`;
  const dir = join(home, "state");
  mkdirSync(dir, { recursive: true });
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE_PY, "new", rec, `request.id=${rid}`, `request.role=${role}`,
    `engine.ed.provider=${edProvider}`, `engine.ed.model=${edModel}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  const facts = spawnSync(PY, [STATE_PY, "set", rec, "--as", "run",
    `sd.session_id=${sid}`, `sd.session_file=${sessionFile ?? "/nonexistent.jsonl"}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(facts.status, 0, facts.stderr);
  return { rid, rec };
}
function seedSessionFile(tools = "read,grep,find,ls,bash,finish", sid = "seed-session") {
  const dir = join(root, `agent-seed-${bumpTick()}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "2026-12-14T00-00-00Z_seed0001.jsonl");
  const section = "<tools>\n" + tools.split(",").map((t) => `- ${t}: ${t}`).join("\n") + "\n</tools>";
  writeFileSync(file, [
    JSON.stringify({ type: "session", version: 3, id: sid, timestamp: "2026-12-14T00-00-00.000Z", cwd: REPO }),
    JSON.stringify({ type: "session_info", id: "seedinfo", timestamp: "2026-12-14T00-00-00.000Z", name: "pibar-r-seed" }),
    JSON.stringify({ type: "message", id: "seedmsg", timestamp: "2026-12-14T00-00-00.000Z",
      message: { role: "system", sections: { tools: section } } }),
  ].join("\n") + "\n");
  return file;
}

test("the leg's session is named in the record — sd.session_id, the chain id", async () => {
  // A later round resumes THIS session (`pi --session <id>`) instead of launching a fresh
  // one, so the ED warm-prefills across the round boundary. The id is the session file's
  // own header id, found by the name the launch line gave — the fake pi writes that file
  // under a declared FAKE_SESSIONS_ROOT, and the conductor's find-session scans the same
  // tree through PI_CODING_AGENT_DIR (the agent-dir rule lib/leg.py carries).
  const agentDir = join(root, `agent-chain-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], {
    env: sdEnv({ PI_CODING_AGENT_DIR: agentDir, FAKE_SESSIONS_ROOT: join(agentDir, "sessions") }),
  });
  assert.equal(ran.status, 0, readLog(id));
  const state = readState(id);

  assert.match(state.sd?.session_id || "",
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    "the record carries the session's uuid");
  assert.ok(existsSync(state.sd?.session_file || "/nonexistent"), "and names the file it came off");
  // The file on disk is the one the record names, and its header carries that id — the
  // stamp is the session's own fact, not a copy the conductor invented.
  const head = JSON.parse(readFileSync(state.sd.session_file, "utf8").split("\n")[0]);
  assert.equal(head.id, state.sd.session_id);
  assert.match(readLog(id), /the chain id/);
});
test("a leg whose session cannot be named loses chaining, never the leg", async () => {
  // No FAKE_SESSIONS_ROOT: the fake pi writes no session file, and the agent dir holds
  // nothing — find-session answers the honest absence, and the record simply carries no
  // sd.session_id. The stamp is best effort: the leg finished, the parent returned, and
  // only the chain is off.
  const agentDir = join(root, `agent-none-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ PI_CODING_AGENT_DIR: agentDir }) });
  assert.equal(ran.status, 0, readLog(id));
  const state = readState(id);

  assert.equal(state.sd?.session_id, undefined);
  assert.equal(state.sd?.session_file, undefined);
  assert.match(readLog(id), /no session named/);
  assert.equal(state.phase, "done", "the leg still finished and returned the parent");
});
test("a hand-typed RESULT with no verdict returns the parent, even in forward mode", async () => {
  // The file a delegate wrote through `finish` was checked in turn, while ED was warm.
  // This is the other file: one a hand typed, or a run that wrote around the tool. The
  // conductor asks the SAME checker at the boundary, and a fresh SM is not opened on an
  // answer that has none — the parent wrote the task, and the parent triages.
  const id = requestId((await pibar(["ask", "--mode", "forward"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "verdictless" }) })).status, 0);
  const log = readLog(id);
  const state = readState(id);

  assert.match(log, /RESULT  state=invalid mode=return/);
  assert.match(log, /no verdict line/);
  assert.equal(state.result.mode, "return");
  assert.match(state.result.reason, /no verdict line/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.equal(served(), EM);
});
test("a pane that goes back to a shell with no RESULT returns the parent", async () => {
  // Closing the window IS a way to end the phase (watchable-sd, option A): the human
  // stays the one who ends GPU time, so this is not a failure — but nothing was handed
  // back, so the parent is the session that comes back.
  const id = requestId((await pibar(["ask", "--mode", "forward"])).stdout);
  paneSeq("pi", "zsh", "pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none" }) })).status, 0);
  const state = readState(id);

  assert.match(readLog(id), /RESULT  state=none mode=return findings=0 end=exited/);
  assert.equal(state.result.mode, "return");
  assert.equal(state.phase, "done");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});
test("a leg that never finishes: warn in-pane, the window STANDS, never the engine, then the exit rule", async () => {
  paneSeq("pi", "zsh", "pi"); // sticky after the close: the delegate keeps thinking
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_SD_WARN_S: "2" }) });
  assert.equal(ran.status, 1, "a leg that ate its budget is not a completed swap");
  const log = readLog(id);

  assert.match(log, /warned in-pane: \d+s left/);
  assert.match(callsText(), new RegExp(`display-message -t pi:@1 pibar: \\d+s left on this leg`));
  assert.ok(!callsText().includes("kill-pane"), "the deadline kills no pane — ruling 14");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);

  // stop EM, up ED, and then the exit rule's restart — nothing else touched the server.
  // The window stands for the operator; the engine is never in the pane.
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)),
    ["stop", "up", "restart"], "the deadline killed a pane, not the engine");
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "EM is back on the main leg");
  assert.match(log, /ACCEPT  leg=EM .*restored/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});
test("a leg with no tmux window still ends with EM up and the parent resumed", async () => {
  // No TMUX at `ask` means no parent window, so there is nowhere to open SD. That is a
  // refused LEG, not a lost box: Decided 9 outranks the delegate leg.
  const id = requestId((await pibar(["ask"], { env: { TMUX: "" } })).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const log = readLog(id);
  assert.match(log, /NO WINDOW/);
  assert.match(log, /RESULT  state=none mode=return findings=0 end=no_window/);
  assert.equal(readState(id).phase, "done");
  assert.equal(served(), EM);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});
test("a closed SD window ends the leg — it does not run the leg out to its deadline", async () => {
  // Measured on tmux 3.8: a pane query against a window that is GONE answers with
  // whatever the CURRENT pane runs — SM's own pane, `node` while pi is up there — and
  // exits 0. Only `list-panes` says no. A conductor that trusts the answer reads a
  // closed window as a delegate that never stops, and polls to the end of the leg's
  // budget (2.5 h on the reviewer profile) with ED resident and the lease renewed, for a
  // window the human already closed. The human closing it is the phase ending, so this
  // ends the way a leg ending by hand ends: EM back, parent resumed, nothing handed back.
  paneSeq("pi", "zsh", "pi", "gone");
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const started = Date.now();
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", FAKE_PANE_CMD: "node" }) });
  const elapsed = Date.now() - started;
  const log = readLog(id);

  assert.equal(ran.status, 0, "a window the human closed is the human ending the phase, not a failed swap");
  assert.ok(elapsed < 30_000, `the leg ran ${elapsed} ms instead of deciding — the budget was 300 s`);
  assert.match(log, /the SD window is GONE/);
  assert.match(log, /RESULT  state=none mode=return findings=0 end=no_window/);
  assert.equal(readState(id).sd.end, "no_window");
  assert.equal(readState(id).phase, "done");
  assert.equal(served(), EM, "EM is back on the main leg");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.ok(!callsText().includes("kill-pane"), "nothing to kill — the window is already gone");
});
