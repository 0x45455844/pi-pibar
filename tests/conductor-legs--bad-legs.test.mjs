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
