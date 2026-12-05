/**
 * PM1.c — the transition: how EM gets out of ED's way, DERIVED per pair.
 *
 * The design is docs/transition.md and the gate is its last section, all three clauses:
 *
 *   1. a `none` leg logs ZERO engine verbs and leaves EM untouched; a `stop` leg issues
 *      exactly the EM verbs the restart path drives — stop EM, then up EM — against the
 *      box's port and never against ED's — asserted on the fake ctl's call log (`cmd=`
 *      lines), not on the prose of a log line;
 *   2. the row-1 swap is pinned VERB FOR VERB identical to today, so a regression there is a
 *      test failure and not a dead engine;
 *   3. a pair whose EM pibar cannot stop is refused naming `stop`, before any engine verb.
 *
 * THREE ENGINES, ONE MACHINE. `Splash` is EM, on the box's port. `Local27B` is a second engine
 * on a second port of the same host, which is what derives `stop`. `Remote27B` is declared on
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
 * What the fake engine adds for this file: /status, and the knobs `busy-<port>` (one engine
 * mid-turn while another sits idle). The release door is retired (ST1.b); nothing here reads
 * weights or releases.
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
let edOmlxServer, edOmlxPort;
let edNowhereServer, edNowherePort;
let root, stateDir, home, calls, bodyFile, modelsFile, enginesFile, tick = 0;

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
  // The two refusal arms of SU11: a tier-0 row (OMLX, no ctl verbs until SU6b) and a
  // tier-1 row whose family ships no ctl at all. Both ports stay dead — the booking
  // branch asks the declaration, and the refusal must name the missing verb or ctl.
  edOmlxServer = startFakeEngine(stateDir);
  edOmlxPort = await bind(edOmlxServer);
  edNowhereServer = startFakeEngine(stateDir);
  edNowherePort = await bind(edNowhereServer);

  // The declarations. `Splash` is the box's socket, spelled the way `$HOST` spells it;
  // `Local27B` is a second socket on the SAME host, which is the whole of what makes a pair
  // `stop`; `Remote27B` is spelled `localhost`, which the seam can rule non-local while the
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
      OMLX: {
        baseUrl: `http://127.0.0.1:${edOmlxPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [{ id: "omlx-27b-dead", reasoning: true, input: ["text"] }],
      },
      Local57B: {
        baseUrl: `http://127.0.0.1:${edNowherePort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [{ id: "nowhere-57b-dead", reasoning: true, input: ["text"] }],
      },
    },
  }));

  // The declaration file is GENERATED from these rows, not read from the fixture (the
  // header says so): the fixture's rows mirror tests/fixtures/models.json, and this
  // suite's providers are its own. Local27B carries the family the SU11 cold-start
  // spends — mlx-vlm, tier 1, the twin in tests/fake-bin answers its verbs.
  enginesFile = join(root, "engines.json");
  writeFileSync(enginesFile, JSON.stringify({
    engines: {
      Splash: { family: "splash", tier: 3 },
      Local27B: { family: "mlx-vlm", tier: 1 },
      Remote27B: { family: "splash", tier: 0 },
      OMLX: { family: "omlx", tier: 0 },
      Local57B: { family: "nowhere", tier: 1 },
    },
  }));
});

after(() => {
  emServer.close();
  edLocalServer.close();
  edRemoteServer.close();
  edOmlxServer.close();
  edNowhereServer.close();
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
  for (const junk of ["busy", "pane-seq", "pane-line"])
    rmSync(join(stateDir, junk), { force: true });
  for (const p of [emPort, edLocalPort, edRemotePort, edOmlxPort, edNowherePort]) {
    for (const junk of ["busy", "dies", "foreign-key", "no-status", "flagged", "loading"])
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
    // EM1.d: the capabilities file — the same hermeticity the models file carries, and
    // GENERATED beside it (SU11): this suite's providers, its own tiers.
    PIBAR_ENGINES_JSON: enginesFile,
    PIBAR_PORT: String(emPort),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_MODEL: ED_REMOTE,
    PIBAR_POLL_S: "0.05",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "4",
    PIBAR_SETTLE_S: "0",
    PIBAR_VERIFY_S: "0",
    PIBAR_GUARD_POLL_S: "0.05",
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
// Poll a predicate until it holds or the window closes — the contract test needs
// to act DURING a leg (the owner's keystroke lands inside the wait), and the
// leg is a child process whose verb log is a file.
const waitFor = async (pred, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("waitFor: condition never met within " + ms + "ms");
};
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

test("a `none` leg issues no verb of any kind and leaves EM exactly where it was", async () => {
  // The seam is the whole of this case: `localhost` and `127.0.0.1` are one socket and two
  // spellings, and the seam says which one names this box. With `localhost` out of the seam,
  // the pair is EM here / ED on another box, and the obligation is to touch nothing local.
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "none");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.deepEqual(ctlCalls(), [], "a `none` leg issued an engine verb against the box");
  assert.equal(served(emPort), EM, "the main leg moved on a leg that runs on another box");
  assert.equal(state.engine.ed.model, ED_REMOTE, "ED's id is not what ED's triple answered");
  assert.match(log, /ACCEPT  leg=EM .*untouched \(`none` leg/);
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

// ---------------------------------------------------------------- a stop leg

test("a `stop` leg stops EM, runs on ED's own triple, and restores EM — verb for verb", async () => {
  // The transition ST1.c replaces unload with: EM stops clean (the restart path's first
  // verb), ED answers on its own socket (its owner started it; pibar starts nothing), the
  // leg runs against ED's RECORDED triple, and the exit rule brings EM back.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "stop");
  assert.equal(base.engine.ed.port, edLocalPort, "the leg did not record ED's declared port");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  // THE CLAUSE, asserted on the ctl's call log: the same EM stop verb the restart path drives
  // (one stop), the EM restore on the exit rule (one up), and NO verb at all against ED's port.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "a stop leg issued a verb the transition does not own — or missed its EM restore");
  assert.equal(served(emPort), EM, "the main leg is not back after the exit rule");
  assert.equal(state.engine.ed.model, ED_LOCAL, "ED's id is not the id ED's own triple served");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.deepEqual(state.history.map((h) => h.phase),
    ["em_stopped", "ed_ready", "running", "em_starting", "done"],
    "the stop leg's phase walk — the same shape the restart leg walks, minus the reload");
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

test("a `stop` leg refuses a busy EM at `ask`, before the box gates let anything through", async () => {
  // The box gate exists to protect the engine stop; a leg that stops EM under a mid-turn
  // clamps the same stop the restart leg refuses. Nothing is stopped, nothing is composed.
  writeFileSync(join(stateDir, `busy-${emPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 4, `a busy EM was accepted: ${asked.stdout}${asked.stderr}`);
  assert.match(readLog(requestId(asked.stdout)), /not idle/);
  assert.deepEqual(ctlCalls(), [], "a refused stop asked the box for a verb");
  assert.deepEqual(recorded(), [], "a refused stop wrote a state file");
});

test("a `stop` leg whose ED is dead at run is refused before EM is stopped", async () => {
  // The leg gates are asked AGAIN at run — a port changes hands between `ask` and `run` —
  // and the check happens BEFORE the first verb: a leg against a dead ED never costs the box
  // a stopped EM.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  writeFileSync(join(stateDir, String(edLocalPort)), "");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, "a leg against a dead ED stopped EM anyway");
  const log = readLog(id);
  assert.match(log, /LEG-GATE FAIL  no door answers with an id on 127\.0\.0\.1:/);
  assert.deepEqual(ctlCalls(), [], "a dead-ED stop leg issued an engine verb");
  assert.equal(served(emPort), EM, "a refused stop leg stopped EM");
  assert.equal(readState(id).phase, "failed");
});

// ---------------------------------------------------------------- SU11: the cold-start contract

// An exclusive engine cannot answer until EM has stopped and freed the box, so a
// gate that precedes the verb would deadlock the very leg it protects. The contract
// books the dead ED anyway — the record names it — and `run` stops EM first, then
// pibar starts ED itself through the declared family's ctl, waits READY_S for the
// recorded id, and stops ED again before EM comes back. pibar starts nothing that is
// not its own to start: a refused key and a foreign id stay refusals (SU3), and a
// family with no ctl is refused by name.

test("SU11: a `stop` leg against a dead ED books the contract — EM stops, pibar cold-starts ED through the family ctl, ED stops, EM comes back", async () => {
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a dead-ED stop leg was refused at ask:\n${asked.stdout}${asked.stderr}`);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "stop");
  assert.equal(base.engine.ed.contract, "cold-start", "the record does not name the contract");
  assert.match(readLog(id), /booking under the cold-start contract/);
  // P1-F1/P1-F3 pins: the ACCEPT line names ED's OWN triple (not the box's
  // socket), and the plan names the cold-start — not "wait for the owner".
  assert.match(readLog(id), new RegExp(`ACCEPT  leg=ED .*port=${edLocalPort}`),
    "the contract ACCEPT line printed the box's socket, not ED's triple");
  assert.match(readLog(id), /pibar cold-starts it through the family's ctl/,
    "the plan line still says owner-starts for the contract leg");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);

  // THE CLAUSE, on the ctl's call log: the EM verbs and the ED verbs in order — the
  // family's OWN ctl on ED's OWN port, MODEL pinned on argv, and never a box verb against
  // ED's port. The exit rule's stop_cold_ed runs on the happy path too: the second
  // `stop` on the free port is the ctl's own no-op, pinned here so a future "optimization"
  // that skips it is a delta, not a silence.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the cold-start leg issued a verb the transition does not own — or missed the ED stop / EM restore");
  const state = readState(id);
  assert.equal(state.engine.ed.model, ED_LOCAL, "ED's id is not the id ED's own triple served");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.deepEqual(state.history.map((h) => h.phase),
    ["em_stopped", "ed_loading", "ed_ready", "running", "ed_stopped", "em_starting", "done"],
    "the cold-start leg's phase walk — the restart leg's walk, with ED's own ctl on ED's own port");
  assert.equal(state.phase, "done");
  assert.equal(served(emPort), EM, "EM is not back after the leg");
});

test("SU11: the cold-start wait expires — ED never answers, the leg fails, and the exit rule stops the ED and restores EM", async () => {
  writeFileSync(join(stateDir, String(edLocalPort)), "");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  // FAKE_UP_NO_SERVE: the ctl answers and the port stays dead — the expiry the READY_S
  // wait exists for, where `up` succeeded and the engine never came up.
  const ran = await pibar(["run", id], { env: { FAKE_UP_NO_SERVE: "1" } });
  assert.equal(ran.status, 1, `an expired cold-start wait was not a failed leg:\n${readLog(id)}`);
  assert.match(readLog(id), /cold-start wait expired/);
  // The exit rule runs on EVERY exit path: EM was stopped for this leg, so it comes
  // back — and the ED pibar started is stopped first, or the box holds a half-load.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the expiry path did not stop the ED it started, or did not restore EM");
  assert.equal(served(emPort), EM, "EM is not back after the expiry");
  assert.equal(readState(id).phase, "failed");
});

test("SU11: a REFUSED ED at ask is still a refusal — the contract is for the unanswered, not the not-ours", async () => {
  // SU3's boundary of the new branch: a 401 says something IS there and its key is
  // not ours. Booking THAT under a contract would wait forever on an engine pibar
  // has no business waiting for — and the refusal it replaces stood the box down.
  writeFileSync(join(stateDir, `foreign-key-${edLocalPort}`), "x");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 1, `a refused ED was booked:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /refuses our credential/);
  assert.match(asked.stdout, /LEG-GATE FAIL/);
  assert.deepEqual(recorded(), [], "a refused stop booked a state file");
  assert.deepEqual(ctlCalls(), [], "a refused stop asked the box for a verb");
});

test("SU11: a port that turns REFUSED during the cold-start wait ends the wait on a refusal — the log names the verdict, EM is restored", async () => {
  // SU3's distinction inside the wait: pibar starts THE WRONG engine (or a foreign one
  // lands on the recorded port), and the port 401s. The wait must end saying "refused",
  // not "never answered" — a refusal is not an empty port, and the two send the operator
  // to different fixes. The gate freeze makes the moment deterministic: the foreign key
  // arms while `up` is frozen, after the run-time gate has read the port dead.
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask → contract
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  const gate = join(root, "ed-up-gate");
  const running = pibar(["run", id], { env: { FAKE_UP_GATE: gate } });
  await waitFor(() => callsText().includes(`cmd=up port=${edLocalPort}`), 8000);
  writeFileSync(join(stateDir, `foreign-key-${edLocalPort}`), "x"); // the wrong engine answers
  writeFileSync(gate, "open");
  const ran = await running;
  assert.equal(ran.status, 1, `a refused-during-wait leg was not failed:\n${readLog(id)}`);
  const log = readLog(id);
  assert.match(log, /refuses our key/, "the refusal was not named in the exit line");
  assert.doesNotMatch(log, /cold-start wait expired/, "a refusal was logged as an expired wait");
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the refusal path did not stop the ED it started, or did not restore EM");
  assert.equal(served(emPort), EM, "EM is not back after the refusal");
  assert.equal(readState(id).phase, "failed");
});

test("SU11 follow-on: the wait reads the LOADED row — a flagged list whose first row is a candidate still resolves the leg", async () => {
  // The mlx-vlm ED trial, end to end: the engine answers in the shape that lists
  // every cache candidate beside a loaded:true row. Without the loaded-row read, the
  // wait passes on rows[0] (the candidate), the lenient leg-side re-check
  // waves the candidate through, and the RECORD pins a row the engine does not
  // serve — the engine.ed.model assertion below is the net that catches it; with
  // the read, the wait resolves on the served row and the record pins it. The gate
  // freeze arms the shapes while `up` is frozen, before the wait's first poll.
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask → contract
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  const gate = join(root, "ed-up-gate");
  const running = pibar(["run", id], { env: { FAKE_UP_GATE: gate } });
  await waitFor(() => callsText().includes(`cmd=up port=${edLocalPort}`), 8000);
  // The shape the REAL mlx-vlm answers with: no status door at all (no-status), so
  // the floor is the only door, and the floor's list carries a candidate in rows[0]
  // beside the loaded served row the ctl just wrote.
  writeFileSync(join(stateDir, `no-status-${edLocalPort}`), "x");
  writeFileSync(join(stateDir, `flagged-${edLocalPort}`), "x");
  writeFileSync(gate, "open");
  const ran = await running;
  assert.equal(ran.status, 0, `the leg failed on the flagged shape:\n${readLog(id)}`);
  assert.equal(readState(id).engine.ed.model, ED_LOCAL,
    "the record pinned a row the engine does not serve");
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the flagged leg issued a verb the transition does not own");
  assert.equal(readState(id).phase, "done");
});

test("SU11: an ED whose family carries no ctl verbs is refused by name at ask — tier 0, before any booking", async () => {
  // OMLX until SU6b: tier 0 is HTTP-only — no ctl verbs to spend. The refusal names
  // the tier and the missing verbs, writes no record, and asks no ctl. "Any tier engine
  // as ED" does not mean a tier that ships nothing to start with.
  const asked = await pibar(["ask", "--ed-provider", "OMLX", "--ed-model", "omlx-27b-dead"]);
  assert.equal(asked.status, 1, `a tier-0 ED was booked:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /LEG-GATE FAIL/);
  assert.match(asked.stdout, /declares tier 0 — no ctl verbs to cold-start with/);
  assert.deepEqual(recorded(), [], "a refused cold-start wrote a state file");
  assert.deepEqual(ctlCalls(), [], "a refused cold-start asked the box for a verb");
});

test("SU11: a tier-1 family with no ctl on the box is refused by name — the ctl's absence, not the tier", async () => {
  // The other half of the booking question: the declaration says tier 1, but $CTL has
  // no twin for the family. The refusal names the family and the path that is missing.
  const asked = await pibar(["ask", "--ed-provider", "Local57B", "--ed-model", "nowhere-57b-dead"]);
  assert.equal(asked.status, 1, `a family with no ctl was booked:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /declares family nowhere, but no ctl at/);
  assert.deepEqual(recorded(), [], "a refused cold-start wrote a state file");
  assert.deepEqual(ctlCalls(), [], "a refused cold-start asked the box for a verb");
});

// ------------------------------------------------- SU3: a refusal is not an empty port

// THE HARM THIS WHOLE ROW IS ABOUT, pinned at the one moment it can still be prevented.
// `ask` checked the port; between then and `run` the box got a server nobody here started —
// one started by hand, or one launched before its key file existed. It ANSWERS, and it
// answers `401`. Read as "nobody home", that is a pre-flight that passes and a `stop` that
// drops the operator's own engine; read as `refused`, it is a conductor that stands down and
// issues nothing. `foreign-key-<port>` is the fake's knob for it: every route 401s whatever
// bearer arrives, while the port keeps serving its id.
test("SU3: a port that turns foreign between `ask` and `run` sees NO `stop` and NO `up`", async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart");
  // The hand-started engine lands after the pre-flight ran, which is the whole point of
  // asking again before the first verb.
  writeFileSync(join(stateDir, `foreign-key-${emPort}`), "x");

  const ran = await pibar(["run", id]);
  assert.notEqual(ran.status, 0, "a swap ran against a port that refused our key");
  const log = readLog(id);
  assert.match(log, /verdict=refused/, `the stand-down did not name its verdict:\n${log}`);
  assert.match(log, /refuses our API key/, `the stand-down did not say WHY:\n${log}`);
  // THE GATE, in one assertion: neither of the two verbs that drop the resident weights ran,
  // and neither did the restore's `up` — the exit rule met the same refusal and stood down too.
  assert.deepEqual(ctlCalls(), [],
    `a refused port was switched anyway: ${ctlCalls().join(" | ")}`);
  assert.equal(served(emPort), EM, "the stranger's engine stopped serving");
});

test("SU3: `ask` refuses a port that will not answer our key, before it plans a swap", async () => {
  // The same verdict at the gate that runs before ANY verb: the box pre-flight used to read
  // a 401 as "no engine answers", which is both the wrong diagnosis and the wrong advice —
  // it printed `start it first: … up`, the verb that would have dropped the engine that had
  // just said no.
  writeFileSync(join(stateDir, `foreign-key-${emPort}`), "x");
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 3, `a refused port was planned as a swap:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /PRECHECK FAIL  :\d+ refuses our API key/);
  assert.doesNotMatch(asked.stdout, /nothing to swap away from/,
                      "a refusal was logged as an empty port");
  assert.deepEqual(ctlCalls(), [], "the ask issued an engine verb");
});

test("SU3: an empty port still resolves a start — the two verdicts, and the verbs they differ on", async () => {
  // The pair that makes the contract legible, run against the case above with one fact
  // changed: nothing answers this port, so `stop` drops nothing and the `up` that follows is
  // a START, which is the one thing an `unanswered` read may resolve. If this test ever
  // stands down, the fix for the row above has eaten the swap.
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  writeFileSync(join(stateDir, String(emPort)), ""); // silent, not refusing

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, `an empty port stood the swap down:\n${readLog(id)}`);
  assert.match(ctlCalls()[0] || "", new RegExp(`^cmd=stop port=${emPort}`),
    `the swap did not proceed from an unanswered port: ${ctlCalls().join(" | ")}`);
  assert.ok(ctlCalls().some((c) => c.startsWith(`cmd=up port=${emPort} MODEL=`)),
    `no start ran on a port that answered nothing: ${ctlCalls().join(" | ")}`);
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
  assert.match(log, /pibar knows restart, stop and none, and it will not guess with an engine/);
  assert.equal(ctlCalls().length, before, "an unknown transition still issued an engine verb");
  assert.equal(served(emPort), EM, "an unknown transition moved the main leg");
});

// ---------------------------------------------------------------- the leg gate

test("a busy ED is a logged wait, not a refusal — and still no engine verb at `ask`", async () => {
  // The asymmetry SU3 states: `admission.waiting`/`scheduler.queued` are requests that are
  // WAITING, so a leg aimed at a busy ED queues and answers later — slower, which is what a
  // shared engine is for. The row above pins the opposite verdict for a busy EM, where the
  // verb is `stop` and a mid-turn session is dropped rather than made to wait. What this
  // case keeps is the half that never changes: `ask` issues no engine verb at all.
  writeFileSync(join(stateDir, `busy-${edLocalPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a busy ED was refused: ${asked.stdout}${asked.stderr}`);
  assert.match(readLog(requestId(asked.stdout)),
               new RegExp(`LEG-GATE  127\\.0\\.0\\.1:${edLocalPort} is mid-turn`));
  assert.deepEqual(ctlCalls(), []);
});

// ---------------------------------------------------------------- the derivation

const legPy = (args, extra = {}) => spawnSync(PY, [join(REPO, "lib", "leg.py"), ...args,
                                                   "--file", modelsFile],
                                              { encoding: "utf8", env: { ...process.env, ...extra } });
const fields = (out) => Object.fromEntries(out.trim().split("\n")
  .filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")),
                                                       line.slice(line.indexOf("=") + 1)]));

test("the derivation: one socket is `restart`, a local second socket is `stop`, a non-local host is `none`", () => {
  const restart = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Splash"]);
  assert.equal(restart.status, 0, restart.stderr);
  assert.equal(fields(restart.stdout).transition, "restart");

  // The pair `stop` exists for: EM on the main engine, ED on a second socket of the same
  // host. DERIVED from the declarations and the seam — no fact travels in as a flag.
  const stop = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Local27B"]);
  assert.equal(stop.status, 0, stop.stderr);
  assert.equal(fields(stop.stdout).transition, "stop");
  assert.match(fields(stop.stdout).reason, /`stop`/);

  // VERBATIM hosts: `localhost` is in the DEFAULT seam, so the pair is `stop` (same host
  // string, different port); take it out of the seam and the same declaration is `none`.
  const local = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Remote27B"]);
  assert.equal(local.status, 0, local.stderr);
  assert.equal(fields(local.stdout).transition, "stop");
  const remote = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Remote27B"],
                       { PIBAR_LOCAL_HOSTS: "127.0.0.1" });
  assert.equal(remote.status, 0, remote.stderr);
  assert.equal(fields(remote.stdout).transition, "none");

  // EM declared on a box pibar drives no engine: refused naming `stop`, before any verb.
  const noStop = legPy(["transition", "--em-provider", "Remote27B", "--ed-provider", "Local27B"],
                       { PIBAR_LOCAL_HOSTS: "127.0.0.1" });
  assert.equal(noStop.status, 10);
  assert.match(noStop.stderr, /no-stop/);
  assert.match(noStop.stderr, /`stop`/);
});
