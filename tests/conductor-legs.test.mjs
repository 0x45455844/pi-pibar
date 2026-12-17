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
  // acceptance (`pid=<digits>`); only the second means the ED came up.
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
    "the finish extension must be loaded by --extension, not by settings.json");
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
  // Forward opens a FRESH session — the message is the session's first prompt,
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

// ------------------------------------------------------------- the chain id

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

// ------------------------------------------------------------ the polite wait

test("the leg's line carries the stop agent and the conductor's home", async () => {
  // SD's departure rides the same stop protocol SM's does — the agent loads by
  // explicit -e path (--no-extensions drops discovery, never -e), and PIBAR_HOME
  // rides the env so the agent's stop dir is THIS conductor's state tree, not the
  // default the extension would otherwise derive.
  const envFile = join(stateDir, `pi-env-stop-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv({ FAKE_PI_ENV: envFile }) })).status, 0, readLog(id));
  const argv = piArgv();
  assert.ok(argv.some((a, i) => a === "-e" && /extensions\/pibar-stop\.js$/.test(argv[i + 1] || "")),
    `the stop agent rides the leg's line by explicit -e path: ${argv.join(" ")}`);
  const envLines = readFileSync(envFile, "utf8").split("\n");
  assert.ok(envLines.includes(`PIBAR_HOME=${home}`),
    `the leg's process got the conductor's home — the stop agent's dir is this conductor's: ${envLines.join(", ")}`);
});

test("the engine waits for the departure: the restore comes after the pane walk, not after the file", async () => {
  // RESULT landing is not departure: `finish`'s shutdown is deferred until the turn
  // settles, and the turn may still need the engine (measured: r-2026-12-15-144524 —
  // ED stopped under a delegate at 99.2% context, the pane showed ECONNREFUSED retries,
  // and pi exited on error instead of its own exit). The walk models it: SM closes
  // (pi -> zsh), the leg runs and RESULT lands while the pane is STILL pi, then the
  // delegate departs (pi -> pi -> zsh). The swap must not touch the engine until that
  // walk is done.
  paneSeq("pi", "zsh", "pi", "pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0, readLog(id));
  const log = readLog(id);

  assert.match(log, /the delegate's pi exited .* after its RESULT — the pane is a shell/);
  assert.match(log, /RESULT  state=valid mode=return findings=2 end=finished/);
  // The count IS the ordering: before the exit rule's engine stop — the first `stop`
  // after the leg's ED came up — the pane was queried exactly 5 times: sm_close's two
  // (pi, zsh) and the exit wait's three (pi, pi, zsh). A conductor that stopped the
  // engine on the file alone shows two, and the reopen's walk lands AFTER the stop —
  // which is the race this wait exists to close.
  const calls = callsText();
  const edUpAt = calls.indexOf("cmd=up");
  assert.ok(edUpAt > 0, "the leg's ED never came up");
  const edStopAt = calls.indexOf("cmd=stop", edUpAt);
  assert.ok(edStopAt > edUpAt, "the exit rule never stopped the engine");
  const queriesBefore = calls.slice(0, edStopAt).split("pane_current_command").length - 1;
  assert.equal(queriesBefore, 5,
    "the exit wait's pane queries did not all land before the engine was stopped");
  assert.equal(readState(id).sd.end, "finished");
  assert.equal(readState(id).phase, "done");
  assert.equal(served(), EM);
});

test("a delegate that will not depart: the wait spends its bound and the swap proceeds anyway", async () => {
  // The bound is a NAME, not a gate: the RESULT is the verdict, and a standing
  // delegate must not strand the box. The pane never walks back; the wait names the
  // delegate and the exit rule restores EM as always — the resume line is shown,
  // not typed, because the pane is not a shell (the bare-resume discipline, unchanged).
  paneSeq("pi", "zsh", "pi"); // sticky pi after the close: the delegate never leaves
  const id = requestId((await pibar(["ask"])).stdout);
  const started = Date.now();
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_SD_EXIT_S: "1" }) });
  const elapsed = Date.now() - started;
  assert.equal(ran.status, 0, readLog(id));
  assert.ok(elapsed >= 1000, `the wait spent its bound (${elapsed} ms) — a 1 s bound that returns instantly is no wait`);
  const log = readLog(id);
  assert.match(log, /the delegate is still standing 1s after its RESULT/);
  assert.match(log, /RESULT  state=valid mode=return findings=2 end=finished/);
  assert.equal(readState(id).sd.end, "finished");
  assert.equal(readState(id).phase, "done", "EM stands and the record is terminal — the box is not stranded");
  assert.equal(served(), EM, "EM is back on the main leg even under a standing delegate");
});

// ------------------------------------------------------------ the chain

/** A record that STAMPS the chain id the way a prior leg's run writer would: the base
 *  carries the request's own fields, the run facts carry the sd.* stamp. The guard reads
 *  the merged view, so this is the whole of what a prior leg leaves behind for it. */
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

