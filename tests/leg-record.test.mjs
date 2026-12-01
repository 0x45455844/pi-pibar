/**
 * PM1.b — the record names BOTH legs, and each one's triple comes from the declaration.
 *
 * Before this commit `ask` wrote ONE provider into `engine.em.provider` and `engine.ed.provider`
 * (both `$PROVIDER`, both `$PORT`) and left `engine.ed.model` EMPTY: the record could not tell
 * you which engine the delegate leg was asked of, and "which provider served this round" was
 * answerable only from a log line. Now each leg carries its own `provider/host/port/model`,
 * resolved by `lib/leg.py` out of the file pi itself reads (PM1.a put the resolver there), and
 * `engine.ed.model` carries the id the call ASKED for.
 *
 * Two boundaries hold this up and each has its own cases:
 *
 *   * a leg may name only a provider the declaration DECLARES — a name absent from
 *     `models.json` is a leg pibar could record and no session could ever answer, so it is
 *     refused at the boundary with `lib/leg.py`'s own verdict word (`no-provider`), before the
 *     record exists, before a handoff is composed, and before any port is probed;
 *   * a leg may name only what this conductor DRIVES. What it drives with VERBS is one engine
 *     — `$PROVIDER` on `$HOST:$PORT` through `$CTL/splash-ctl` — so an EM naming another
 *     provider is refused by `ask` (a record whose EM is not the box's engine is one
 *     `pibar restore` away from an engine verb aimed at the wrong server). An ED naming another
 *     provider is DERIVED INTO A TRANSITION (PM1.c): the pair says `unload` or `none`, the
 *     record carries that word, and the leg runs against ED's own declared triple with no
 *     `$CTL` verb anywhere. What still refuses is an ED that does not ANSWER — pibar does not
 *     start ED, its owner does — and that is the `run refuses …` case below.
 *
 * The refusal is the load-bearing case, not the happy path: a record naming `:8000` while
 * every verb went to `:8100` is a record that describes a swap nobody ran, and the box paying
 * a weights swap for a leg that cannot answer is the harm. The row-1 swap — both legs
 * `$PROVIDER`, one engine, weights swapped — must not move, so the default leg's record is
 * pinned here and its verb sequence is pinned in conductor.test.mjs.
 *
 * THE DECLARATION THESE CASES READ IS GENERATED, not the fixture verbatim: it is the fixture
 * with ONE row's `baseUrl` rewritten to the port of a second fake engine this suite owns. The
 * fixture declares `OMLX` on the box's own `:8000` (share with `MTPLX` and all — telling those
 * two apart is EP1) and a suite may not bind a fixed port it does not own: oMLX runs on `:8000`
 * on the box that runs this suite. PM1.c added a gate that ASKS ED's declared triple before it
 * records a leg, so the declared port has to be a port something answers, and the record then
 * carries the port the leg was really gated on. Every other row, every id, and every key
 * command is the fixture's, verbatim.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const STATE_PY = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";

const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
const ED = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";
// The id the OMLX row of tests/fixtures/models.json declares. `--ed-model` records the id the
// call ASKED for and does not check it against the provider's model rows: under Schema B the
// delegate's weights are what the ENGINE serves, and `run` records that answer separately
// (`engine.ed.model` + `engine.ed.resolved_from=/v1/models`).
const OMLX_MODEL = "Qwen3.8-27B-oQ6e-fp16-mtp";

const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let server;
let port;
// ED's own engine, and the declaration file that points the fixture's `OMLX` row at it.
let edServer;
let edPort;
let modelsFile;
let root;
let engineState;
let home;
let calls;
let bodyFile;
let tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-leg-record-"));
  engineState = join(root, "engine");
  mkdirSync(engineState);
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
  server = startFakeEngine(engineState);
  await new Promise((done) => server.once("listening", done));
  port = server.address().port;
  // ED's engine, on a port of its own: an `unload` leg is gated on ED's DECLARED triple, so
  // the declaration has to name a socket this suite answers. One row changes; the rest of the
  // fixture is copied verbatim, ids and key commands included.
  edServer = startFakeEngine(engineState);
  await new Promise((done) => edServer.once("listening", done));
  edPort = edServer.address().port;
  const fixture = JSON.parse(readFileSync(join(REPO, "tests", "fixtures", "models.json"), "utf8"));
  fixture.providers.OMLX.baseUrl = `http://localhost:${edPort}/v1`;
  modelsFile = join(root, "models.json");
  writeFileSync(modelsFile, JSON.stringify(fixture));
});

after(() => {
  server.close();
  edServer.close();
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
  for (const junk of ["busy", `dies-${port}`, `dies-${edPort}`, "pane-seq", "pane-line", "no-weights"])
    rmSync(join(engineState, junk), { force: true });
  writeFileSync(join(engineState, String(port)), EM);
  writeFileSync(join(engineState, String(edPort)), OMLX_MODEL);
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_PORT: String(port),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_MODEL: ED,
    PIBAR_POLL_S: "1",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "4",
    PIBAR_SETTLE_S: "0",
    PIBAR_VERIFY_S: "0",
    PIBAR_SUBMIT: "none",
    PIBAR_LAUNCHCTL: join(FAKE_BIN, "launchctl"),
    PIBAR_PI: join(FAKE_BIN, "pi"),
    PI_SESSION_ID: "sess-parent-1",
    PI_SESSION_FILE: join(root, "parent.jsonl"),
    TMUX: "/tmp/fake-tmux,1,0",
    TMUX_PANE: "%1",
    PIBAR_DELEGATOR: join(root, "profiles.json"),
    PIBAR_SD_START_S: "0",
    FAKE_STATE: engineState,
    FAKE_CALLS: calls,
    FAKE_EM_MODEL: EM,
    FAKE_DEFAULT_MODEL: ED,
    FAKE_PI_PIDS: "4242",
    FAKE_PANE_SEQ: join(engineState, "pane-seq"),
    FAKE_PANE_LINE: join(engineState, "pane-line"),
    ...over,
  };
}

// Async, because the fake engine is an IN-PROCESS server and a synchronous spawn blocks
// the event loop that answers it. Every `ask` here carries the suite's default body: a
// call with no brief is refused for THAT reason, and these cases are about the legs.
function pibar(args, over = {}) {
  const { env: extra, ...rest } = over;
  const argv = args[0] === "ask" && !args.includes("--task") && !args.includes("--dry-run")
    ? [...args, "--task", bodyFile]
    : args;
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, argv, { stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

const requestId = (text) => {
  const match = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(match, `no request id in:\n${text}`);
  return match[0];
};

const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)], { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const readLog = (id) => readFileSync(join(home, "log", `${id}.log`), "utf8");
const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
// "Did the box get touched" is the engine verbs, not the whole call log: `ask` writes files,
// `run` types pane lines, and neither asks an engine to change state.
const swapVerbs = () => [...callsText().matchAll(/cmd=(\w+)/g)].map((m) => m[1])
  .filter((v) => ["up", "stop", "restart"].includes(v));
const served = () => readFileSync(join(engineState, String(port)), "utf8").trim();
// A refused call can return before the state dir has anything in it, so "what was recorded"
// includes the answer "there is no state file".
const recorded = () => (existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : []);

// ---------------------------------------------------------------- the default leg

test("the default leg records its own provider, host, port, and the model it asked for", async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const s = readState(id);

  assert.equal(s.engine.em.provider, "Splash");
  assert.equal(s.engine.ed.provider, "Splash");
  // The DECLARED triple, from tests/fixtures/models.json — the same file pi reads to reach
  // the provider, so the record and the session's own route cannot name different doors.
  assert.equal(s.engine.em.host, "localhost", "the host is the declaration's, verbatim");
  assert.equal(s.engine.em.port, 8100);
  assert.equal(s.engine.ed.host, "localhost");
  assert.equal(s.engine.ed.port, 8100);

  // The claim this task is named for: `engine.ed.model` was EMPTY in the base before PM1.b,
  // so a record could not say which weights the delegate leg was asked for.
  assert.equal(s.engine.ed.model, ED, "engine.ed.model carries the ASKED id");
  assert.equal(s.engine.em.model, EM, "EM's model stays the id the engine answered");

  // Both legs, printed at the moment of the ask, beside the door each one is declared on.
  const log = readLog(id);
  assert.match(log, new RegExp(`legs  EM Splash/${re(EM)} @ localhost:8100`));
  assert.match(log, new RegExp(`ED Splash/${re(ED)} @ localhost:8100`));
  // PM1.c: the pair EM=Splash ED=Splash is ONE socket, so the transition is the swap the box
  // has always done, and the quiet-leg warning — "pibar drives no engine on this leg" — is the
  // thing that must NOT print here. It is the warning for a leg that issues no verbs, and this
  // leg issues four.
  assert.equal(s.engine.em.transition, "restart", "the default pair derives the swap");
  assert.ok(!/pibar drives NO engine on this leg/.test(log),
    "the default leg is the swap and must not carry the no-verbs warning");
});

// ---------------------------------------------------------------- a second provider

test("--ed-provider names the delegate's provider, and the record carries two ports", async () => {
  const asked = await pibar(["ask", "--ed-provider", "OMLX"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const s = readState(id);

  assert.equal(s.engine.ed.provider, "OMLX");
  assert.equal(s.engine.em.provider, "Splash", "the main leg is still the box's engine");
  assert.equal(s.engine.ed.port, edPort);
  assert.equal(s.engine.em.port, 8100);
  assert.notEqual(s.engine.ed.port, s.engine.em.port,
    "one port written into both legs is the fiction this task exists to end");
  assert.equal(s.engine.ed.host, "localhost");
  // AN UNNAMED MODEL IS THE PROVIDER'S OWN. The box's delegate model is a fact about THIS
  // box's port; inheriting it under a named provider would record "OMLX serves the Splash
  // 27B", which is the contradiction the refusal below pins.
  assert.equal(s.engine.ed.model, OMLX_MODEL,
    "the record names an engine and a model that were never declared together");

  // PM1.c: two different sockets on a local host derive `unload`, and the door the derivation
  // needed was ASKED of the engine (`engine.py weights`), not read off a declaration — so the
  // record carries the word the engine answered as well as the transition it implies.
  assert.equal(s.engine.em.transition, "unload");
  assert.equal(s.engine.em.door, "resident",
    "the door was not probed, or the probe's answer was not recorded");

  // The ask says so out loud, before the swap rather than in the run log afterwards: the
  // transition, the reason, and the fact that no `$CTL` verb will be named on this leg.
  const log = readLog(id);
  assert.match(log, new RegExp(`transition\\s+unload — ED is local \\(localhost:${edPort}\\) and not the EM socket`));
  assert.match(log, /pibar drives NO engine on this leg/);
  assert.match(log, new RegExp(`every ED-side probe goes to localhost:${edPort}`));
});

test("the composed handoff's engine line names the ED triple, not EM's", async () => {
  // The front matter the leg reads is written before the record exists, and it is the one
  // place the handoff says where the delegate runs: for a Splash→Splash swap the two are
  // the same triple and the line cannot lie. For a leg naming another provider the line must
  // name THAT leg — a delegate reading `ED/Splash:8100` when the engine is OMLX on :8000
  // would go looking for the wrong engine.
  const asked = await pibar(["ask", "--ed-provider", "OMLX"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const text = readFileSync(join(home, "handoff", `${id}.md`), "utf8");
  assert.match(text, new RegExp(`^engine: ED/OMLX:${edPort}$`, "m"),
    "§0's engine line is the EM triple, not the delegate leg's:\n" + text);
  assert.doesNotMatch(text, /^engine: ED\/Splash:/m, "the handoff still names Splash as the delegate's engine");
});

test("--ed-model records the id the delegate leg asks for, and the plan targets it", async () => {
  // The box default is deliberately set to the OTHER declared model: if the record or the plan
  // fell back to `$ED_MODEL`, the assertions below fail instead of agreeing by coincidence.
  const asked = await pibar(["ask", "--ed-model", ED], { env: { PIBAR_ED_MODEL: EM } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.model, ED);

  // The plan the operator reads is the plan the record describes: the ED start line carries
  // the ASKED id, not the box default.
  assert.match(readLog(id), new RegExp(`MODEL='${re(ED)}' .*splash-ctl up`));
});

test("an --ed-model its provider does not declare is refused, naming what it would cost", async () => {
  // The defect this case exists for: on r-2026-11-30-120632 the delegate model was declared
  // under another provider, so pi could not find it, ran it as a CUSTOM model id, and had no
  // `contextWindow` to read — a 27B serving 256K was reviewed through pi's default window, and
  // the only sign was one warning line in a pane nobody was watching.
  resetHome();
  const asked = await pibar(["ask", "--ed-model", OMLX_MODEL]); // provider stays the session's
  assert.equal(asked.status, 2, asked.stdout + asked.stderr);
  assert.match(asked.stderr, /\$PI_PROVIDER Splash does not carry the delegate model/);
  assert.match(asked.stderr, /no-model/);
  assert.match(asked.stderr, /CUSTOM model id with NO context window/);
  assert.match(asked.stderr, /--ed-provider <name>/);
  // The provider that DOES declare it is named, so the operator has the fix in the same screen.
  assert.match(asked.stderr, /declared: /);
  assert.deepEqual(recorded(), [], "a refusal writes no record");
  assert.deepEqual(swapVerbs(), [], "a refusal asks no engine verb");
});

// ---------------------------------------------------------------- the boundary

test("a provider the declaration does not name is refused before anything is written", async () => {
  for (const flag of ["--em-provider", "--ed-provider"]) {
    resetHome();
    const r = await pibar(["ask", flag, "Nope"]);
    assert.equal(r.status, 2, `${flag} Nope did not answer the bad-call code: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`${flag} Nope is not a provider`));
    // `lib/leg.py`'s verdict WORD survives into the refusal: "not declared" and "no
    // models.json here" and "declared with no baseUrl" are three answers (SU3's shape).
    assert.match(r.stderr, /no-provider/, `${flag}: the verdict word did not reach the caller`);
    assert.deepEqual(recorded(), [], `${flag} wrote a state file`);
    assert.equal(existsSync(join(home, "handoff")), false, `${flag} composed a handoff`);
    assert.deepEqual(swapVerbs(), [], `${flag} asked the box for an engine verb`);
    assert.equal(callsText().includes("splash-ctl"), false,
                 `${flag} probed or keyed the box before refusing the name`);
  }
});

test("an EM the conductor cannot drive is refused at ask, before the record exists", async () => {
  // `Strata` IS declared — this is not the unknown-name refusal. It is a declared provider on
  // another port, and EM is the engine `$CTL/splash-ctl` stops and starts on `$HOST:$PORT`:
  // a record whose EM is another provider is one `pibar restore` away from an engine verb
  // aimed at a server this conductor never started.
  const r = await pibar(["ask", "--em-provider", "Strata"]);
  assert.equal(r.status, 2, `--em-provider Strata was accepted: ${r.stdout}`);
  assert.match(r.stderr, /--em-provider Strata is refused/);
  assert.match(r.stderr, /splash-ctl/);
  assert.deepEqual(recorded(), [], "a leg that cannot be restored was recorded anyway");
  assert.equal(existsSync(join(home, "handoff")), false, "a refused ask composed a handoff");
  assert.deepEqual(swapVerbs(), []);
});

test("run re-asks the leg gate, and an ED that went away is refused before any verb", async () => {
  // PM1.c replaced the PM1.b refusal ("this conductor cannot drive another provider") with a
  // branch, and this is the half of the new behavior that has to stay a refusal: `ask` gated
  // ED's triple and passed, and by the time `run` starts ED is gone — its OWNER starts and
  // stops it, and pibar starts nothing. So `run` asks the same gate again and refuses there:
  // before any engine verb, with EM standing exactly where it was.
  const asked = await pibar(["ask", "--ed-provider", "OMLX"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  // ED's owner took it down between the two verbs: the file the fake engine serves IS the
  // engine's state, and emptying it is the port going silent.
  writeFileSync(join(engineState, String(edPort)), "");

  const ran = await pibar(["run", id]);
  assert.notEqual(ran.status, 0, "a leg against a port nobody answers ran anyway");
  assert.deepEqual(swapVerbs(), [],
                   "EM was stopped for a leg that never reached its own engine");
  assert.equal(served(), EM, "the main leg is where it was: nothing was swapped");

  const s = readState(id);
  assert.equal(s.phase, "failed");

  const log = readLog(id);
  assert.match(log, new RegExp(`LEG-GATE FAIL  no door answers with an id on localhost:${edPort}`));
  assert.match(log, /pibar does not START ED/);
  // The gate is asked of ED's triple, never of the box's socket: a leg keyed from provider X and
  // probed on `$HOST:$PORT` is the split-brain, and this line is the proof it was not.
  assert.ok(!new RegExp(`no door answers with an id on 127\.0\.0\.1:${port}`).test(log),
    "the leg was gated on the box's socket instead of ED's declared triple");
  // Decided 9: the resume line prints on EVERY exit path, a refusal included.
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

test("status prints each leg's own triple, so the record is readable without a JSON viewer", async () => {
  const asked = await pibar(["ask", "--ed-provider", "OMLX"]);
  const id = requestId(asked.stdout);
  const st = await pibar(["status"]);
  assert.equal(st.status, 0, st.stderr);
  assert.match(st.stdout, new RegExp(`EM\\s+Splash/${re(EM)} @ localhost:8100`));
  // The model is OMLX's OWN declared row: an unnamed model comes from the declaration, so
  // what `status` prints is a pair that was declared together, not a box default pasted onto
  // someone else's engine.
  assert.match(st.stdout, new RegExp(`ED\\s+OMLX/${re(OMLX_MODEL)} @ localhost:${edPort}`));
  assert.ok(st.stdout.includes(id), "status is about the latest request");
});
