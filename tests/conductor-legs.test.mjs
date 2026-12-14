/**
 * the leg's failure modes, first half: dead ED, wrong weights, forwards and returns — and the RAM floor, now an observation.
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
  waitFor, phaseIs, resetHome, bumpTick, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";


// ---------------------------------------------------------------- the bad legs

test("ED never starts: EM IS DOWN is said out loud and the resume line still prints", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], { env: { FAKE_UP_FAILS: "1" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);

  assert.match(log, /ED start failed/);
  assert.match(log, /EM IS DOWN on/);
  assert.match(log, /start it by hand/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.equal(readState(id).phase, "failed");
});

test("ED comes up on the main leg weights: the swap aborts instead of reviewing on EM", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], { env: { FAKE_UP_IGNORES_MODEL: "1" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);

  assert.match(log, /ED came up on the MAIN leg weights/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM);
});

test("a settle below the RAM floor warns and proceeds — the leg runs, EM ends standing", async () => {
  // The settle answers a value, not a verdict (RG1): whatever stops climbing is taken. The
  // floor is an OBSERVATION, not a gate (ruling 20): a floor above any box is how a case
  // plants a low settle without a second fake `vm_stat` — the same comparison, the same code
  // path, the honest direction. Below it the swap warns and PROCEEDS: ruling 9's exit rule
  // already restores EM on every exit path, so the engine's own error — if it cannot fit — is
  // the verdict, and the floor never preempts it. A leg that would run, runs.
  paneSeq("pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_RAM_FLOOR_GB: "4096" }) });
  assert.equal(ran.status, 0, "a low floor warns; it does not refuse a leg that would run");
  const log = readLog(id);

  assert.match(log, /RAM settled at .* GB reclaimable/);
  assert.match(log, /RAM floor: .* below the 4096 GB floor — proceeding/);
  // The marker the old refuse never wrote: the ED load is ACCEPTED despite the floor. Two
  // shapes carry `ACCEPT leg=ED` — the `ask` preview (`pid=? planned`) and the run's real
  // acceptance (`pid=<digits>`); only the second means the ED came up (R1-F1).
  assert.match(log, /ACCEPT  leg=ED .*pid=\d+/,
    "the floor warned but did not refuse — ED loaded and the leg ran");
  assert.equal(readState(id).phase, "done");
  assert.equal(served(), EM, "the box ends on the main leg, EM restored by the exit rule");
});

test("the leg's argv is the profile's surface on the leg's model — never the profile's", async () => {
  const id = requestId((await pibar(["ask", "--task", taskFile])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const argv = piArgv();

  // The leg's model is the one the PORT reported, and the profile's `model` — which
  // names the remote box — reaches nothing. A trial that silently ran on the other
  // machine is the one experiment that measures nothing.
  expectArgv(argv, ["--provider", "Splash", "--model", ED]);
  assert.ok(!argv.includes("Splash2"), `the profile's model reached the leg: ${argv.join(" ")}`);

  // notes/trial-machinery.md's surface: nothing discovered from the box, the role's
  // tools and extensions, and `finish` added because --tools is an allowlist.
  for (const flag of ["--no-extensions", "--no-skills", "--no-mcp", "--thinking", "medium"]) {
    assert.ok(argv.includes(flag), `${flag} missing from the leg argv`);
  }
  assert.equal(argv[argv.indexOf("--tools") + 1], "read,grep,find,ls,bash,finish",
    "a leg whose tool list omits finish has no way to hand a RESULT back");
  assert.ok(argv.some((a) => a.endsWith("/fake/session-runaway-guard.ts")),
    "the profile's own extensions must reach the leg");
  assert.ok(argv.some((a) => /extensions\/pibar-finish\.js$/.test(a)),
    "the finish extension must be loaded by --extension, not by settings.json (T5)");
  assert.equal(argv[argv.indexOf("--append-system-prompt") + 1], join(root, "reviewer-prompt.md"));

  // The RESULT path travels on the command line: the pane's environment is whatever
  // this line carries, and nothing else.
  // The typed line is the launch script's path; the SURFACE is what the script execs, which is
  // what the fake `pi` recorded below.
  assert.match(callsText(), new RegExp(`send-keys -t pi:@1 -l sh .*launch/${id}\\.sh`));
  // The brief is handed over as a path to READ, not pasted into a shell line: one argv
  // value, and the recorded exec line is what carries it (it has spaces in it, so the
  // split token is not where it shows up). And since c2b-ii the path is the COMPOSED
  // handoff, not the body the operator typed: the artifact the boundary asks the linter
  // about is the artifact the leg reads, and the body is provenance on the record.
  const handoff = readState(id).request.handoff_file;
  assert.equal(handoff, join(home, "handoff", `${id}.md`),
               "the leg was not pointed at the handoff ask composed");
  assert.notEqual(handoff, taskFile, "the pane still reads the body, not the checked handoff");
  assert.match(callsText(), new RegExp(`arg=Read ${handoff.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} and do the job it describes`));
});

test("a finished leg with a valid RESULT forwards a NEW session on the main leg", async () => {
  const id = requestId((await pibar(["ask", "--mode", "forward"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const log = readLog(id);
  const state = readState(id);

  assert.match(log, /RESULT  state=valid mode=forward findings=2 end=finished/);
  assert.equal(state.result.state, "valid");
  assert.equal(state.result.mode, "forward");
  assert.equal(state.result.findings, 2, "the two finding lines the fake delegate wrote");
  assert.match(state.result.verdict, /^VERDICT: safe to reintegrate/);
  assert.equal(state.phase, "done", "a leg that produced nothing still ends with EM standing");

  // The forward line is `pibar main`, not a frozen `pi --model`: the new session's
  // provider and model are whatever the port is standing on when Enter is pressed.
  assert.match(log, /RESUME  pibar main .*Read the delegate RESULT at/);
  assert.match(callsText(), new RegExp(`send-keys -t pi:@1 -l pibar main .*Read the delegate RESULT at ${state.result.path}`));
  // C11: forward opens a FRESH session — the message is the session's first prompt,
  // not a resume's injected one; there is no parent sid to key a msg file on.
  assert.equal(existsSync(join(home, "state", "return")), false,
    "a forward leg writes no return-message file");
  assert.equal(served(), EM, "the box is back on the main leg before a new session opens on it");
});

test("a finished leg returns the parent when the request did not ask to go forward", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const state = readState(id);

  assert.equal(state.result.state, "valid", "the RESULT is still good — the mode is the request's, not the file's");
  assert.equal(state.result.mode, "return");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});

// ------------------------------------------------------------- the chain id (C14 T1)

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