/** A session file of the case's own: the header the guard never re-reads, and the system
 *  entry `session.py tools` DOES — the declared surface the guard compares. */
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

test("a chained ask at tier 1 is refused by name — the cold prefill is not paid for nothing", async () => {
  // dykzei's ruling: the chain is an above-tier-1 privilege. OMLX declares tier 1 and no
  // model_tiers override, so the pair the ask resolves is tier 1 and the ask refuses at
  // the keyboard — before the held check, the gates, the record: nothing written.
  const before = readdirSync(join(home, "state")).filter((f) => f.endsWith(".json")).length;
  const r = await pibar(["ask", "--sd-session", "sess-tier", "--ed-provider", "OMLX"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /above-tier-1 privilege/);
  assert.match(r.stderr, /OMLX/, "the refusal names the pair it judged");
  assert.match(r.stderr, /fresh start/, "and what the lower tier means: every SDn is fresh");
  const after = readdirSync(join(home, "state")).filter((f) => f.endsWith(".json")).length;
  assert.equal(after, before, "nothing was written");
});

test("a tier-1 provider's model_tiers:3 model PASSES the tier gate — the refusal is the record's", async () => {
  // The pair reading, end to end: Strata declares tier 1, and its one declared model
  // carries the fixture's model_tiers override. The ask names no model, so the provider's
  // own declared model is the pair — tier 3 by the override — and the tier gate lets it
  // through. The refusal that follows is the NEXT gate's (no record stamped the id), which
  // is the proof the first gate read the pair and not the provider.
  const r = await pibar(["ask", "--sd-session", "sess-permodel", "--ed-provider", "Strata"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no session any leg stamped/);
  assert.doesNotMatch(r.stderr, /above-tier-1 privilege/);
});

test("a model_tiers:2 model PASSES the tier gate too — above tier 1 is the privilege", async () => {
  // The revived rung, end to end: Strata's second declared model carries a tier-2
  // override, so the pair sits above tier 1 and the chain gate lets it through. The
  // refusal that follows is the record gate's — the proof the tier gate read the
  // pair's rung, not the provider's name.
  const r = await pibar(["ask", "--sd-session", "sess-tier2", "--ed-provider", "Strata",
                         "--ed-model", "qwen3.8-flash-next-ud-q4_k_xl-t2"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no session any leg stamped/);
  assert.doesNotMatch(r.stderr, /above-tier-1 privilege/);
});

test("a chain id no record stamped is refused — the chain is a record-to-record fact", async () => {
  const r = await pibar(["ask", "--sd-session", "sess-never"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no session any leg stamped/);
  assert.match(r.stderr, /sd\.session_id/, "the refusal says where the id comes from");
  // The guard runs on the dry run too: a fact about the call and the records, answered
  // while the box is still yours (dykzei).
  const dry = await pibar(["ask", "--dry-run", "--sd-session", "sess-never"]);
  assert.equal(dry.status, 2, dry.stdout + dry.stderr);
  assert.match(dry.stderr, /names no session any leg stamped/);
});

test("a chain across roles is refused — the leg runs under the surface the prior round chose", async () => {
  seedChain({ sid: "seed-role", role: "reviewer", sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--role", "worker", "--sd-session", "seed-role"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /born under role reviewer/);
});

test("a chain across ED pairs is refused — the bare resume restores the BIRTH engine", async () => {
  // The record was born on Splash/ED; this ask's ED is Splash/EM. Both are tier 3, so the
  // tier gate passes and the engine gate names the mismatch: a flag-free resume brings the
  // session up on the engine it was born on, and the record would name another.
  seedChain({ sid: "seed-engine", edProvider: "Splash", edModel: ED, sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--sd-session", "seed-engine", "--ed-model", EM]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /born on Splash\//);
  assert.match(r.stderr, new RegExp(EM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "the refusal names the pair the session was born on");
});

test("a chain whose session file is gone is refused — there is nothing to warm-prefill", async () => {
  seedChain({ sid: "seed-gone", sessionFile: join(root, "no-such-session.jsonl") });
  const r = await pibar(["ask", "--sd-session", "seed-gone"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /session file is gone/);
});

test("a chain whose profile moved since birth is refused — the head would render new", async () => {
  // The session declared read,grep,find,ls,bash,finish; the profile for reviewer now
  // names a different allowlist. The resume would re-render a head the birth never
  // rendered, so the ask refuses before the box moves.
  seedChain({ sid: "seed-drift", sessionFile: seedSessionFile("read,grep,find,ls,bash,finish") });
  const profilesFile = join(root, `profiles-drift-${bumpTick()}.json`);
  writeFileSync(profilesFile, JSON.stringify({
    profiles: {
      reviewer: {
        description: "drifted",
        thinking: "medium",
        deadlineMs: 9000000,
        tools: ["read", "bash", "write"],
        extensions: ["/fake/session-runaway-guard.ts"],
        skills: [],
        prompt: join(root, "reviewer-prompt.md"),
      },
    },
  }));
  const r = await pibar(["ask", "--sd-session", "seed-drift"],
    { env: { PIBAR_DELEGATOR: profilesFile } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /declared the surface \[read,grep,find,ls,bash,finish\]/);
  assert.match(r.stderr, /read,bash,write,finish/, "and names what the profile now says");
});

test("the chain: R2 resumes R1's session — the line is bare, the brief rides the file", async () => {
  // The end-to-end proof of the chain — stamp, then resume: leg 1 stamps the chain id
  // off the session file the fake pi wrote; leg 2's ask resumes THAT id, and the guard
  // reads leg 1's record. What the pane runs is a bare `pi --session <sid>` — no name, no engine flags,
  // no message on the line — the brief rides state/return/msg.<sid> for
  // pibar-return.js, loaded by the line's explicit -e path, and the record names the
  // session it resumed, not a new one.
  const agentDir = join(root, `agent-chain-e2e-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const id1 = requestId((await pibar(["ask"])).stdout);
  const ran1 = await pibar(["run", id1], {
    env: sdEnv({ PI_CODING_AGENT_DIR: agentDir, FAKE_SESSIONS_ROOT: join(agentDir, "sessions") }),
  });
  assert.equal(ran1.status, 0, readLog(id1));
  const st1 = readState(id1);
  const sid = st1.sd?.session_id;
  assert.ok(sid, "leg 1 stamped the chain id — the id leg 2 resumes");

  const envFile = join(stateDir, `pi-env-chain-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const asked2 = await pibar(["ask", "--sd-session", sid]);
  assert.equal(asked2.status, 0, asked2.stderr);
  const id2 = requestId(asked2.stdout);
  const ran2 = await pibar(["run", id2], { env: sdEnv({ FAKE_PI_ENV: envFile }) });
  assert.equal(ran2.status, 0, readLog(id2));

  const st2 = readState(id2);
  // The record names the resumed session — the same id and file leg 1 stamped.
  assert.equal(st2.request.sd_session, sid);
  assert.equal(st2.sd.session_id, sid, "the record names the session it resumed");
  assert.equal(st2.sd.session_file, st1.sd.session_file);
  assert.equal(st2.sd.end, "finished");
  assert.equal(st2.phase, "done");

  // The argv is a BARE resume: the session id, the conductor's flags, the profile's
  // surface, the return extension by explicit path — and nothing else. No --name (the
  // session keeps its birth name), no --provider/--model (pi restores the birth engine;
  // a flag would override the restore), and no message on the line.
  const argv = piArgv();
  assert.equal(argv[argv.indexOf("--session") + 1], sid, "the line resumes the chain id");
  assert.ok(!argv.includes("--name"), "no --name: the session keeps its birth name");
  assert.ok(!argv.includes("--provider") && !argv.includes("--model"),
    "no engine flags: pi restores the birth engine off the session file");
  assert.ok(argv.includes("--no-extensions") && argv.includes("--no-skills") && argv.includes("--no-mcp"),
    "the conductor's flags still ride");
  assert.ok(argv.some((a, i) => a === "-e" && /extensions\/pibar-return\.js$/.test(argv[i + 1] || "")),
    `the return extension rides by explicit -e path: ${argv.join(" ")}`);
  assert.ok(argv.some((a, i) => a === "-e" && /extensions\/pibar-stop\.js$/.test(argv[i + 1] || "")),
    `the stop agent rides the chained line by explicit -e path too: ${argv.join(" ")}`);
  assert.ok(argv.includes("--tools"), "the profile's surface still rides");
  assert.ok(!argv.some((a) => a.startsWith("Read ")), "the brief does not ride the line");

  // The brief rides the file, keyed by the session id, with the SAME sentence the fresh
  // line carries — and PIBAR_HOME rode the env, so the extension's returnDir is this
  // conductor's.
  const msgFile = join(home, "state", "return", `msg.${sid}`);
  assert.ok(existsSync(msgFile), "the chained brief is on disk at the key the extension reads");
  const msg = readFileSync(msgFile, "utf8");
  assert.match(msg, new RegExp(`Read .*handoff/${id2}\\.md and do the job it describes`));
  assert.match(msg, /Call finish with the RESULT when it is done\./);
  const envLines = readFileSync(envFile, "utf8").split("\n");
  assert.ok(envLines.includes(`PIBAR_HOME=${home}`),
    `the leg's process got the conductor's home: ${envLines.join(", ")}`);

  // The log says the leg chained, and the record's own end is the resumed session's.
  assert.match(readLog(id2), /chained \(resumed, not relaunched\)/);
  assert.match(readLog(id2), /chained brief ->/);
  assert.equal(served(), EM, "EM is back on the main leg");
  assert.match(readLog(id2), /RESUME  pi --session sess-parent-1/, "the parent still returns");
});
