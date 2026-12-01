/**
 * PM1.c — the transition: how EM gets out of ED's way, DERIVED per pair.
 *
 * The design is docs/transition.md and the gate is its last section, all three clauses:
 *
 *   1. a `none` or `unload` leg logs ZERO engine verbs and leaves EM untouched — asserted on
 *      the fake ctl's call log (`cmd=` lines), not on the prose of a log line;
 *   2. the row-1 swap is pinned VERB FOR VERB identical to today, so a regression there is a
 *      test failure and not a dead engine;
 *   3. a pair whose EM cannot unload is refused naming `unload`, before any engine verb.
 *
 * THREE ENGINES, ONE MACHINE. `Splash` is EM, on the box's port. `Local27B` is a second engine
 * on a second port of the same host, which is what derives `unload`. `Remote27B` is declared on
 * `localhost` while the box's own socket is `127.0.0.1`: same machine, same socket, two
 * spellings — and `PIBAR_LOCAL_HOSTS` is the seam that says which spelling names this box,
 * which is the only way the remote arm is testable on one machine. A URL cannot tell you, and a
 * rule that guessed from the URL is the bug the seam exists to prevent.
 *
 * The declaration file is GENERATED from those three rows rather than read from the fixture:
 * the fixture's `OMLX` row names `:8000`, a fixed port this suite does not own (oMLX runs
 * there), and PM1.c gates a leg on ED's DECLARED triple — so the declared port has to be a
 * socket the suite answers.
 *
 * What the fake engine adds for this file: `POST /v1/memory/release`, the `weights` block in
 * `/status`, and the knobs `no-weights` (an engine with no door), `restoring-<port>`, and
 * `busy-<port>` (one engine mid-turn while another sits idle). It also counts the release
 * calls in `release-hits`, because "a refusal is a normal answer, not a retry loop" is only
 * pinned if someone counts the retries.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const PY = process.env.PY || "python3";

const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
// ED's ids. The local one is the oMLX-family row: `sig()` gives it `27b/?`, so the identity
// half of the leg gate is a warning and not a refusal (PM1.d owns the per-provider matcher).
const ED_LOCAL = "Qwen3.8-27B-oQ6e-fp16-mtp";
const ED_REMOTE = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";

let emServer, emPort;
let edLocalServer, edLocalPort;
let edRemoteServer, edRemotePort;
let root, stateDir, home, calls, bodyFile, modelsFile, tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-transition-"));
  stateDir = join(root, "engine");
  mkdirSync(stateDir);
  writeFileSync(join(root, "reviewer-prompt.md"), "You are the reviewer delegate.\n");
  writeFileSync(join(root, "profiles.json"), JSON.stringify({
    profiles: {
      reviewer: {
        description: "Fresh-context review",
        thinking: "medium",
        deadlineMs: 9000000,
        tools: ["read", "grep", "find", "ls", "bash"],
        prompt: join(root, "reviewer-prompt.md"),
      },
    },
  }));
  bodyFile = bodyAt(root, "BRIEF.md");

  const bind = async (server) => {
    await new Promise((done) => server.once("listening", done));
    return server.address().port;
  };
  emServer = startFakeEngine(stateDir);
  emPort = await bind(emServer);
  edLocalServer = startFakeEngine(stateDir);
  edLocalPort = await bind(edLocalServer);
  edRemoteServer = startFakeEngine(stateDir);
  edRemotePort = await bind(edRemoteServer);

  // The declarations. `Splash` is the box's socket, spelled the way `$HOST` spells it;
  // `Local27B` is a second socket on the SAME host, which is the whole of what makes a pair
  // `unload`; `Remote27B` is spelled `localhost`, which the seam can rule non-local while the
  // socket underneath is the same machine's.
  modelsFile = join(root, "models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Splash: {
        baseUrl: `http://127.0.0.1:${emPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show 8100",
        models: [{ id: EM, reasoning: true, input: ["text", "image"] }],
      },
      Local27B: {
        baseUrl: `http://127.0.0.1:${edLocalPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [{ id: ED_LOCAL, reasoning: true, input: ["text"] }],
      },
      Remote27B: {
        baseUrl: `http://localhost:${edRemotePort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show m2-8100",
        models: [{ id: ED_REMOTE, reasoning: true, input: ["image", "text"] }],
      },
    },
  }));
});

after(() => {
  emServer.close();
  edLocalServer.close();
  edRemoteServer.close();
  rmSync(root, { recursive: true, force: true });
});

function resetHome() {
  tick += 1;
  home = join(root, `home-${tick}`);
  mkdirSync(join(home, "state"), { recursive: true });
  mkdirSync(join(home, "log"), { recursive: true });
  calls = join(root, `calls-${tick}`);
}

beforeEach(() => {
  resetHome();
  for (const junk of ["busy", "no-weights", "release-hits", "pane-seq", "pane-line"])
    rmSync(join(stateDir, junk), { force: true });
  for (const p of [emPort, edLocalPort, edRemotePort]) {
    for (const junk of ["busy", "released", "restoring", "dies"])
      rmSync(join(stateDir, `${junk}-${p}`), { force: true });
  }
  serve(emPort, EM);
  serve(edLocalPort, ED_LOCAL);
  serve(edRemotePort, ED_REMOTE);
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_PORT: String(emPort),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_MODEL: ED_REMOTE,
    PIBAR_POLL_S: "1",
    PIBAR_IDLE_WAIT_S: "2",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "4",
    PIBAR_SETTLE_S: "0",
    PIBAR_VERIFY_S: "0",
    PIBAR_GUARD_POLL_S: "1",
    PIBAR_SUBMIT: "none",
    PIBAR_LAUNCHCTL: join(FAKE_BIN, "launchctl"),
    PIBAR_PI: join(FAKE_BIN, "pi"),
    PI_SESSION_ID: "sess-parent-1",
    PI_SESSION_FILE: join(root, "parent.jsonl"),
    TMUX: "/tmp/fake-tmux,1,0",
    TMUX_PANE: "%1",
    PIBAR_DELEGATOR: join(root, "profiles.json"),
    PIBAR_SD_START_S: "0",
    FAKE_STATE: stateDir,
    FAKE_CALLS: calls,
    FAKE_EM_MODEL: EM,
    FAKE_DEFAULT_MODEL: ED_REMOTE,
    FAKE_PI_PIDS: "4242",
    FAKE_PANE_SEQ: join(stateDir, "pane-seq"),
    FAKE_PANE_LINE: join(stateDir, "pane-line"),
    ...over,
  };
}

// Async for the same reason every other pibar suite is async: the fake engines are
// in-process servers, and a synchronous spawn blocks the event loop that answers them.
function pibar(args, over = {}) {
  const { env: extra, brief = true, ...rest } = over;
  const argv = args[0] === "ask" && brief && !args.includes("--task") && !args.includes("--dry-run")
    ? [...args, "--task", bodyFile]
    : args;
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, argv,
                        { stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

const run = (args, over = {}) => pibar(args, { brief: false, ...over });

const requestId = (text) => {
  const m = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(m, `no request id in:\n${text}`);
  return m[0];
};
const STATE_PY = join(REPO, "lib", "state.py");
const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)], { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};
const readLog = (id) => readFileSync(join(home, "log", `${id}.log`), "utf8");
const recorded = () => (existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : []);
const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");

// THE CONTROL THAT MATTERS. Every `$CTL/splash-ctl` invocation lands one `cmd=… port=… MODEL=…`
// line in the fake ctl's log, so "pibar touched no engine" is a fact about a file rather than a
// reading of a sentence. The port and the model are kept in the string: a leg that stopped the
// WRONG engine is exactly as bad as one that stopped an engine, and dropping the arguments
// would let that pass.
const ctlCalls = () => callsText().split("\n")
  .filter((line) => /^cmd=(up|stop|restart)\b/.test(line))
  .map((line) => line.split(" TEMPERATURE=")[0]);
const served = (p) => (existsSync(join(stateDir, String(p)))
  ? readFileSync(join(stateDir, String(p)), "utf8").trim() : "");
const serve = (p, id) => writeFileSync(join(stateDir, String(p)), id);
const released = (p) => existsSync(join(stateDir, `released-${p}`));
const releaseHits = () => (existsSync(join(stateDir, "release-hits"))
  ? readFileSync(join(stateDir, "release-hits"), "utf8").split("\n").filter(Boolean).length : 0);
// What the pane RUNS. The typed line is a PATH now — a single typed line past about a kilobyte
// loses its tail in the pane's pty, and a lost tail is a leg that never starts — so the leg's
// surface is read from the launch script the conductor wrote: that file IS the command, and
// `sd.launch` in the record is its twin.
const sdCommand = (id) => {
  const p = join(home, "launch", `${id}.sh`);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
};
const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A HAND AT THE RECORD. Both safety nets below fire on a record `ask` did not write — one from
// before PM1.c, one from a hand — so the test does what the fiction says and edits the file.
// `state.py set` is deliberately not used: its writer gate is the thing that stops a stray
// process editing a record, and a test that went through the gate would not be a hand.
const editTransition = (id, value) => {
  const p = join(home, "state", `${id}.json`);
  const rec = JSON.parse(readFileSync(p, "utf8"));
  if (value === null) delete rec.engine.em.transition;
  else rec.engine.em.transition = value;
  writeFileSync(p, JSON.stringify(rec));
};

// ---------------------------------------------------------------- clause 2: row 1

test("row 1: the swap's ctl verbs are pinned line for line, and so is the phase walk", async () => {
  // THE regression pin of PM1.c. Everything else in this commit is a branch, and a branch is
  // only safe while the path it did not take is byte-identical to the path it replaced: stop
  // EM, load ED on the SAME port, run the leg, stop ED, bring EM back — four verbs, one port,
  // the two models in the right order. A future edit that "just reorders" one of them stops a
  // live engine in the wrong order, and the only thing between that and this file is this
  // array. Captured from the conductor suite's happy path and restated here in full.
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart",
               "the default pair no longer derives the swap this pin is about");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);

  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${ED_REMOTE}`,
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the row-1 swap changed its verbs — that is a live engine moved in a different order");

  // The phases are the same sequence seen from the record: the verbs say what the box got and
  // the history says what the conductor believed at the time, and the two disagreeing is the
  // failure the exit rule was written for.
  assert.deepEqual(readState(id).history.map((h) => h.phase),
    ["em_stopped", "ed_loading", "ed_ready", "running", "ed_stopped", "em_starting", "done"]);
  assert.equal(served(emPort), EM, "the box ends on the main leg");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});

// ---------------------------------------------------------------- clause 1: zero verbs

test("an `unload` leg releases EM over HTTP, runs on ED's own triple, and names no ctl verb", async () => {
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "unload");
  assert.equal(base.engine.em.door, "resident", "the door was probed at ask, or its answer lost");
  assert.equal(base.engine.ed.port, edLocalPort, "the leg did not record ED's declared port");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  // THE CLAUSE, asserted on the ctl's call log: not one verb, in either direction. Not a stop,
  // not an up, not a restart — and not one aimed at any port, right or wrong.
  assert.deepEqual(ctlCalls(), [], "an `unload` leg issued an engine verb");
  // The release really happened, and it happened ONCE: 409 is a normal answer and a conductor
  // that polled it would be waiting on someone else's turn.
  assert.equal(released(emPort), true, "EM's weights were never released");
  assert.equal(releaseHits(), 1, "the release verb was issued more than once — a refusal is not a retry loop");
  // EM is untouched in the only way this box can show it: the engine still serves the main leg.
  assert.equal(served(emPort), EM, "the main leg moved on a leg that must not move it");
  // ED's id came from ED's socket. `:8100` answers EM's id, so a probe of the box's port would
  // have written the MAIN leg into the delegate's field and called it resolved.
  assert.equal(state.engine.ed.model, ED_LOCAL, "ED's id is not the id ED's own triple served");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.match(sdCommand(id), new RegExp(`--provider Local27B --model ${re(ED_LOCAL)}`),
               "the leg was launched on the wrong provider or model");
  // The exit rule proved the state it could prove and issued nothing: the weights are still
  // released (nothing has hit EM since), and that is the honest answer, not `restored`.
  assert.match(log, /EM's weights are RELEASED on :/);
  assert.match(log, /ACCEPT  leg=EM .*weights released/);
  // Decided 13's control: the ACCEPT line is the one thing that says which PROVIDER served a
  // round, and in `run` the shell's `ED_PROVIDER` is still the box default — so the line has to
  // come from the record, or an OMLX leg prints `provider=Splash` as its own proof.
  assert.match(log, new RegExp(`ACCEPT  leg=ED provider=Local27B model=${re(ED_LOCAL)} port=${edLocalPort} .*resolved on ED's own triple 127\\.0\\.0\\.1:`));
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.deepEqual(ctlCalls(), [], "the exit rule issued a verb on an `unload` leg");
});

test("a `none` leg issues no verb of any kind, releases nothing, and leaves EM exactly where it was", async () => {
  // The seam is the whole of this case: `localhost` and `127.0.0.1` are one socket and two
  // spellings, and the seam says which one names this box. With `localhost` out of the seam,
  // the pair is EM here / ED on another box, and the obligation is to touch nothing local.
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "none");
  assert.equal(base.engine.em.door || "", "", "`none` derives no door, so none was probed");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.deepEqual(ctlCalls(), [], "a `none` leg issued an engine verb against the box");
  assert.equal(releaseHits(), 0, "a `none` leg released EM's weights — EM does not move");
  assert.equal(released(emPort), false);
  assert.equal(served(emPort), EM, "the main leg moved on a leg that runs on another box");
  assert.equal(state.engine.ed.model, ED_REMOTE, "ED's id is not what ED's triple answered");
  assert.match(log, /ACCEPT  leg=EM .*untouched \(`none` leg/);
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

test("a manual `pibar restore` on a quiet record still issues no verb", async () => {
  // The exit rule is ONE rule with three paths, and `restore` is the path a human walks at 2 a.m.
  // If it re-derived the transition from the box it would find an engine standing on the main leg
  // and decide a restart was owed — the verb this record forbids.
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = ctlCalls().length;

  const restored = await run(["restore"]);
  assert.equal(restored.status, 0, restored.stdout + restored.stderr);
  assert.equal(ctlCalls().length, before, "`pibar restore` issued a verb on a `none` record");
  assert.equal(served(emPort), EM);
});

// ---------------------------------------------------------------- the two safety nets

// `run` and the EXIT RULE answer the same unknown field with opposite verbs, and the pair is the
// design: `run` will not guess which MACHINE a leg is on, and the exit rule will not refuse to
// ACT, because a rule that stands there holding its hands is the one that leaves this box with
// no engine (Decided 9). Two records a hand can write — no field, a field this file has never
// heard of — and each net gets its own case so a regression in either one fails something.

test("a record with no transition is refused at `run`, before a single engine verb", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart");
  editTransition(id, null);

  const ran = await pibar(["run", id]);
  assert.notEqual(ran.status, 0, "`run` guessed at a record that named no transition");
  const log = readLog(id);
  assert.match(log, /REFUSED  the record names no transition/);
  assert.match(log, /guessing here is the/);
  assert.equal(ctlCalls().length, 0, "a refused record still issued an engine verb");
  assert.equal(served(emPort), EM, "a refused record moved the main leg");
  // The exit rule still ran on the way out, and its answer is the OPPOSITE verb on the same
  // empty field: it acts. It costs nothing here because EM stands on the main leg already.
  assert.match(log, /the record names no transition — the box path/);
  assert.equal(ctlCalls().length, 0, "the fallback issued a verb over an EM that was already up");
  assert.equal(readState(id).phase, "failed");
});

test("a finished record with no transition takes the box path at the exit rule, and issues no verb", async () => {
  // The 2 a.m. shape: a record from before PM1.c, the leg long finished, and a human typing
  // `pibar restore` against it. The fallback is the CHEAPEST path when the box is already right
  // — `restart` proves EM is standing with reads and issues nothing.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  editTransition(id, "");
  const before = ctlCalls().length;

  const restored = await run(["restore"]);
  assert.equal(restored.status, 0, restored.stdout + restored.stderr);
  assert.match(readLog(id), /the record names no transition — the box path/);
  assert.equal(ctlCalls().length, before, "the fallback issued an engine verb over an EM already up");
  assert.equal(served(emPort), EM, "the fallback moved the main leg");
  assert.equal(readState(id).phase, "done", "a manual restore rewrote a terminal record");
});

test("a record naming a transition this file does not know refuses, and touches nothing", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  editTransition(id, "teleport");
  const before = ctlCalls().length;

  const restored = await run(["restore"]);
  assert.notEqual(restored.status, 0, "an unknown transition was accepted");
  const log = readLog(id);
  assert.match(log, /EM IS NOT RESTORED: the record names a transition this file does not know \(teleport\)/);
  assert.match(log, /pibar knows restart, unload and none, and it will not guess with an engine/);
  assert.equal(ctlCalls().length, before, "an unknown transition still issued an engine verb");
  assert.equal(served(emPort), EM, "an unknown transition moved the main leg");
});

// ---------------------------------------------------------------- clause 3: no door

test("a pair whose EM cannot unload is refused naming `unload`, before any engine verb", async () => {
  // The door is PROBED, never declared: `no-weights` is an engine whose /status says nothing
  // about weights, which is a different answer from one that says `resident` and a different
  // answer again from one that says `busy`. The refusal names the door that is missing
  // (invariant 3), because "no door" and "no port" send the operator to different places.
  writeFileSync(join(stateDir, "no-weights"), "this engine does not speak of weights");

  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 2, `a door-less EM was accepted: ${asked.stdout}`);
  assert.match(asked.stderr, /no-door/);
  assert.match(asked.stderr, /`unload`/);
  // The probe ran and its answer is in the log: `unknown`, the word the engine earned.
  assert.match(readLog(requestId(asked.stdout)), /answers weights: unknown/);

  assert.deepEqual(ctlCalls(), [], "a refused pair asked the box for a verb");
  assert.equal(releaseHits(), 0, "the release verb was issued against an engine with no door");
  assert.deepEqual(recorded(), [], "a refused pair wrote a state file");
  assert.equal(existsSync(join(home, "handoff")), false, "a refused pair composed a brief");
});

test("an EM that is mid-turn refuses the release, and nothing is issued before idle", async () => {
  // The wait is bounded and the release is the ONE act this transition issues: a bounded
  // window for the SM's natural quiet, refused the same way the restart path refuses a busy
  // box. A conductor that retried the release until it landed would be waiting on a turn it
  // has no right to interrupt.
  writeFileSync(join(stateDir, `busy-${emPort}`), "one request in service");

  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, "a refused release ran the leg anyway");
  const log = readLog(id);
  assert.match(log, /REFUSED  EM is still busy after 2s/);
  assert.equal(releaseHits(), 0, "the release fired while the engine was busy — a busy engine is an answer, not a retry");
  assert.deepEqual(ctlCalls(), []);
  assert.equal(released(emPort), false);
  assert.equal(served(emPort), EM, "EM was touched on a leg that was refused");
  assert.equal(readState(id).phase, "failed");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

test("a non-divisible wait window is capped to the window", async () => {
  // The busy-wait's bound is an absolute cap, not a poll-step promise: with a window
  // that is not a multiple of the poll (3s poll, 10s window), the naive loop sleeps
  // 3+3+3+3+1 = 13... no. It must sleep 3+3+3+1 = 10 and log "after 10s", never a
  // 12s overshoot. Pinning the pair a first review found unguarded.
  writeFileSync(join(stateDir, `busy-${emPort}`), "one request in service");

  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id], { env: { PIBAR_POLL_S: "3", PIBAR_IDLE_WAIT_S: "10" } });
  assert.equal(ran.status, 1, "a refused release ran the leg anyway");
  const log = readLog(id);
  assert.match(log, /REFUSED  EM is still busy after 10s/);
  assert.equal(releaseHits(), 0, "the release fired while the engine was busy");
});

test("an ED that is mid-turn is refused at the leg gate, before the release is even asked", async () => {
  // The other half of the same rule: pibar does not run a leg on top of someone's turn, and it
  // finds that out on ED's triple at `ask`, while the answer still costs nothing.
  writeFileSync(join(stateDir, `busy-${edLocalPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 1, `a busy ED was accepted: ${asked.stdout}${asked.stderr}`);
  assert.match(readLog(requestId(asked.stdout)),
               new RegExp(`LEG-GATE FAIL  127\\.0\\.0\\.1:${edLocalPort} is not idle`));
  assert.equal(releaseHits(), 0, "EM released weights for a leg that was never going to run");
  assert.deepEqual(ctlCalls(), []);
});

// ---------------------------------------------------------------- the two engine questions

const enginePy = (args, over = {}) => new Promise((done, fail) => {
  const child = spawn(PY, [join(REPO, "lib", "engine.py"), ...args],
                      { env: { ...process.env, ...over } });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (c) => { stdout += c; });
  child.stderr.on("data", (c) => { stderr += c; });
  child.on("error", fail);
  child.on("close", (status) => done({ status, stdout: stdout.trim(), stderr }));
});
const at = (verb, port, extra = []) => [verb, "--host", "127.0.0.1", "--port", String(port),
                                        "--key", "fakekey", "--timeout", "3", ...extra];

test("`weights` answers the four states, and asks /status — never the models route", async () => {
  assert.deepEqual(await enginePy(at("weights", emPort)), { status: 0, stdout: "resident", stderr: "" });
  writeFileSync(join(stateDir, `released-${emPort}`), "released");
  assert.deepEqual(await enginePy(at("weights", emPort)), { status: 1, stdout: "released", stderr: "" });
  // A restore leaves the weights released until its last image is back, so BOTH flags are true
  // mid-restore and the honest word is the one that says what is happening.
  writeFileSync(join(stateDir, `restoring-${emPort}`), "restoring");
  assert.deepEqual(await enginePy(at("weights", emPort)), { status: 2, stdout: "restoring", stderr: "" });
  rmSync(join(stateDir, `restoring-${emPort}`));
  rmSync(join(stateDir, `released-${emPort}`));
  // The block absent is `unknown`, and a port that answers nothing is `unknown` too: neither is
  // `resident`, and a probe that guessed the optimistic word is how a released engine gets
  // reported as restored.
  writeFileSync(join(stateDir, "no-weights"), "x");
  const noBlock = await enginePy(at("weights", emPort));
  assert.equal(noBlock.stdout.split(" ")[0], "unknown");
  assert.equal(noBlock.status, 3);
  rmSync(join(stateDir, "no-weights"));
  const dead = await enginePy(at("weights", 1));
  assert.equal(dead.stdout.split(" ")[0], "unknown");
  assert.equal(dead.status, 3);
});

test("`release` keeps `busy` and `nobody home` two answers (SU3's shape)", async () => {
  assert.deepEqual(await enginePy(at("release", emPort)), { status: 0, stdout: "released", stderr: "" });
  // Idempotent, as the real route is: a repeat call on a released engine answers 200.
  assert.equal((await enginePy(at("release", emPort))).stdout, "released");
  rmSync(join(stateDir, `released-${emPort}`));

  writeFileSync(join(stateDir, `busy-${emPort}`), "mid-turn");
  const busy = await enginePy(at("release", emPort));
  assert.equal(busy.status, 1);
  assert.match(busy.stdout, /^busy http 409 engine_busy/);
  rmSync(join(stateDir, `busy-${emPort}`));

  // An engine with no door: 404, which is `refused` — the socket is home and the verb is not.
  writeFileSync(join(stateDir, "no-weights"), "x");
  const refused = await enginePy(at("release", emPort));
  assert.equal(refused.status, 3);
  assert.match(refused.stdout, /^refused http 404/);
  rmSync(join(stateDir, "no-weights"));

  // A stopped engine: the socket is closed, and that is `unreachable`, not `refused` and not
  // `busy`. Collapsing the two is the SU3 failure this file keeps naming.
  serve(emPort, "");
  const gone = await enginePy(at("release", emPort));
  assert.equal(gone.status, 2);
  assert.match(gone.stdout, /^unreachable/);
  serve(emPort, EM);
});

// ---------------------------------------------------------------- the derivation

const legPy = (args, extra = {}) => spawnSync(PY, [join(REPO, "lib", "leg.py"), ...args,
                                                   "--file", modelsFile],
                                              { encoding: "utf8", env: { ...process.env, ...extra } });
const fields = (out) => Object.fromEntries(out.trim().split("\n")
  .filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")),
                                                       line.slice(line.indexOf("=") + 1)]));

test("the derivation: one socket is `restart`, a local second socket is `unload`, a non-local host is `none`", () => {
  const restart = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Splash"]);
  assert.equal(restart.status, 0, restart.stderr);
  assert.equal(fields(restart.stdout).transition, "restart");

  // `unload` needs the door, and the door is a fact the CALLER brings — which is the point: a
  // derivation that could not see the door refuses instead of assuming one.
  const unprobed = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Local27B"]);
  assert.equal(unprobed.status, 10, "an unprobed door was not refused");
  assert.match(unprobed.stderr, /door-unprobed/);
  assert.match(unprobed.stderr, /`unload`/);

  const unload = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Local27B",
                        "--em-weights", "resident"]);
  assert.equal(unload.status, 0, unload.stderr);
  assert.equal(fields(unload.stdout).transition, "unload");
  assert.equal(fields(unload.stdout).door, "resident");

  const noDoor = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Local27B",
                        "--em-weights", "unknown"]);
  assert.equal(noDoor.status, 11);
  assert.match(noDoor.stderr, /no-door/);

  // VERBATIM hosts: `localhost` is in the DEFAULT seam, so the pair is `unload` (same host
  // string, different port); take it out of the seam and the same declaration is `none`.
  const local = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Remote27B",
                       "--em-weights", "resident"]);
  assert.equal(fields(local.stdout).transition, "unload");
  const remote = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Remote27B"],
                       { PIBAR_LOCAL_HOSTS: "127.0.0.1" });
  assert.equal(remote.status, 0, remote.stderr);
  assert.equal(fields(remote.stdout).transition, "none");

  // A word the probe can never answer is a bad call, not a silent `unknown`.
  const bad = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Local27B",
                     "--em-weights", "probably"]);
  assert.equal(bad.status, 12);
  assert.match(bad.stderr, /door-word/);
});
