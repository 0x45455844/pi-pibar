/**
 * The pibar suite: the whole machine, against fake engines, including the path
 * no trap can catch.
 *
 * Nothing here starts an engine or touches :8100. The conductor's engine verbs
 * go to tests/fake-bin/splash-ctl (which mutates a file, and is what
 * tests/fake-engine.mjs serves from), and its HTTP goes to a real in-process
 * server, so the bearer key and the /v1/models read-back are exercised rather
 * than stubbed. The seams are the documented ones: PIBAR_CTL, PIBAR_HOME,
 * PIBAR_PORT, PIBAR_SUBMIT=none.
 *
 * The case this repo exists for is `kill -9` in the middle of a swap: no trap
 * fires, launchd does not respawn a killed `submit` job, and the box is left
 * with no engine. The guard one-shot is the only thing standing between that and
 * a locked-out session, so it is run for real — a real child, a real SIGKILL, a
 * real guard that notices.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt, initRepo, withBrief } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");

const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
const ED = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";

let server;
let port;
let root;
let stateDir;
let home;
let calls;
let taskFile;
let tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-suite-"));
  stateDir = join(root, "engine");
  mkdirSync(stateDir);
  // The role profile the leg's surface is read from. Its `model` names the REMOTE box
  // on purpose: the leg's model comes off the port, and a case pins that a profile
  // cannot put the trial on the other machine.
  writeFileSync(join(root, "reviewer-prompt.md"), "You are the reviewer delegate.\n");
  writeFileSync(join(root, "worker-prompt.md"), "You are the worker delegate.\n");
  // The brief the suite asks with. Since T4b.3c2b-ii `--task` is the BODY a handoff is
  // composed FROM, so it carries the five sections a body owns and nothing the linter has to
  // resolve — no `file:line`, no §-reference into a file, no measurement-shaped number —
  // because these cases ask over this repo AND over fixture repos with one file.
  taskFile = bodyAt(root, "TASK.md");
  writeFileSync(join(root, "profiles.json"), JSON.stringify({
    background: true,
    profiles: {
      reviewer: {
        description: "Fresh-context review",
        model: "Splash2",
        thinking: "medium",
        deadlineMs: 9000000,
        tools: ["read", "grep", "find", "ls", "bash"],
        extensions: ["/fake/session-runaway-guard.ts"],
        skills: [],
        prompt: join(root, "reviewer-prompt.md"),
      },
      worker: {
        description: "Implement one bounded task",
        model: "Splash2",
        thinking: "low",
        deadlineMs: 60000,
        tools: ["read", "grep", "bash", "edit", "write"],
        extensions: ["/fake/session-runaway-guard.ts"],
        skills: [],
        prompt: join(root, "worker-prompt.md"),
      },
      oracle: null,
    },
  }));
  server = startFakeEngine(stateDir);
  // listen() is async: address() is null until the ephemeral port is bound, and
  // that port IS the engine's identity in this suite.
  await new Promise((resolve) => server.once("listening", resolve));
  port = server.address().port;
});

after(() => {
  server.close();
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
  for (const junk of ["busy", `dies-${port}`, "pane-seq", "pane-line"])
    rmSync(join(stateDir, junk), { force: true });
  serve(EM);
});

// The pane's process, as a walk: the SD case says `zsh pi zsh` and the fake tmux
// consumes one line per query, the last sticking. Written per case and deleted in
// `beforeEach`, because a cursor that outlives its case reads the NEXT case's idle
// shell as a delegate still running.
const paneSeq = (...cmds) => writeFileSync(join(stateDir, "pane-seq"), `${cmds.join("\n")}\n`);

// The leg's environment. `FAKE_TMUX_EXEC` makes the pane RUN the line it is typed, which
// is how the fake `pi` receives the SD argv the cases pin; `PIBAR_SD_START_S` is raised
// off the suite's 0 so the walk `pi -> zsh` is read as a leg that ended, not as one that
// never started.
const sdEnv = (over = {}) => ({ FAKE_TMUX_EXEC: "1", PIBAR_SD_START_S: "2", ...over });

// The argv the fake `pi` recorded for the LEG's exec, as the values it was handed. The
// reopen line a finished leg types also execs the fake pi (with FAKE_TMUX_EXEC), so the
// leg's exec is identified by the `--tools` flag the SD surface always carries — the
// reopen line carries none (LM1b2 ruled the resume line carries no loadout flag).
const piArgv = () => {
  const lines = callsText().split("\n").filter((line) => line.startsWith("pi arg=") && line.includes("--tools"));
  assert.ok(lines.length, `no SD pi exec was recorded in:\n${callsText()}`);
  return lines[lines.length - 1].split(" ").slice(1).map((token) => token.replace(/^arg=/, ""));
};

const expectArgv = (argv, pairs) => {
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    assert.equal(argv[argv.indexOf(pairs[i]) + 1], pairs[i + 1],
      `${pairs[i]} is not ${pairs[i + 1]} in: ${argv.join(" ")}`);
  }
};

const engineFile = () => join(stateDir, String(port));
const serve = (id) => writeFileSync(engineFile(), id);
const served = () => (existsSync(engineFile()) ? readFileSync(engineFile(), "utf8").trim() : "");
const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
const verbs = () => [...callsText().matchAll(/cmd=(\w+)/g)].map((m) => m[1]);

function env(over = {}) {
  return {
    // FAKE_BIN on PATH because the conductor resolves the ENGINE binary from PATH,
    // the way splash-ctl does (`command -v splash`); see tests/fake-bin/splash.
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    // The declaration file a leg's key is resolved from (PM1.a): the fixture, so no
    // case authenticates with the operator's key and no edit to the box's models.json
    // can fail the suite for a reason no case is about.
    PIBAR_MODELS_JSON: join(REPO, "tests", "fixtures", "models.json"),
    // The capabilities file (EM1.d): the same hermeticity the models fixture carries —
    // no case authenticates against the operator's engines.json.
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PIBAR_PORT: String(port),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_MODEL: ED,
    PIBAR_POLL_S: "0.05",
    PIBAR_SM_REOPEN_S: "2",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "4",
    // The two re-probes are what the cases below are about; at 0 s each one still asks
    // the port, it just does not wait to ask it.
    PIBAR_SETTLE_S: "0",
    PIBAR_VERIFY_S: "0",
    PIBAR_GUARD_POLL_S: "0.05",
    PIBAR_SUBMIT: "none",
    // The launchd client is a seam too: a case on the real submit path must not be able
    // to reach the operator's own gui domain if PATH ever resolves `launchctl` elsewhere.
    PIBAR_LAUNCHCTL: join(FAKE_BIN, "launchctl"),
    // The pi client is a seam too: `pibar main` EXECS it, and no case may be able to open
    // a real session on the box running the suite. tests/fake-bin/pi records the argv.
    PIBAR_PI: join(FAKE_BIN, "pi"),
    PI_SESSION_ID: "sess-parent-1",
    PI_SESSION_FILE: join(root, "parent.jsonl"),
    TMUX: "/tmp/fake-tmux,1,0",
    TMUX_PANE: "%1",
    // The leg's policy source is a fixture, never the operator's own ~/.pi: a suite
    // that read the real profiles would pass on one box and fail on the next.
    PIBAR_DELEGATOR: join(root, "profiles.json"),
    // The suite's default pane is a shell with nothing launched in it, so a leg that
    // never woke up is the answer the non-SD cases want — immediately. The SD cases
    // raise this and script the pane walking zsh -> pi -> zsh.
    PIBAR_SD_START_S: "0",
    FAKE_STATE: stateDir,
    FAKE_CALLS: calls,
    FAKE_EM_MODEL: EM,
    FAKE_DEFAULT_MODEL: ED,
    FAKE_PI_PIDS: "4242",
    // The pane walk and the line a `send-keys -l` typed, both FILES: the fake tmux is a
    // separate process per call, so its state cannot live in an env var.
    FAKE_PANE_SEQ: join(stateDir, "pane-seq"),
    FAKE_PANE_LINE: join(stateDir, "pane-line"),
    ...over,
  };
}

// `over.env` holds the case's overrides; it is merged into the suite env, never
// dropped in over it — a spread that lands last would replace the whole object.
// Async on purpose. The fake engine is an in-process server, and spawnSync
// blocks the event loop that answers it: a synchronous helper makes every case
// hang until its HTTP timeout and read as "no engine answers".
// `brief: false` opts out of the default body, for a case whose subject is a call that names
// no brief or hands its own.
function pibar(args, over = {}) {
  const { env: extra, brief = true, ...rest } = over;
  return new Promise((resolve, reject) => {
    const child = spawn(PIBAR, brief ? withBrief(args, taskFile) : args,
                        { stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

const spawnPibar = (args, over = {}) => {
  const { env: extra, ...rest } = over;
  return spawn(PIBAR, args, { stdio: "ignore", ...rest, env: env(extra || {}) });
};

const requestId = (text) => {
  const match = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(match, `no request id in:\n${text}`);
  return match[0];
};
const STATE_PY = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";
// A record is three things on disk (the base, the per-writer fact logs, the lease), so
// "what does the state say" is a question for `state.py`: the merge is the one place the
// layout is known, and a test that re-implemented it would be reading its own logic
// instead of the product's.
const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)], { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};
// Hand a WHOLE record to the state dir. The request's own facts and lease go with it:
// leave them and the hand-written base is merged UNDER them, so the shape the case is
// about is never the shape a reader sees. What is left is the legacy layout — one file,
// everything in it — which is a real thing a record can be (PB5 reads it, and so does
// every `doctor`/prune call against a request an older pibar wrote).
const writeState = (id, obj) => {
  const stem = join(home, "state", id);
  rmSync(`${stem}.lease`, { force: true });
  rmSync(`${stem}.facts`, { recursive: true, force: true });
  writeFileSync(join(home, "state", `${id}.json`), JSON.stringify(obj));
};
const readLog = (id, dry = false) => readFileSync(join(home, "log", `${dry ? "dry-" : ""}${id}.log`), "utf8");

// A probe that never settles must not hang the poll: a child that already
// exited will never emit "exit" again, and an await on it is a suite that stops
// printing instead of failing. So every probe is raced against a short clock.
async function waitFor(what, probe, ms = 30000) {
  const started = Date.now();
  for (;;) {
    let done = false;
    try {
      done = await Promise.race([
        Promise.resolve(probe()),
        new Promise((resolve) => setTimeout(() => resolve(false), 2000)),
      ]);
    } catch {
      done = false;
    }
    if (done) return;
    if (Date.now() - started > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const phaseIs = (id, ...phases) => {
  const phase = readState(id).phase;
  return phases.includes(phase);
};

// ---------------------------------------------------------------- the dry run

test("a dry run prints the acceptance line and touches no engine", async () => {
  const r = await pibar(["ask", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const log = readLog(requestId(r.stdout), true);

  assert.match(log, new RegExp(`ACCEPT  leg=EM provider=Splash model=${EM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} port=${port}`));
  assert.match(log, new RegExp(`ACCEPT  leg=ED provider=Splash model=${ED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} port=${port}.*planned`));
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.match(log, /DRY RUN/);

  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "a dry run must not ask an engine to change state");
  assert.deepEqual(readdirSync(join(home, "state")), [], "a dry run leaves nothing to reconcile");
  // With NO brief there is nothing to compose, so this call writes no handoff either. The file
  // a dry run DOES write — `handoff/dry-<id>.md` and its receipt, once a body gives it
  // something to compose — is pinned in ask-handoff.test.mjs, where the bytes go to the linter.
  assert.equal(existsSync(join(home, "handoff")), false,
               "a body-less dry run wrote a handoff");
});

// ---------------------------------------------------------------- the resume line (LM1b2)
//
// A resumed pi renders its tool declarations in an order that is a race across launches, and
// the <tools>/<rules> head sections follow it — that moved head is what made the first return
// cold (measured on the box: 4,160 of 63,706 reused, TTFT 35.5 s). A `--tools` list is a SET to
// pi: it never orders, and a resume inherits the order its transcript recorded whether the
// flag is present or not, so pinning the parent's loadout on the resume line changed nothing
// (probe in $TMPDIR/probe-lm1b2: `-p` resumes wrote no tools/rules patch with or without the
// pin, and the pin could not move the wire bytes). The fix is a payload-level canonicalizer
// (~/.pi/agent/extensions/stable-prompt-head.ts); the launcher owes no flag. This case pins
// that the resume line carries none — a re-introduced pin would be a dead mechanism back in a
// typed keystroke.

test("the resume line carries no loadout flag: the head is fixed in the payload, not the line", async () => {
  const file = join(root, "no-pin-preview.jsonl");
  writeFileSync(file, `${JSON.stringify({
    type: "message",
    message: {
      role: "system", content: "",
      sections: { tools: "<tools>\n- read: does things\n- bash: does things\n</tools>" },
    },
  })}\n`);
  const r = await pibar(["ask", "--dry-run"], { env: { PI_SESSION_FILE: file } });
  assert.equal(r.status, 0, r.stderr);
  const log = readLog(requestId(r.stdout), true);
  assert.match(log, /RESUME  pi --session sess-parent-1 'Read the delegate RESULT …'/);
  assert.doesNotMatch(log, /RESUME  pi --session sess-parent-1 --tools/);
});

// ---------------------------------------------------------------- happy path

test("the swap walks every phase, prints both acceptance lines, and hands EM back", async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).phase, "requested");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)),
    ["stop", "up", "stop", "up"], "EM down, ED up, ED down, EM up — one engine, swapped");
  assert.equal(served(), EM, "the box ends on the main leg");
  assert.equal(state.phase, "done");
  assert.equal(state.engine.ed.model, ED, "ED's id is what the engine reported, not what was asked");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.match(log, /ACCEPT  leg=ED .*pid=777/);
  assert.match(log, /ACCEPT  leg=EM .*restored/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  // The leg, not a synthetic turn: SM is closed first, the launch line is typed into
  // the SAME window (single window — SM → SD → SM in one pane), and the pane is watched.
  // Nothing launched in this case (no FAKE_TMUX_EXEC), so the honest answer is a leg that
  // never started — and the swap still ends with EM on the main leg and the parent resumed.
  assert.match(callsText(), new RegExp(`tmux send-keys -t pi:@1 -l sh .*launch/${id}\\.sh`));
  assert.match(log, /RESULT  state=none mode=return findings=0 end=never_started/);
  for (const key of ["em_stop_s", "ram_settle_s", "ed_ready_s", "delegate_wall_s", "em_ready_s"]) {
    assert.notEqual(state.timing[key], undefined, `timing.${key} was never recorded`);
  }
  assert.equal(state.lease.holder, "", "the lease is released on the way out");
  assert.match(readFileSync(join(home, "timings.tsv"), "utf8"), new RegExp(id));
});

test("SM is closed before the leg, reopened after EM is restored — typed, Enter'd, at most once", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  paneSeq("node", "zsh");
  assert.equal((await pibar(["run", id])).status, 0);
  const log1 = readLog(id);
  // SM closed before anything swung (the walk's first two lines are the close), then
  // reopened after EM stood back up.
  assert.match(log1, /SM closed in pi:@1/);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --session sess-parent-1/);
  assert.match(log1, /typed into pi:@1 — Enter sent; SM is coming back from the RESULT/);

  // A second request needs a clean home: one swap in flight, enforced. The leftover
  // pane walk from the first leg is dropped — this leg is SM-live, which is a constant
  // answer, not a walk.
  resetHome();
  rmSync(join(stateDir, "pane-seq"), { force: true });
  serve(EM);
  const id2 = requestId((await pibar(["ask"])).stdout);
  // SM refuses to close: no engine verb may run.
  const ran = await pibar(["run", id2], { env: { FAKE_PANE_CMD: "node", PIBAR_SM_CLOSE_S: "2", PIBAR_SM_REOPEN_S: "1" } });
  assert.equal(ran.status, 1);
  const log2 = readLog(id2);
  assert.match(log2, /SM would not close/);
  assert.match(log2, /EM is still standing/);
  assert.match(log2, /shown in pi:@1/);
  assert.match(log2, /windows at the close timeout/);
  assert.match(log2, /@1 \| 1 \| node/);
  assert.doesNotMatch(log2, /typed into/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb ran for a refused close");

  // A refused leg's shown line is not a delivered keystroke, but the latch is not set —
  // a later exit rule on a shell pane must still type the line once.
  assert.equal(readState(id2).phase, "failed");
  const again = await pibar(["restore"], { env: { FAKE_PANE_CMD: "zsh" } });
  assert.equal(again.status, 0);
  // The line typed on a leg that never ran names NO RESULT — there is no file to read, and
  // a pointer at a missing artifact sends the returning session hunting for one.
  assert.match(callsText(), /left no RESULT/);
  assert.doesNotMatch(callsText(), /Read the delegate RESULT/);
});

// THE REOPEN WAITS FOR THE PANE. `finish` writes the RESULT and the delegate's process
// exits some seconds later, and the exit rule runs the moment the FILE lands — so at the
// reopen the window is routinely still running the delegate. Measured on
// r-2026-12-04-102149: the single check read `node`, took the refusal branch, logged
// `shown in pi:@0 (SM is still running there; nothing typed)`, wrote the terminal phase and
// released the lease — no second attempt ever, and the SM never came back while its RESULT
// sat valid on disk. The line is typed at a shell and never at a live session, so the fix
// is to wait for the walk, not to guess at one instant.
test("a RESULT that lands while the delegate is still in the window waits for the pane to walk back to a shell", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // One cursor for the whole window: the close eats lines 1-2 (SM, then the shell it
  // drops to); the RESULT lands while the launch runs, so the watch never reads the pane;
  // the reopen then finds the window STILL running the delegate (lines 3-4) and only gets
  // its shell on line 5. Without the wait, the reopen reads line 3 and refuses: the exact
  // fact r-2026-12-04-102149 logged.
  paneSeq("node", "zsh", "node", "node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_POLL_S: "1", PIBAR_SM_REOPEN_S: "15" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.equal(readState(id).result.state, "valid", "the leg finished — the RESULT is what opened the race");
  assert.doesNotMatch(log, /shown in pi:@1/, "the delegate still being there is not a refusal");
  assert.match(log, /typed into pi:@1 — Enter sent; SM is coming back from the RESULT/);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --session sess-parent-1/);
  assert.ok(readState(id).parent.resume_typed,
    "the wait ends in the typed stamp — the comeback is latched as delivered");
});

// The other half: a window that is STILL somebody's session when the bound runs out is not
// typed into. Typing the resume line at a live pi types INTO that session, so the bound
// ends in the shown line, the latch stays down, and a later exit rule on a shell pane can
// still deliver it.
test("a window that never walks back to a shell gets the line shown, not typed, and the latch stays down", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // Close eats 1-2; the reopen then reads a delegate that never leaves (line 3 sticks).
  paneSeq("node", "zsh", "node");
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_POLL_S: "1", PIBAR_SM_REOPEN_S: "2" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /shown in pi:@1 \(pane still 'node' after 2s — not a shell, nothing typed\)/);
  assert.doesNotMatch(log, /typed into/);
  assert.ok(!callsText().includes("send-keys -t pi:@1 -l pi --session"), "nothing was typed at a live session");
  assert.equal(readState(id).parent.resume_typed, undefined, "not typed means not latched");
});

// THE WAIT WIDENED AN OLD RACE, SO THE KEYSTROKE IS CLAIMED BEFORE IT IS PRESSED. The
// `parent.resume_typed` check sits at the top of the reopen and the stamp at the bottom, so
// the wait put the whole bound between reading the latch and writing it — and `pibar restore`
// force-takes the lease and runs the exit rule in its OWN process (`EXIT_DONE` is
// per-process), so two conductors can wait on the same shell and both type. A second copy of
// the line concatenates into one broken input line, which is the fact the latch exists for.
// The mutex is the filesystem: `set -C` makes `: > file` an O_CREAT|O_EXCL.
test("a reopen already claimed by another exit rule is shown, never typed a second time", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // Another conductor is inside its own wait on this request: the mutex exists before
  // this one arrives at the shell.
  writeFileSync(join(home, "state", `${id}.resume-claim`), "");
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  // The box outranks the comeback: EM is restored and the run succeeds whatever the pane did.
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /the reopen is claimed by another exit rule — showing it, not typing it twice/);
  assert.doesNotMatch(log, /typed into/);
  assert.ok(!callsText().includes("send-keys -t pi:@1 -l pi --session"),
    `two conductors, one keystroke, typed line seen in:\n${callsText()}`);
  assert.equal(readState(id).parent.resume_typed, undefined,
    "the record stamps only a line that actually went out");
});

// The claim is a mutex, not a receipt. A keystroke that FAILED must hand it back, or one
// lost line would lock out every later attempt to bring SM back — including the manual
// `pibar restore` the operator reaches for when the pane did not take the line.
test("a reopen whose keystroke failed gives the claim back so a later exit rule can deliver it", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SEND_KEYS_FAIL: "pi --session" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /could not type into pi:@1/);
  assert.match(log, /the claim is given back — a later exit rule can still deliver the comeback/);
  assert.equal(readState(id).parent.resume_typed, undefined, "a failed keystroke stamps nothing");
  assert.ok(!existsSync(join(home, "state", `${id}.resume-claim`)),
    "the mutex goes back with the failed keystroke");
  // And the comeback is still live: the next exit rule, on a shell pane, types it once.
  assert.equal((await pibar(["restore"])).status, 0);
  assert.match(callsText(), /send-keys -t pi:@1 -l pi --session/);
  assert.ok(readState(id).parent.resume_typed, "the retry stamped the latch");
});

// THE WINDOW IS ADDRESSED BY ID, not by name. A window NAME is a label the window
// outgrows: automatic-rename names it after the command the pane runs, so the window is
// `node` while pi is up and the shell's name the moment SM exits — and the name recorded
// at ask time then names nothing. Measured on tmux 3.8: after the close, `select-window
// -t pi:node` answers `can't find window: node` and exits 1, so the leg dies `no_window`
// without ever launching (the leg r-2026-12-03-115501 died exactly that way). The id is
// stable and never reused, so it names the same window or names nothing — never another
// window. `FAKE_NAME_GONE` makes the fake answer every name-shaped target the way the
// real server does, which makes this case the falsifier: point the handle back at the
// name and the leg below never starts.
test("the window handle is the id; the name the close leaves behind is refused", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const asked = readState(id);
  // The record carries BOTH handles: the name for the human reading a plan or a log,
  // the id for the keystroke that has to survive the close.
  assert.equal(asked.parent.tmux, "pi:1");
  assert.equal(asked.parent.tmux_id, "pi:@1");
  assert.equal(String(asked.parent.tmux_boot), "1700000000", "the ask records the session's epoch");
  // The plan a person reads before submitting keeps the readable name.
  assert.match(readLog(id), /close SM in pi:1/);

  paneSeq("node", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_NAME_GONE: "1" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.match(log, /SM window handle pi:@1/);
  assert.doesNotMatch(log, /NO WINDOW/);
  assert.match(callsText(), /select-window -t pi:@1/);
  assert.match(callsText(), new RegExp(`send-keys -t pi:@1 -l sh .*launch/${id}\\.sh`));
  assert.equal(state.sd.end, "finished", "the leg ran in a window whose NAME was gone");
  assert.equal(state.result.state, "valid");
  // The reopen is the other keystroke that lands after the close, and it takes the
  // same handle — the comeback is the step a name can least afford to miss.
  assert.match(log, /typed into pi:@1 — Enter sent; SM is coming back from the RESULT/);
});

// A recorded id that does not resolve is NO WINDOW. It must not degrade into the name in
// the same record: the name is exactly the handle auto-rename can hand to a DIFFERENT
// window, so typing at it would C-d someone else's pi and run the leg in a window this
// request does not own — the failure the id was ruled to eliminate. Only a record that
// carries no id at all (one written before the id existed) is addressed by name. And an id
// that resolves into a session CREATED AFTER THE ASK is no window either: measured on tmux
// 3.8, a server that restarts re-hands `@N` out and the recorded `pi:@N` then resolves
// cleanly at a DIFFERENT window with the same session name, so the session's creation epoch
// is the witness — the one fact that moves when the number lies.
test("a window id that is gone, or whose session was recreated after the ask, is no window; a record with no id takes the name", async () => {
  // (a) the id is recorded and the window is not there.
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal(readState(id).parent.tmux_id, "pi:@1");
  paneSeq("gone"); // `list-panes` answers no for every target: the window is closed
  // Names are ANSWERED in this half (the fake refuses them only under FAKE_NAME_GONE), so
  // the refusal below is about the id not resolving, with the name left there to be taken.
  const ran = await pibar(["run", id], { env: { PIBAR_SM_CLOSE_S: "2", FAKE_NAME_GONE: "0" } });
  assert.equal(ran.status, 1, "a leg whose window is gone is a refused leg");
  const log = readLog(id);
  assert.match(log, /the window this request owns .* is gone/);
  assert.doesNotMatch(log, /SM window handle/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb ran for a window that is not there");
  // The name was never typed at, and never even selected: the refusal comes first.
  assert.doesNotMatch(callsText(), /-t pi:1/);

  // (b) the legacy shape: a name and no id — the old handle, unchanged.
  resetHome();
  rmSync(join(stateDir, "pane-seq"), { force: true });
  serve(EM);
  const old = requestId((await pibar(["ask"])).stdout);
  const base = join(home, "state", `${old}.json`);
  const rec = JSON.parse(readFileSync(base, "utf8"));
  delete rec.parent.tmux_id;
  writeFileSync(base, JSON.stringify(rec));
  paneSeq("node", "zsh");
  // The legacy handle IS the name, so this half runs where names are answered — typed here
  // rather than left ambient, because under FAKE_NAME_GONE the same record fails by design
  // and that failure would say nothing about the handle this half is about.
  assert.equal((await pibar(["run", old], { env: sdEnv({ FAKE_NAME_GONE: "0" }) })).status, 0);
  assert.match(readLog(old), /SM window handle pi:1 /);
  assert.match(callsText(), /select-window -t pi:1/);
  assert.equal(readState(old).sd.end, "finished", "an id-less record still runs its leg, by name");

  // (c) the id still resolves and its session name still matches, but the session was
  // CREATED AFTER THE ASK — the measured shape of a tmux server that restarted: it hands
  // `@N` out again, so the recorded `pi:@N` resolves cleanly at a different window, and no
  // name check can see it. `session_created` is the fact that moves, and it refuses.
  resetHome();
  rmSync(join(stateDir, "pane-seq"), { force: true });
  serve(EM);
  const moved = requestId((await pibar(["ask"])).stdout);
  assert.equal(String(readState(moved).parent.tmux_boot), "1700000000", "the ask records the epoch");
  const movedRan = await pibar(["run", moved],
    { env: { PIBAR_SM_CLOSE_S: "2", FAKE_NAME_GONE: "0", FAKE_TMUX_BOOT: "2" } });
  assert.equal(movedRan.status, 1, "an id whose session was recreated after the ask is no window");
  assert.match(readLog(moved), /the tmux server restarted/);
  assert.match(readLog(moved), /the window this request owns .* is gone or is not this request's/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "no engine verb ran for a window a restarted server re-handed");
  assert.doesNotMatch(callsText(), /-t pi:1/);
});

// ---------------------------------------------------------------- the kill -9

test("kill -9 mid-swap: the guard notices, EM comes back, the resume line prints", async () => {
  const gate = join(root, `gate-${tick}`);
  rmSync(gate, { force: true });

  const id = requestId((await pibar(["ask"])).stdout);
  // The run is frozen inside `splash-ctl up` — the exact moment the box has no
  // engine and the delegate leg has not started. The guard is submitted WITHOUT
  // the gate, so its own restore can proceed once it takes over.
  // A long lease on purpose: the takeover this case asserts is the DEAD PID,
  // not an expired lease, and the log line says which.
  const guard = spawnPibar(["guard", id], { env: { PIBAR_LEASE_S: "60", PIBAR_STARTUP_S: "30", PIBAR_GRACE_S: "120" } });
  const run = spawnPibar(["run", id], { env: { FAKE_UP_GATE: gate, PIBAR_LEASE_S: "60" } });

  await waitFor("the run to be blocked in `up` with EM already stopped",
    () => served() === "" && verbs().includes("up"));

  run.kill("SIGKILL");
  // The gate is never opened: the splash-ctl the killed conductor left behind
  // gives up on its own, so it cannot race the guard's own restore.
  await waitFor("the guard to take over",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("guard: takeover"), 30000);
  await waitFor("the guard to finish the exit rule", () => phaseIs(id, "failed"), 30000);

  const log = readLog(id);
  assert.equal(served(), EM, "the box ends with EM serving the main leg");
  assert.match(log, /guard: takeover — conductor pid \d+ is gone/);
  assert.match(log, /ACCEPT  leg=EM .*restored/);
  assert.match(log, /RESUME  pi --session sess-parent-1/);
  assert.equal(readState(id).phase, "failed");
  assert.match(readState(id).result.exit, /conductor pid \d+ is gone/);

  await waitFor("the guard to exit", () => guard.exitCode !== null, 15000);
  rmSync(gate, { force: true });
});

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

test("a settle below the RAM floor refuses the swap — no ED load, EM restored", async () => {
  // The settle answers a value, not a verdict (RG1): whatever stops climbing is taken. The
  // floor is the verdict, and a floor above any box is how a case plants a low settle without
  // a second fake `vm_stat` — the same comparison, the same code path, the honest direction.
  const id = requestId((await pibar(["ask"])).stdout);
  const ran = await pibar(["run", id], { env: { PIBAR_RAM_FLOOR_GB: "4096" } });
  assert.equal(ran.status, 1);
  const log = readLog(id);

  assert.match(log, /RAM settled at .* GB reclaimable/);
  assert.match(log, /RAM floor: .* needs 4096 GB — a second engine would be resident/);
  // The marker a successful ED load writes. Two shapes carry the words `ACCEPT leg=ED`: the
  // `ask` preview (`pid=? planned`) and the real acceptance from the run (`pid=<digits>`), and
  // only the second means the ED came up — an assertion on the run_cmd description could never
  // have failed (R1-F1), and an assertion on the bare phrase fails on the preview line instead
  // (measured: the refusal log carries the planned-acceptance line and nothing else).
  assert.doesNotMatch(log, /ACCEPT  leg=ED .*pid=\d+/,
    "the floor refused before the ED load was accepted by the engine");
  assert.match(log, /ACCEPT  leg=EM .*restored/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "the box ends on the main leg, not half-swapped");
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

test("a leg that never finishes: warn in-pane, kill the PANE, never the engine, then the exit rule", async () => {
  paneSeq("pi", "zsh", "pi"); // sticky after the close: the delegate keeps thinking
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_SD_WARN_S: "2" }) });
  assert.equal(ran.status, 1, "a leg that ate its budget is not a completed swap");
  const log = readLog(id);

  assert.match(log, /warned in-pane: \d+s left/);
  assert.match(callsText(), new RegExp(`display-message -t pi:@1 pibar: \\d+s left on this leg`));
  assert.match(callsText(), new RegExp(`kill-pane -t pi:@1`));
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);

  // stop EM, up ED, and then the exit rule's restart — nothing else touched the server.
  // The pane is what pibar kills; the engine is never in the pane.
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

test("a pane that will not die at the deadline is reported as LEFT RUNNING, not as gone", async () => {
  // The two facts the deadline branch can be reporting are opposite, and for most of this
  // branch's life one of them had no test at all: `FAKE_KILL_PANE_FAIL` existed in the fake
  // and no case set it (R3-F1). A pane that refuses to die is left running, with a delegate
  // in it, on an engine the operator has to come and stop.
  paneSeq("pi", "zsh", "pi"); // sticky after the close: alive and it will not be killed
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", FAKE_KILL_PANE_FAIL: "1", PIBAR_SD_WARN_S: "2" }),
  });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg whose pane would not die is still a leg that ate its budget");
  assert.match(callsText(), new RegExp(`kill-pane -t pi:@1`));
  assert.match(log, /the pane would not die — it is left running, and the engine is still untouched/);
  assert.ok(!/the pane is already gone/.test(log), "the window WAS there — the two facts are not interchangeable");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "the pane survives; the engine does not stay on the delegate weights");
});

test("a deadline that lands on a window the human already closed says the window is gone", async () => {
  // The other half of the same branch: the deadline fires on the ONE poll where the target
  // has just been seen missing, so `kill-pane` fails because there is nothing to kill — and
  // the line must not claim a pane is left running when the human closed it. Measured on
  // tmux 3.8 that failure is real (`can't find window`, exit 1) and kills nobody else's
  // pane, which is why the fake now fails a gone target on its own merits.
  // Timing is the shape of the case: 2 s polls against a 2 s budget, so poll 1 sees the
  // delegate alive and poll 2 is the one that is both gone and out of time.
  paneSeq("pi", "zsh", "pi", "gone");
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "2" }) });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg that ate its whole budget is failed, whatever closed the window");
  assert.match(log, /the pane is already gone — nothing to kill, and the engine is untouched/);
  assert.ok(!/the pane would not die/.test(log), "nothing was left running");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
});

test("the guard's backstop runs from the LEG's start, not from the guard's", async () => {
  // `request.deadline_s` is the budget the LEG was given, and the swap in front of it —
  // EM stop, RAM settle, ED load — is ~35 s of measured wall the leg never spent
  // (`docs/results.tsv` `swap_total_s`: 32.6-38.6 s). Off
  // the guard's own t0 the backstop lands BEFORE the deadline the leg is still working to
  // and cuts a healthy review off the front, which is the promise the record's deadline
  // field exists to keep.
  const id = requestId((await pibar(["ask", "--deadline", "4"])).stdout);
  const record = readState(id);
  record.phase = "running";
  // NESTED, because the record is: `state.py get sd.started_at` digs `sd` then
  // `started_at`, so a flat "sd.started_at" key here is a field the guard cannot see.
  record.sd = { ...(record.sd || {}), started_at: String(Math.floor(Date.now() / 1000) + 4) };
  writeState(id, record);

  const guard = spawnPibar(["guard", id], { env: { PIBAR_GRACE_S: "2", PIBAR_GUARD_POLL_S: "1" } });
  // Backstop = 4 (the leg's own) + 2 (the grace) = 6 s FROM THE LEG START, i.e. t0+10.
  // From the guard's start it would fire at t0+6, and this wait is what that defect
  // fails on: at 7.5 s a correct guard is still watching a leg with 0.5 s left.
  await new Promise((resolve) => setTimeout(resolve, 7500));
  assert.equal(readState(id).phase, "running",
    `the guard took over a leg still inside its own deadline plus grace\n${readLog(id)}`);

  await waitFor("the guard to take over once the LEG's budget is spent",
    () => readState(id).phase !== "running", 15000);
  await waitFor("the guard to exit", () => guard.exitCode !== null, 15000);
  assert.match(readLog(id), /guard: deadline \(6 s from the leg start\) reached/);
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
});

test("the leg's deadline is the REQUEST's: the profile declares it, the call may override it", async () => {
  // The bound is declared on the request, like the attempt bound: `run`'s leg timer and
  // the guard's backstop read the SAME field, so a guard can never overtake a leg that
  // is still inside the deadline it was given.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).request.deadline_s, 9000,
    "the reviewer profile's deadlineMs is the leg's budget");

  resetHome();
  serve(EM);
  const over = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  assert.equal(readState(over).request.deadline_s, 300, "the call may override the profile");

  resetHome();
  serve(EM);
  const worker = requestId((await pibar(["ask", "--role", "worker"])).stdout);
  assert.equal(readState(worker).request.deadline_s, 60, "each role brings its own budget");

  // The guard's backstop is that number plus its grace, off the record — not its own env.
  resetHome();
  serve(EM);
  const askedAgain = requestId((await pibar(["ask"])).stdout);
  const guard = await pibar(["guard", askedAgain], {
    env: { PIBAR_DEADLINE_S: "5", PIBAR_GRACE_S: "900" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 9900s from the leg start; from here until it has one\)/);
});

test("only the reviewer may go forward, and an unconfigured role is refused before anything stops", async () => {
  const worker = await pibar(["ask", "--role", "worker", "--mode", "forward"]);
  assert.equal(worker.status, 2, worker.stdout + worker.stderr);
  assert.match(worker.stderr, /only the reviewer may go forward/);

  const ghost = await pibar(["ask", "--role", "ghost"]);
  assert.equal(ghost.status, 8, ghost.stdout + ghost.stderr);
  assert.match(ghost.stdout, /PRECHECK FAIL  profile\.py: no profile for role 'ghost'/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "a refused ask issues no MUTATING engine verb — EM is still standing");
  assert.equal(served(), EM);
});

test("the leg's record names the window, the launch line, and how the pane ended", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const state = readState(id);

  assert.equal(String(state.sd.window), `@1`);
  assert.equal(state.sd.target, `pi:@1`);
  assert.equal(state.sd.end, "finished");
  assert.match(state.sd.launch, /^env PIBAR_RESULT=.* --no-extensions/);
  assert.match(state.sd.log, new RegExp(`${id}\\.sd\.log$`), "the pane is logged to a file the operator can tail");
  assert.equal(state.result.path, join(home, "result", `${id}.md`));

  // WHAT IS TYPED IS A PATH, NOT THE COMMAND. A pane's pty drops the tail of a single typed
  // line past about a kilobyte (measured on this box: 1020 lands, 1070 does not), and a dropped
  // tail is a leg that never starts while the pane looks merely slow — r-2026-11-30-134243 at
  // 1044 bytes. The record keeps the FULL command; the typing keeps the margin.
  const typed = readLog(id).split("\n").find((line) => line.includes("send-keys") && line.includes(" -l ")) || "";
  assert.ok(typed.includes("-l sh"), `the pane was not typed a script path:\n${typed}`);
  assert.ok(typed.includes(join(home, "launch", `${id}.sh`)),
    `the typed line does not name the launch script:\n${typed}`);
  assert.ok(!typed.includes("--provider"), "the whole command is still being typed into the pane");
  assert.ok(typed.length < 512, `the typed line is ${typed.length} bytes; the cliff is ~1024`);

  const script = readFileSync(join(home, "launch", `${id}.sh`), "utf8");
  assert.match(script, /^#!\/bin\/sh/, "the launch file is not a script");
  assert.match(script, new RegExp(`^exec env PIBAR_RESULT=`, "m"), "the script does not exec the leg command");
  assert.match(script, /--provider Splash --model unsloth\/Qwen3\.8-27B-GGUF/,
    "the script lost the leg's surface");
  assert.match(state.sd.launch, /--append-system-prompt/, "the record no longer carries the full command");
});

test("a leg that never starts says so and quotes what the pane printed", async () => {
  // The failure this file could not see for a month: the line was typed, the shell never ran
  // it, and the log said only `never_started` — the reason was a half-line sitting at a prompt
  // in a window nobody was watching.
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("zsh", "zsh", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_SD_START_S: "2" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /end=never_started/);
  assert.match(log, /the leg never started: the pane is a shell/);
  // The pane log exists (pipe-pane ran) and its content is quoted into the run log, so the
  // operator reads the reason without opening a window that may already be closed.
  assert.match(log, /last the pane printed \([^)]*\.sd\.log\): pane output/);
});

// THE PANE'S ENVIRONMENT AND ITS LOG FILE, both proven by what lands on disk.
//
// The pane's shell is the TMUX SERVER's child, and a server started by launchd hands it no
// TMPDIR, so every scrap of environment a leg needs has to ride on the launch line — and the
// proof is what the leg's own process was given, not what the log claims was typed. The
// reviewer of r-2026-11-30-120632 spent a turn discovering it had no scratch directory
// ("TMPDIR might not be set in this shell").

test("the leg's process has a TMPDIR even when the conductor's environment has none", async () => {
  // The suite's env carries no TMPDIR at all, which is the pane's situation exactly: the
  // conductor resolves one where a real answer exists, and the fake `pi` reports what the
  // child was actually handed.
  const envFile = join(stateDir, "pi-env");
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ FAKE_PI_ENV: envFile }) })).status, 0);

  assert.match(readState(id).sd.launch, /TMPDIR=/, "the launch line carries no TMPDIR at all");
  const given = readFileSync(envFile, "utf8").trim();
  assert.ok(/^TMPDIR=\S/.test(given), `the leg's process got no TMPDIR: ${given}`);
});

test("an operator's TMPDIR is the one the leg gets", async () => {
  const scratch = join(root, `tmp-${(tick += 1)}`);
  mkdirSync(scratch);
  const envFile = join(stateDir, "pi-env-asked");
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id],
    { env: sdEnv({ FAKE_PI_ENV: envFile, TMPDIR: scratch }) })).status, 0);
  assert.ok(readFileSync(envFile, "utf8").split("\n").includes(`TMPDIR=${scratch}`),
    `the conductor overrode the operator's scratch directory: ${readFileSync(envFile, "utf8")}`);
});

test("the pane log lands at the path the record names, when that path has a space in it", async () => {
  // `pipe-pane` hands its command to `sh -c`, so the pane-log path is parsed TWICE: once by the
  // `eval` that runs the conductor's command string, once by tmux's own shell. On the box the
  // home is `~/Library/Application Support/pibar`, and the second parse cut it at the space — a
  // month of pane logs appended to `~/Library/Application` while `pibar status` printed the
  // real name, and `|| true` swallowed the only evidence.
  resetHome();
  const spaced = join(root, "home with space");
  for (const d of ["state", "log", "result"]) mkdirSync(join(spaced, d), { recursive: true });
  const id = requestId((await pibar(["ask"], { env: { PIBAR_HOME: spaced } })).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ PIBAR_HOME: spaced }) })).status, 0);

  const paneLog = join(spaced, "result", `${id}.sd.log`);
  assert.ok(existsSync(paneLog), `no pane log at ${paneLog}`);
  assert.match(readFileSync(paneLog, "utf8"), /pane output/);
  assert.equal(existsSync(join(root, "home")), false,
    "the piped command was re-parsed and the log landed at the truncated path");
});

// --------------------------------------------------------- the handoff boundary

// The boundary is `run` asking the FROZEN linter about the file the leg will read, before
// the first engine verb, and T4b.3b put a waiver in front of it: `ask --no-measure` records
// `request.no_measure=1` on the request, and `run` waives the boundary check for THAT
// request — for the emptiness, and for nothing else. `measure.py waived` decides, reading
// the checker's own reasons, and these four cases are the two directions of that ruling
// plus the two ways it must not leak.

/** A repo under review with NO gate of its own: nothing for the ladder to inherit, so the
 *  boundary is the only thing standing between an empty §4 and a leg. */
function gatelessRepo() {
  const dir = join(root, `repo-${(tick += 1)}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Fixture\n\nNo gate here.\n");
  // A commit, because §0's `scope:` is the repo's HEAD and the linter refuses an empty one.
  // GATELESS is still the point of the fixture: no `.gate`, so the ladder answers nothing.
  return initRepo(dir);
}

/** A handoff whose §4 is empty and whose §0 has no `gate:` — the artifact the waiver is
 *  for. `cwd: .` and `scope: [HEAD]` keep the checker out of git and out of the fixture's
 *  directory, so the ONLY reasons are the emptiness and the missing key; `extra` adds a
 *  fault the waiver is not allowed to reach. */
function emptyHandoffFile(extra = "") {
  const file = join(root, `handoff-${(tick += 1)}.md`);
  writeFileSync(file, `---
id: r-boundary
role: reviewer
engine: ED/Splash:8100
parent_session: sess-parent-1
cwd: .
scope: [HEAD]
deadline_s: 60
---

## 1. TASK

Review the conductor in the repo named in the front matter.${extra ? ` ${extra}` : ""}

## 2. REASONING

- One implementation per rule, and the drift is invisible until one side decides differently.

## 3. JOB

- Read the boundary against the pins.

## 4. STATE

## 5. RULINGS

- A hand-typed §4 stays refused.

## 6. NEXT

1. Fix every finding and re-run the gate named in §3.
`);
  return file;
}

const swapVerbs = () => verbs().filter((v) => ["up", "stop", "restart"].includes(v));

test("ask --no-measure records the waiver on the request, and §4 is previewed by the ladder", async () => {
  // Two halves of one ruling: the waiver is a FACT ON THE REQUEST rather than a flag the
  // operator re-types at every verb, and the §4 the dry run promises comes from the SAME
  // resolver the pen calls — so a preview cannot advertise a §4 the writer would refuse.
  const repo = gatelessRepo();
  writeFileSync(join(repo, ".gate"), "npm test\n");

  const dry = await pibar(["ask", "--dry-run", "--repo", repo]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(readLog(requestId(dry.stdout), true),
               /§4\s+rung: inherited — §4 will carry `- inherited: \.gate`/);

  const asked = await pibar(["ask", "--repo", repo, "--no-measure"]);
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(readState(requestId(asked.stdout)).request.no_measure, 1,
               "the waiver is not on the record, so nothing downstream can honour it");

  // And a request that waived nothing carries no waiver: the boundary's branch opens on the
  // RECORD, not on a flag some other verb remembered.
  resetHome();
  const plain = await pibar(["ask", "--repo", repo]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(readState(requestId(plain.stdout)).request.no_measure, undefined,
               "a waiver nobody asked for is not assumed");
});

test("run waives an empty §4 for the request that carries the waiver, and says so", async () => {
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /WAIVED  §4 empty by request \(request\.no_measure=1\)/, log);
  // The waived reasons are printed rather than swallowed: a reader has to be able to see
  // WHAT was let past, or the log says "ok" about a handoff that is not ok.
  assert.match(log, /~ §4 STATE \(line \d+\) is empty/, log);
  assert.doesNotMatch(log, /REFUSED  the handoff/, log);
  assert.deepEqual(swapVerbs(), ["stop", "up", "stop", "up"],
                   "the leg ran — the boundary let the request through");
  assert.equal(readState(id).phase, "done");
});

test("an empty §4 with no recorded waiver is refused at the boundary", async () => {
  // The same file, the same repo, one flag missing: the waiver is on the record or the
  // check stands, and this is the case that says a hole did not open.
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /REFUSED  the handoff fails the shape check: /);
  assert.deepEqual(swapVerbs(), [], "no engine verb runs behind a refused handoff");
  assert.equal(readState(id).phase, "failed");
});

test("run refuses a handoff the waiver does not cover, before any engine verb", async () => {
  // Emptiness is detected SEPARATELY from broken: the §4 here is empty and so is waivable,
  // and §1 carries a number with no command beside it, which is not. The waiver covers the
  // first and refuses on the second — a waiver that swallowed the whole check would send a
  // broken brief to a leg with the engine already stopped, and afterwards the emptiness and
  // the breakage are indistinguishable in the log.
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile("Twelve findings, 12 unmeasured.")]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /REFUSED  the handoff fails the shape check, and the request's --no-measure does not cover it/, log);
  assert.match(log, /number with no command/, log);
  assert.doesNotMatch(log, /WAIVED/, log);
  assert.deepEqual(swapVerbs(), [],
                   "the boundary is before the first verb: a refusal costs a minute, not a swap");
  assert.equal(readState(id).phase, "failed");
});

// ---------------------------------------------------------------- the exit rule

test("restore from a box left on the delegate weights uses restart, not up", async () => {
  serve(ED);
  const id = requestId((await pibar(["ask"])).stdout);
  // `ask` refuses to swap away from a wrong-model EM, so pin the state by hand:
  writeState(id, {
    phase: "ed_ready", phase_at: 0, history: [], lease: {}, timing: {}, log: "",
    request: { id, role: "reviewer", repo: REPO, deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: EM }, ed: { provider: "Splash", port: port, model: ED } },
  });

  const r = await pibar(["restore"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(verbs().includes("restart"),
    "`up` no-ops on a ready server: printing 'restoring EM' over a 27B would be a lie");
  assert.equal(served(), EM);
  assert.match(readLog(id), /ACCEPT  leg=EM .*restored/);
});

test("restore reads the recorded EM back, not the session default", async () => {
  // A record whose main leg is not the session's — the box whose EM is not the
  // session's declaration, which is exactly what a submitter that named one leaves
  // behind. A launchd one-shot inherits none of that shell's environment, so the
  // restore has to come off the record or it brings the box back on the wrong weights.
  const RECORDED_EM = "unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_XL";
  // Ask for the request id, then pin the state by hand: `ask` refuses to swap
  // away from a wrong-model EM, so a record whose EM is anything but the session's
  // declaration is written, not asked for.
  const id = requestId((await pibar(["ask"])).stdout);
  serve("");
  writeState(id, {
    phase: "ed_ready", phase_at: 0, history: [], lease: {}, timing: {}, log: "",
    request: { id, role: "reviewer", repo: REPO, deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: RECORDED_EM },
              ed: { provider: "Splash", port: port, model: ED } },
  });

  const r = await pibar(["restore"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(callsText(), new RegExp(`cmd=up port=${port} MODEL=${re(RECORDED_EM)} `),
    "the restore must start the recorded main leg, not the box default");
  assert.equal(served(), RECORDED_EM, "the box ends on the recorded main leg");
  assert.match(readLog(id), /ACCEPT  leg=EM .*restored/);
});

test("EM1.d: a restart round driven off the session-driven EM shells the session family's ctl", async () => {
  // The pair of pins this case carries, both from the session's own declaration and
  // nothing else: the record pins the family the ask resolved (engine.em.family=strata),
  // and the verbs shell $CTL/strata-ctl — no splash-ctl anywhere in the round, the same
  // rule the EM1.c test pins for the model. The fake strata-ctl records its argv under
  // its own prefix, so the log is read by shape, not by the cmd= prefix the splash twin uses.
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  const edModel = "qwen3.8-27b-unsloth-ud-q6_k_xl";
  // The per-test declaration: the Strata row on the suite's own socket, with the engine's
  // own model so the record pins a port whose id it really serves. The shared fixture's
  // Strata row points at :8080, which this box does not own.
  const modelsFile = join(root, "strata-models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const asked = await pibar(["ask", "--mode", "forward"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_MODEL: edModel,
  }});
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const rec = readState(id);
  assert.equal(rec.engine.em.provider, "Strata", "the record pins the session's provider");
  assert.equal(rec.engine.em.family, "strata", "the record pins the family the ask resolved");
  assert.equal(rec.engine.em.model, sessionEM, "the record pins the port's answer");
  const ran = await pibar(["run", id], { env: { PIBAR_ED_MODEL: edModel } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const text = callsText();
  assert.equal(text.includes("splash-ctl"), false,
    `no verb shelled the splash ctl — the family table did not move:\n${text}`);
  assert.match(text, /strata-ctl key \--show /,
    `the EM key came through strata-ctl:\n${text}`);
  assert.match(text, /strata-ctl stop /, "the restart leg stopped EM through strata-ctl");
  assert.match(text, /strata-ctl up /, "the restore started EM through strata-ctl");
  assert.equal(served(), sessionEM, "the box ends on the session's EM");
});

test("EM1.e: a cacheless EM is refused `--mode return`, naming the forward arm", async () => {
  // R3: the cache decides the arms. A tier-1 EM (Strata) declares no cache that
  // survives the swap, so `return` — which resumes the SM session on that cache —
  // is refused here, before the record exists and before any probe. Forward is the
  // arm this EM offers.
  const modelsFile = join(root, "strata-models.json");
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const r = await pibar(["ask", "--mode", "return"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_MODEL: "qwen3.8-27b-unsloth-ud-q6_k_xl",
  }});
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /tier 1/);
  assert.match(r.stderr, /no cache that survives the swap/);
  assert.match(r.stderr, /--mode forward/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(callsText().trim(), "", "a refused ask asked no engine verb");
});

test("EM1.e: a cacheless EM's none leg is refused `--mode return` too — forward or none, not the cache arm", async () => {
  // The none transition drives no verb and leaves EM standing, but the mode is the
  // same question everywhere: return needs a cache that survives the swap, and a
  // cacheless EM offers forward-only. The none leg is not an exception.
  const modelsFile = join(root, "strata-models.json");
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
      Splash2: {
        baseUrl: "http://10.0.0.2:8100/v1",
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show 8100",
        models: [{ id: "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL", reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const r = await pibar(["ask", "--mode", "return", "--ed-provider", "Splash2"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_MODEL: "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL",
  }});
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no cache that survives the swap/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
});

test("EM1.d: a tier-0 EM is refused at ask for a verb-needing transition, naming `stop`", async () => {
  // The fixture declares OMLX at tier 0 — readable, no ctl verbs. A restart leg on that
  // EM is refused here, before the record exists: the pair derives `restart`, and the
  // tier says what this box can do with the pair (engines.md — the transition is derived
  // from the declarations, and an EM pibar cannot stop is refused naming `stop`).
  const r = await pibar(["ask"], { env: {
    PI_PROVIDER: "OMLX",
    PI_MODEL: "Qwen3.8-27B-oQ6e-fp16-mtp",
  }});
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /tier 0/);
  assert.match(r.stderr, /stop/);
  assert.match(r.stderr, /OMLX/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(callsText().trim(), "", "a refused ask asked no engine verb");
});

test("SPLASH_CMD is exported for a splash EM, from the record's pin", async () => {
  // The job's SPLASH_CMD contract is splash-only: job_path_from_state reads engine.bin
  // from the record and exports it ONLY when the family is splash — a non-splash family's
  // ctl resolves no bare binary, so it gets no export (bin/pibar job_path_from_state).
  // Asserted on the ctl's recorded env, not on the shell: every EM-side ctl call that
  // recorded its env must see the record's own pin.
  const asked = await pibar(["ask"], { env: { SPLASH_CMD: "" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const bin = readState(id).engine.bin;
  assert.ok(bin, "the splash record pins engine.bin");
  const ran = await pibar(["run", id], { env: { SPLASH_CMD: "" } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const texts = [...callsText().matchAll(/cmd=\w+ port=\d+ .* SPLASH_CMD=([^\s]+)/g)].map((m) => m[1]);
  assert.ok(texts.length > 0, `no EM-side ctl recorded its env:\n${callsText()}`);
  assert.ok(texts.every((v) => v === bin),
    `every EM-side ctl saw the record's pin: ${texts.join(", ")}`);
});

test("SPLASH_CMD is NOT exported for a non-splash family", async () => {
  // The other half of the contract: a family whose ctl resolves no bare binary carries no
  // export — the record pins no engine.bin for it, so nothing is exported.
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  const edModel = "qwen3.8-27b-unsloth-ud-q6_k_xl";
  const modelsFile = join(root, "strata-models-env.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const asked = await pibar(["ask", "--mode", "forward"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_MODEL: edModel,
    SPLASH_CMD: "",
  }});
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.bin, "", "a non-splash record pins no engine.bin");
  const ran = await pibar(["run", id], { env: { SPLASH_CMD: "" } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const texts = [...callsText().matchAll(/strata-env SPLASH_CMD=([^\s]*)/g)].map((m) => m[1]);
  assert.ok(texts.length > 0, `strata-ctl was never asked:\n${callsText()}`);
  assert.ok(texts.every((v) => v === ""),
    `nothing exported SPLASH_CMD into strata-ctl: ${texts.join(", ")}`);
});

test("EM1.c: a box whose EM differs from every constant, asked with no env override, pins the record and restores that id", async () => {
  // The session declares an EM that is neither the old Flash-Next default nor the
  // built-in delegate model — the box whose EM is not a constant. Nothing in the
  // environment overrides it: the session is the only EM source.
  const sessionEM = "unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_XL";
  serve(sessionEM);
  const asked = await pibar(["ask"], { env: { PI_MODEL: sessionEM } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.model, sessionEM,
    "the record pins the port's answer, never a default");
  assert.equal(readState(id).engine.em.provider, "Splash", "the record pins the session's provider");
  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(callsText(), new RegExp(`cmd=(up|restart) port=${port} MODEL=${re(sessionEM)} `),
    "the EM-restore boots the recorded id, not a default");
  assert.equal(served(), sessionEM, "the box ends on the session's EM");
});

test("ask refuses a session with no provider — before anything is written", async () => {
  const r = await pibar(["ask"], { env: { PI_PROVIDER: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /declares no provider/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(swapVerbs(), [], "a refused ask asked no engine verb");
});

test("ask refuses a session with no EM model — before anything is written", async () => {
  const r = await pibar(["ask"], { env: { PI_MODEL: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /declares no EM model/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(swapVerbs(), [], "a refused ask asked no engine verb");
});

test("run refuses a hand-edited record naming an EM the declaration does not declare", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.provider = "Nope";
  writeState(id, state);
  const r = await pibar(["run", id]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /not drivable/);
  // SU3 changed this row. The exit rule used to PROBE EM, fail to (the provider is
  // unkeyable), and re-assert its stand with a no-op `up` — but a port that could not be
  // read is not a port proven empty, and `up` is the verb that replaces whatever is standing
  // there. A read that could not be made resolves no verb, so the exit rule now says it
  // cannot ask and issues NOTHING. Nothing was stopped either: the run refused before its
  // first verb, so the box keeps whatever engine it had.
  assert.deepEqual(swapVerbs(), [],
    "an unreadable port was `up`-ed anyway — a read that could not be made resolves no verb");
  assert.match(r.stdout + r.stderr, /could not ask/,
                "the exit rule did not say that the port was unreadable");
});

test("run refuses when no record or session names an EM — no engine verb runs", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.provider = "";
  state.engine.em.model = "";
  writeState(id, state);
  const r = await pibar(["run", id], { env: { PI_PROVIDER: "", PI_MODEL: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /no EM/);
  assert.deepEqual(swapVerbs(), [], "a refused run stopped no engine");
});

test("doctor finds the stalled request and --fix brings EM back", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  writeState(id, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: EM }, ed: {} },
  });
  serve("");

  const seen = await pibar(["doctor"]);
  assert.equal(seen.status, 0, seen.stderr);
  assert.match(seen.stdout, new RegExp(`STALLED  ${id}`));

  const fixed = await pibar(["doctor", "--fix"]);
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.equal(served(), EM);
  assert.equal(readState(id).phase, "failed");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});

test("doctor --fix per record: an earlier record's model never leaks into the next", async () => {
  // The reader writes the EM/ED globals and keeps the earlier value when a field
  // is empty — so without a per-iteration reset, the second stale record's
  // restore would treat the first one's recorded leg as its own.
  const OTHER_EM = "unsloth/Other-Q4_K_XL:q4";
  const idA = "r-2026-01-01-000001";
  const idB = "r-2026-01-01-000002";
  writeState(idA, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idA, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: OTHER_EM }, ed: {} },
  });
  writeState(idB, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idB, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: "" }, ed: {} },
  });
  serve("");

  const fixed = await pibar(["doctor", "--fix"], { brief: false });
  assert.equal(fixed.status, 0, fixed.stderr);
  // The first record fixes against its own record; the second record's restore
  // must read the ENV DEFAULT, not the first record's model. With the default
  // kept, an engine standing on the first record's weights is neither the
  // default nor the delegate leg, so the honest answer is NOT MINE TO STOP.
  const logB = readLog(idB);
  assert.match(logB, /NOT MINE TO STOP/,
    "the empty-field record must not restore the earlier record's model");
  assert.doesNotMatch(logB, /already up on the main leg/,
    "the leak printed the earlier record's model as its own main leg");
});

test("doctor --fix per record: an earlier record's socket never leaks into the next", async () => {
  // The socket travels in the record (EM1.e): the restore must read the record's own
  // socket. A reset that restores the models but not the socket leaves the second
  // record's restore aimed at the first record's host and port — a stale pin that
  // speaks for a machine the second record never named. The env default must win.
  const idA = "r-2026-01-01-000005";
  const idB = "r-2026-01-01-000006";
  writeState(idA, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idA, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", host: "127.0.0.1", port: String(port + 42), model: EM }, ed: {} },
  });
  writeState(idB, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idB, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", model: EM }, ed: {} },
  });
  serve(EM);

  const fixed = await pibar(["doctor", "--fix"], { brief: false });
  assert.equal(fixed.status, 0, fixed.stderr);
  // Record B carries no socket: the env default must win, the fake engine is reachable
  // on it, and EM stands — instead of the earlier record's host and port, which is
  // unreachable (nothing listens on the closed port).
  const logB = readLog(idB);
  assert.match(logB, /already up on the main leg/,
    "the empty-socket record probed the earlier record's socket instead of the env default");
});

// ---------------------------------------------------------------- preconditions

test("pre-flight refuses before touching anything, and says why", async () => {
  const cases = [
    { name: "engine down", env: {}, seed: () => serve(""), code: 3, why: /no engine answers/ },
    { name: "EM on the wrong weights", env: {}, seed: () => serve(ED), code: 3, why: /not the main leg/ },
    { name: "engine busy", env: {}, seed: () => writeFileSync(join(stateDir, "busy"), "1"), code: 4, why: /not idle/ },
    { name: "another live session", env: { FAKE_PI_PIDS: "4242 5150" }, seed: () => {}, code: 5, why: /exactly one live pi session/ },
  ];
  for (const row of cases) {
    row.seed();
    const r = await pibar(["ask"], { env: row.env });
    assert.equal(r.status, row.code, `${row.name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, row.why, row.name);
    assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
      `${row.name}: a refused ask must not have stopped anything`);
    assert.deepEqual(readdirSync(join(home, "state")), [], `${row.name}: a refused ask writes no state`);
    rmSync(join(stateDir, "busy"), { force: true });
    serve(EM);
  }
});

test("a live unrelated port does not refuse the leg — the box gates read the needs, not the bystanders", async () => {
  // The bystander refusal (a swap over OTHER_PORTS) was inverted: a restart leg was
  // refused because an engine that owns none of the leg's ports was resident, even when
  // EM and ED both fit the box. The gates now read what the leg needs — EM live and
  // serving the main leg, one session, the engine idle — and a port the leg does not own
  // is never a refusal. The fake lsof reports 8080 as listening; the ask must pass.
  const asked = await pibar(["ask"], { env: { FAKE_BYSTANDERS: "8080" } });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.match(readLog(id), /PRECHECK  ok/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "the ask itself must not have touched an engine — the swap runs detached");
});

test("the sampling knobs a stray shell left behind never reach the server", async () => {
  const stray = { TEMPERATURE: "0.9", TOP_P: "0.8", TOP_K: "40", SEED: "7", CTX: "128K" };
  const id = requestId((await pibar(["ask"], { env: stray })).stdout);
  assert.equal((await pibar(["run", id], { env: stray })).status, 0);

  const ups = callsText().split("\n").filter((line) => line.startsWith("cmd=up"));
  assert.ok(ups.length >= 2, "expected both legs to be started");
  for (const line of ups) {
    for (const knob of ["TEMPERATURE", "TOP_P", "TOP_K", "SEED", "CTX"]) {
      assert.match(line, new RegExp(`${knob}=( |$)`), `a stray ${knob} reached the shared settings: ${line}`);
    }
  }
  assert.match(ups.join("\n"), new RegExp(`cmd=up port=${port} MODEL=${ED}`));
  assert.match(ups.join("\n"), new RegExp(`cmd=up port=${port} MODEL=${EM}`));
});

// ------------------------------------------------- one swap in flight, enforced

test("a second ask is refused while a swap is in flight or left stalled", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const again = await pibar(["ask"]);
  assert.equal(again.status, 7, again.stdout);
  assert.match(again.stdout, /a swap is already in flight/);
  assert.match(again.stdout, new RegExp(id));
  assert.match(again.stdout, /pibar doctor --fix/);

  // A dry run stays available while a swap is in flight, and the exemption is narrow: it takes
  // no lease and submits no job, so it cannot put a second conductor on the engine. It is not
  // exempt from `hold`, which refuses it like every other verb — it runs the gate and writes.
  const dry = await pibar(["ask", "--dry-run"]);
  assert.equal(dry.status, 0, dry.stderr);
  // The preview line is what the user reads to plan the resume: one session id, not
  // the same id twice from a `${x:+…}${x:-…}` pair.
  assert.match(dry.stdout, /RESUME  pi --session sess-parent-1 /);
});

// The preview is the operator's escape hatch, and `pi --continue` opens the most recent
// session FOR THE CURRENT DIRECTORY (docs/sessions.md). A preview naming `--repo` — the
// repo under review, the normal case — sends them to some other session's history while
// the SM's own sits unresumed. It names the cwd of the session that dies instead.
test("the ask preview names the SM's cwd, not the repo under review", async () => {
  const smCwd = join(root, `sm-cwd-${tick}`);
  mkdirSync(smCwd, { recursive: true });
  const dry = await pibar(["ask", "--dry-run", "--repo", REPO], { cwd: smCwd });
  assert.equal(dry.status, 0, dry.stderr);
  // The shell's `$PWD` is the physical path; on macOS the tmpdir arrives through the
  // `/var` -> `/private/var` symlink, so compare against the resolved path.
  const named = (dry.stdout.match(/RESUME  pi --session \S+ \'Read the delegate RESULT …\'   # [^#]+# cwd=(\S+)/) ?? [])[1];
  assert.equal(named, realpathSync(smCwd), `preview must name the SM cwd, not ${REPO}\n${dry.stdout}`);
});

test("a conductor whose lease is taken mid-flight stops touching the engine", async () => {
  const gate = join(root, `gate-stolen-${tick}`);
  rmSync(gate, { force: true });
  const id = requestId((await pibar(["ask"])).stdout);
  const run = spawnPibar(["run", id], { env: { FAKE_UP_GATE: gate, PIBAR_LEASE_S: "60" } });
  await waitFor("the run to be blocked in `up`", () => served() === "" && verbs().includes("up"));

  // What a guard takeover does to the state file, done by hand so the case is
  // about the CONDUCTOR's side of the race and not about the guard's polling.
  const stateFile = join(home, "state", `${id}.json`);
  const stolen = spawnSync(process.env.PY || "python3",
    [join(REPO, "lib", "state.py"), "lease", stateFile, "guard/999999", "60", "--force"],
    { encoding: "utf8" });
  assert.equal(stolen.status, 0, stolen.stderr);
  writeFileSync(gate, "open");
  await waitFor("the conductor to exit", () => run.exitCode !== null, 20000);

  const log = readLog(id);
  assert.match(log, /lease held by guard\/999999 — standing down/);
  assert.match(log, /lease belongs to guard\/999999 — standing down, not touching engines/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), ["stop", "up"],
    "after the lease is gone the conductor must not stop the engine the guard restored");
  assert.notEqual(readState(id).phase, "done", "a stolen swap does not get to record itself as finished");
  rmSync(gate, { force: true });
});

test("a live conductor frozen with no load in progress is a wedge, and the grace is the one it declared", async () => {
  const gate = join(root, `gate-wedge-${tick}`);
  rmSync(gate, { force: true });
  const id = requestId((await pibar(["ask"])).stdout);
  const guard = spawnPibar(["guard", id], {
    env: { PIBAR_LEASE_S: "2", PIBAR_WEDGE_S: "30", PIBAR_STARTUP_S: "30", PIBAR_GRACE_S: "120" },
  });
  // Frozen inside `up` with the port refusing to say `loading`: pid alive, lease
  // expired, nothing coming up. The guard's own knob is 30 s; the conductor declares
  // 3, and the takeover must follow the declaration.
  const run = spawnPibar(["run", id], {
    env: { FAKE_UP_GATE: gate, FAKE_NO_LOADING_MARK: "1", PIBAR_LEASE_S: "2", PIBAR_UNATTENDED_S: "3" },
  });

  await waitFor("the guard to start the grace clock",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("wedged, grace 3s"), 20000);
  const early = readLog(id);
  assert.match(early, /engine says 'down'/, "the guard consulted the launcher, not just the clock");
  assert.ok(!early.includes("guard: takeover"), "an expired lease alone must not put a second writer on the engine");

  await waitFor("the guard to take over after the grace",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("held no lease for 3s"), 20000);
  await waitFor("the guard to finish the exit rule", () => phaseIs(id, "failed"), 30000);
  assert.equal(served(), EM, "the box ends on the main leg even when the conductor was only slow");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
  writeFileSync(gate, "open");
  if (run.exitCode === null) run.kill("SIGKILL");
  if (guard.exitCode === null) guard.kill("SIGKILL");
  rmSync(gate, { force: true });
});

test("a load in progress is evidence, not a wedge: the guard holds off while the engine says loading", async () => {
  const gate = join(root, `gate-loading-${tick}`);
  rmSync(gate, { force: true });
  const id = requestId((await pibar(["ask"])).stdout);
  // Same lease, same grace as the wedge case — the only difference is what the
  // launcher says about the port. Without the evidence rule the guard takes over
  // about 4 s in, mid-load, and puts a second `up` on the port.
  const guard = spawnPibar(["guard", id], {
    env: { PIBAR_WEDGE_S: "2", PIBAR_STARTUP_S: "30", PIBAR_GRACE_S: "120", PIBAR_GUARD_POLL_S: "1" },
  });
  const run = spawnPibar(["run", id], {
    env: { FAKE_UP_GATE: gate, PIBAR_LEASE_S: "2", PIBAR_UNATTENDED_S: "2" },
  });

  await waitFor("the guard to see the load",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("engine is LOADING"), 20000);
  // Wait well past the grace: the clock must never have started.
  await new Promise((r) => setTimeout(r, 3500));
  const mid = readLog(id);
  assert.ok(!mid.includes("guard: takeover"), "a loading engine must not be called wedged");
  assert.ok(!mid.includes("wedged, grace"), "the grace clock must not run while the engine is loading");

  writeFileSync(gate, "open");
  await waitFor("the swap to finish", () => phaseIs(id, "done"), 30000);
  await waitFor("the guard to stand down", () => guard.exitCode !== null, 20000);
  assert.equal(run.exitCode, 0);
  assert.equal(served(), EM);
  assert.match(readLog(id), /guard: phase=done is terminal, the exit rule already ran — standing down/);
  if (run.exitCode === null) run.kill("SIGKILL");
  if (guard.exitCode === null) guard.kill("SIGKILL");
  rmSync(gate, { force: true });
});

test("the resume line never comes out blank, and restore does not rewrite history", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // A record with NO parent session, which is what an `ask` from a plain shell used to leave
  // behind. Since c2b-ii such a CALL is refused — the handoff's §0 names the session that
  // asked, and the case below pins that refusal — so the shape reaches `run` from an older
  // record or a hand-edited one, and the resume line is `run`'s answer to the RECORD: with no
  // session id it is `pi --continue`, and it never comes out blank.
  const base = join(home, "state", `${id}.json`);
  const rec = JSON.parse(readFileSync(base, "utf8"));
  rec.parent.session_id = "";
  writeFileSync(base, JSON.stringify(rec));
  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(readLog(id), /RESUME  pi --continue/);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --continue/);

  // A finished request is history. `restore` may bring the engine up, but it does
  // not get to relabel a completed swap, add a row to the measurement, or type a
  // second resume line into the pane — round 5 planted exactly that and this case
  // passed, so all three are asserted here, not just the phase.
  const typedBefore = (callsText().match(/send-keys/g) ?? []).length;
  const rows = () => (existsSync(join(home, "timings.tsv"))
    ? readFileSync(join(home, "timings.tsv"), "utf8").split("\n").filter((r) => r.includes(id))
    : []);
  assert.equal(readState(id).phase, "done");
  assert.equal(rows().length, 1, "the swap itself wrote exactly one row");
  assert.match(rows()[0], /\tswap complete/,
    "the row carries the exit reason — it was blank while the row was written before the field");
  assert.equal((await pibar(["restore"])).status, 0);
  assert.equal(readState(id).phase, "done");
  assert.match(readLog(id), /already reads done|already terminal/);
  assert.equal((callsText().match(/send-keys/g) ?? []).length, typedBefore,
    "a restore that restored nothing must not type into the shell again");
  assert.equal(rows().length, 1, "no timing row for an exit rule that changed nothing");
  assert.match(readState(id).result.exit, /^swap complete/, "the record is history");
  assert.match(readLog(id), /already typed at \d+ — showing it, not typing it twice/);
});

test("ask needs the session that is asking, and `--session` is the answer for a script", async () => {
  // §0's `parent_session` is a protocol key and the linter refuses a handoff without it, so
  // the verb that COMPOSES the handoff needs to know who asked. PI_SESSION_ID carries it
  // inside pi; `--session` is the answer when the caller is a script, and the refusal names
  // the key rather than blaming the body — because the body is fine and the record is not.
  const noSession = await pibar(["ask"], { env: { PI_SESSION_ID: "" } });
  assert.equal(noSession.status, 1, `${noSession.stdout}${noSession.stderr}`);
  assert.match(noSession.stdout, /parent_session/);
  assert.deepEqual(readdirSync(join(home, "state")), [],
                   "a handoff with no parent session was written and recorded anyway");

  resetHome();
  const scripted = await pibar(["ask", "--session", "sess-script-1"], { env: { PI_SESSION_ID: "" } });
  assert.equal(scripted.status, 0, `${scripted.stdout}${scripted.stderr}`);
  const id = requestId(scripted.stdout);
  assert.equal(readState(id).parent.session_id, "sess-script-1");
  assert.match(readFileSync(readState(id).request.handoff_file, "utf8"),
               /^parent_session: sess-script-1$/m, "§0 does not name the session that asked");
});

// ------------------------------------------- the invariant the guard leans on

test("no lease always means a terminal phase, and a finished swap gets one exit rule", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const stateFile = join(home, "state", `${id}.json`);
  // A guard that would take over the moment the lease frees: STARTUP_S is what the
  // empty-holder branch waits on, so with it at 1 s this is the worst case.
  const guard = spawnPibar(["guard", id], { env: { PIBAR_STARTUP_S: "1", PIBAR_GUARD_POLL_S: "1" } });
  const run = spawnPibar(["run", id]);

  // Sample the two fields the guard reads, far faster than it can poll. The
  // invariant is "no lease => the request is terminal": the old ordering released
  // the lease a couple of python startups before committing the phase, and a reader
  // in that window saw a free lease on a live request.
  const violations = [];
  let sampling = true;
  const sampler = (async () => {
    let started = false;
    try {
      while (sampling) {
        // Sample the reader the guard uses, not the files behind it: the lease and the
        // phase are different files now, and the invariant is about what ONE snapshot can
        // answer. `state.py snapshot` reads the lease BEFORE the phase, which is what
        // keeps "no lease => terminal" true across the two files.
        const snap = spawnSync(PY, [STATE_PY, "snapshot", stateFile], { encoding: "utf8" }).stdout;
        const fields = snap.replace(/\n$/, "").split("\x1f");
        if (fields.length === 5) {
          const [ph, holder, , , term] = fields;
          if (holder.startsWith("run/")) started = true;
          if (started && term !== "1" && holder === "") violations.push(`${ph} with no lease holder`);
        }
        await new Promise((r) => setTimeout(r, 3));
      }
    } finally { sampling = false; }
  })();

  let code = null, stoodDown = false;
  try {
    await waitFor("the conductor to finish", () => run.exitCode !== null, 30000);
    code = run.exitCode;
    await waitFor("the guard to stand down", () => guard.exitCode !== null, 20000);
    stoodDown = true;
  } finally {
    sampling = false;
    await sampler;
    // A run left alive would keep driving the SHARED fake engine into the next case.
    if (run.exitCode === null) run.kill("SIGKILL");
    if (guard.exitCode === null) guard.kill("SIGKILL");
  }
  assert.equal(code, 0);
  assert.ok(stoodDown);

  assert.deepEqual(violations.slice(0, 3), [],
    `${violations.length} samples caught a free lease on a non-terminal request`);
  const log = readLog(id);
  assert.match(log, /guard: phase=done is terminal, the exit rule already ran — standing down/);
  assert.doesNotMatch(log, /guard: takeover/);
  // `ask` previews the line in the same log, so count the ones the two processes emit.
  assert.equal((log.match(/\[run\]  RESUME  pi --session/g) ?? []).length, 1);
  assert.equal((log.match(/\[guard\]  RESUME/g) ?? []).length, 0,
    "the resume line is typed once — twice would concatenate into one broken command");
  const rows = (existsSync(join(home, "timings.tsv"))
    ? readFileSync(join(home, "timings.tsv"), "utf8") : "").split("\n").filter((r) => r.includes(id));
  assert.equal(rows.length, 1, `one timing row for $id, got ${rows.length}`);
});

test("the snapshot reads the lease before the facts: the invariant IS the read order", () => {
  // "No lease => terminal" is not a property of the files, it is a property of the ORDER
  // the reader reads them in: the exit rule writes the terminal phase and only then
  // releases, so a reader that found an empty lease must have looked after the release,
  // hence after the phase. Swap the two reads and the invariant is gone while every other
  // case in this file still passes — so the order is pinned directly, not sampled.
  const f = join(home, "state", "read-order.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  const probe = spawnSync(PY, ["-c", `
import sys
sys.dont_write_bytecode = True  # the suite must not leave bytecode in the repo
sys.path.insert(0, sys.argv[1])
import state
seen = []
facts, lease = state.read_facts, state.lease_load
state.read_facts = lambda p: (seen.append("facts"), facts(p))[1]
state.lease_load = lambda p, b: (seen.append("lease"), lease(p, b))[1]
state.view(sys.argv[2])
print(",".join(seen))
`, join(REPO, "lib"), f], { encoding: "utf8" });
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(probe.stdout.trim(), "lease,facts",
    "the lease first, then the phase: the other order answers \"no lease, still running\" " +
    `across the two files (got ${probe.stdout.trim()})`);
});

test("a run that cannot take the lease writes nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const stateFile = join(home, "state", `${id}.json`);
  const held = spawnSync(process.env.PY || "python3",
    [join(REPO, "lib", "state.py"), "lease", stateFile, "doctor/4242", "120"], { encoding: "utf8" });
  assert.equal(held.status, 0, held.stderr);

  const res = await pibar(["run", id]);
  assert.equal(res.status, 7, res.stdout + res.stderr);
  const log = readLog(id);
  assert.match(log, /REFUSED  state\.py: lease is held by doctor\/4242/);
  assert.match(log, /nothing was touched/);
  assert.equal(readState(id).phase, "requested", "the phase is not clobbered before the stand-down");
  // The pre-flight already probed ps/lsof/tmux, so assert on what must NOT appear:
  // no engine verb and no typed command.
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
  assert.doesNotMatch(callsText(), /send-keys/);
});

// ------------------------------------------------ the refusals in state.py
//
// PB5 moved the enforcement from "a lock is held while one process overwrites the
// record" to "a writer may write only the fields it owns". Both are refusals, so they
// are pinned in one place: the phase and lease refusals the new layout keeps, and the
// ownership refusal the new layout adds.

const stateRun = (args) => spawnSync(PY, [STATE_PY, ...args], { encoding: "utf8" });
const stateField = (f, key) => stateRun(["get", f, key]).stdout.replace(/\n$/, "");

test("state.py refuses to rewrite a terminal phase and to steal a live lease", () => {
  const f = join(home, "state", "unit.json");

  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["phase", f, "done", "--as", "exit"]).status, 0);
  const rewrite = stateRun(["phase", f, "failed", "--as", "exit"]);
  assert.equal(rewrite.status, 4, rewrite.stdout + rewrite.stderr);
  assert.match(rewrite.stderr, /already done/);
  assert.equal(stateField(f, "phase"), "done", "the refusal does not write");
  assert.equal(stateRun(["phase", f, "done", "--as", "exit"]).status, 0,
    "the same terminal phase is idempotent");

  assert.equal(stateRun(["lease", f, "run/111", "120"]).status, 0);
  const steal = stateRun(["lease", f, "guard/222", "120"]);
  assert.equal(steal.status, 3, steal.stdout + steal.stderr);
  assert.equal(stateField(f, "lease.holder"), "run/111", "a refused take writes no lease");
  assert.equal(stateRun(["lease", f, "guard/222", "120", "--force"]).status, 0,
    "a proven takeover still works");
  assert.equal(stateRun(["renew", f, "run/111", "60"]).status, 3,
    "the conductor whose lease was taken cannot renew it back");

  // The snapshot is the single read the guard decides from: all five fields, one call.
  const snap = stateRun(["snapshot", f]);
  assert.equal(snap.status, 0, snap.stderr);
  const fields = snap.stdout.replace(/\n$/, "").split("\x1f");
  assert.equal(fields.length, 5, JSON.stringify(fields));
  assert.deepEqual(fields.slice(0, 2), ["done", "guard/222"]);
  assert.match(fields[2], /^\d+$/, "expires_at is a number, not a blank");
  assert.equal(fields[3], "", "unattended_max_s is empty until the conductor declares it");
  assert.equal(fields[4], "1", "`done` is terminal, and the reader does not keep the enum");
});

test("one field, one writer: a write names who is writing, and the record refuses the rest", () => {
  // The partition is only real if it REFUSES. `run` writing `run.pid` is the design;
  // `guard` writing `run.pid` is PB3 one field later, and the only thing between the two
  // is this check. A field nobody owns is refused for the same reason: a field the
  // record gains has to name its ONE writer here, where a second one would be visible,
  // instead of turning up in a shell script with a swap in flight.
  const f = join(home, "state", "owners.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);

  assert.equal(stateRun(["set", f, "--as", "run", "run.pid=111", "timing.em_stop_s=1.5"]).status, 0);
  assert.equal(stateRun(["set", f, "--as", "guard", "guard.pid=222"]).status, 0);
  assert.equal(stateField(f, "run.pid"), "111");
  assert.equal(stateField(f, "guard.pid"), "222");

  const cross = stateRun(["set", f, "--as", "guard", "run.pid=222"]);
  assert.equal(cross.status, 2, cross.stdout + cross.stderr);
  assert.match(cross.stderr, /belongs to 'run', not 'guard'/);
  assert.equal(JSON.parse(readFileSync(f, "utf8")).run, undefined,
    "the refused write appended nothing — the base is still the only copy on disk");

  // A field nobody owns is still refused. The base is `ask`'s, so a one-shot that could
  // rewrite the parent it was launched from is a fork pointed at nothing.
  const unowned = stateRun(["set", f, "--as", "run", "parent.session_id=forged"]);
  assert.equal(unowned.status, 2, unowned.stderr);
  assert.match(unowned.stderr, /no writer owns parent\.session_id/);

  // T3: `run` owns the RESULT columns because the DELEGATE WRITES THE FILE and `run`
  // writes the RECORD — and the most specific owner still wins inside the subtree, or
  // the fork could overwrite the reason the box exited.
  assert.equal(stateRun(["set", f, "--as", "run", "result.verdict=VERDICT: safe",
    "result.mode=forward", "sd.window=pibar-r-1"]).status, 0);
  const crossed = stateRun(["set", f, "--as", "run", "result.exit=swap complete"]);
  assert.equal(crossed.status, 2, crossed.stderr);
  assert.match(crossed.stderr, /belongs to 'exit', not 'run'/);

  for (const derived of ["pids", "history", "phase", "lease.holder", "result.attempts"]) {
    const r = stateRun(["set", f, "--as", "run", `${derived}=1`]);
    assert.equal(r.status, 2, `${derived}: ${r.stderr}`);
    assert.match(r.stderr, /is derived/, `${derived} is read off the logs, never written`);
  }

  const anonymous = stateRun(["set", f, "run.pid=3"]);
  assert.equal(anonymous.status, 2, anonymous.stderr);
  assert.match(anonymous.stderr, /names its writer/);

  // An owned NAME is one field, not a subtree: `log` is a scalar, and accepting `log.x`
  // would have `set_dotted` replace that scalar with a dict the readers never asked for.
  const child = stateRun(["set", f, "--as", "run", "log.x=1"]);
  assert.equal(child.status, 2, child.stderr);
  assert.match(child.stderr, /no writer owns log\.x/);

  // The restore bound is the exit rule's to spend: a `run` or `guard` that spent an
  // attempt by mistake would silently shorten how many times the box may be recovered.
  assert.equal(stateRun(["attempt", f, "--as", "run"]).status, 2, "run may not spend it");
  assert.equal(stateRun(["attempt", f, "--as", "guard"]).status, 2, "guard may not spend it");
  assert.equal(stateRun(["attempt", f, "--as", "exit"]).stdout.trim(), "1", "exit may");

  // A phase is a field like any other: the machine is `run`'s, a terminal phase is
  // earned by the exit rule whoever holds the pen for it.
  assert.equal(stateRun(["phase", f, "em_stopped", "--as", "run"]).status, 0);
  const wrongHand = stateRun(["phase", f, "failed", "--as", "run"]);
  assert.equal(wrongHand.status, 2, wrongHand.stderr);
  assert.match(wrongHand.stderr, /written by 'exit', not 'run'/);
});

test("the record is partitioned, not locked: there is no writer lock left to grow back", () => {
  // PB5's whole claim is that the lock is GONE because there is nothing left to
  // read-modify-write. Every other case in this file would still pass if someone put an
  // flock back around the writes — the layout would be silently optional again, and with
  // it the rule that a field has exactly one writer. So the absence is what is pinned.
  const src = readFileSync(STATE_PY, "utf8");
  assert.doesNotMatch(src, /^import fcntl/m, "a lock in state.py means a shared mutable " +
    "field came back with it: PB5 deleted the mechanism that made one survivable");
  assert.doesNotMatch(src, /fcntl\.flock|os\.lockf|def lock_write/, "no lock, no lock helper");
  assert.match(src, /O_APPEND/, "the facts are appended, never rewritten");
  assert.match(src, /O_EXCL/, "the base record and an untaken lease are created exclusively");
});

test("a fact names its writer whether or not the writer remembered to, and no stamp erases another", () => {
  // PB3's property, made structural. It used to be a list a writer had to remember to
  // append to (`--add pids=$$`, in the SAME write as its scalar, because the gap between
  // two writes was the window again). Now the append carries the pid: a command cannot
  // stamp a field and forget to stamp itself, and a second guard cannot stamp the first
  // one out of the record because the logs are append-only and both lines are there.
  const f = join(home, "state", "pids-unit.json");
  const pidsOf = (file) => stateRun(["pids", file]).stdout.split("\n").filter(Boolean).map(Number);

  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.deepEqual(pidsOf(f), [], "a read is not a writer: `new` names no process");
  assert.equal(stateRun(["set", f, "--as", "guard", "--pid", "111", "guard.pid=111"]).status, 0);
  assert.deepEqual(pidsOf(f), [111], "one writer process, one name");

  assert.equal(stateRun(["set", f, "--as", "guard", "--pid", "222", "guard.pid=222"]).status, 0);
  assert.deepEqual(pidsOf(f), [111, 222],
    "the second guard's stamp did not unname the first — the log is not last-writer-wins — " +
    "and it named itself");
  assert.equal(stateField(f, "guard.pid"), "222",
    "the scalar still answers who is running NOW, last writer wins");

  assert.equal(stateRun(["phase", f, "em_stopped", "--as", "run", "--pid", "333"]).status, 0);
  assert.deepEqual(pidsOf(f), [111, 222, 333],
    "a phase transition is a fact, so its writer is named by it");

  // The stamp is not a flag the writer has to remember to pass. `--pid` says WHOSE pid
  // (the conductor's, when the writer is its child); with no `--pid` the append names the
  // process that made it, so an anonymous fact is not a thing that can happen.
  assert.equal(stateRun(["set", f, "--as", "run", "timing.em_stop_s=1.5"]).status, 0);
  assert.equal(pidsOf(f).length, 4, "a fact written with no --pid still names its writer");
  assert.equal(stateRun(["set", f, "--as", "run", "--pid", "not-a-pid", "timing.x=1"]).status, 2,
    "a stamp that names no process is refused, not stored");
  // SU11 R1-F1: the cold-start leg's second settle writes `timing.em_settle_s` — the run
  // writer owns it. A field absent from WRITERS exits 2 on EVERY successful cold-start leg,
  // which is why the pin names the field and not just the shape.
  assert.equal(stateRun(["set", f, "--as", "run", "timing.em_settle_s=2.5"]).status, 0,
    "timing.em_settle_s must be in the run writer's tuple (SU11 R1-F1) — without it every cold-start leg errors");

  // A record an older pibar wrote is one file with everything in it, and the prune's
  // liveness question still has to be answered from that alone.
  const old = join(home, "state", "pids-legacy.json");
  assert.equal(stateRun(["new", old]).status, 0);
  assert.equal(stateRun(["new", old]).status, 2, "`new` still refuses to clobber a record");
  writeFileSync(old, JSON.stringify({
    phase: "done", pids: [777], lease: { holder: "run/555", released_by: 444 },
    run: { pid: 333 }, guard: { pid: "abc" },
  }));
  assert.deepEqual(pidsOf(old), [777, 555, 444, 333],
    "the stored list and the legacy scalars are all read, the `run/` prefix is stripped, " +
    "and junk (`abc`) names no process");
});

test("two writers on one request: both writes land and neither dies", async () => {
  // The root cause PB5 removes. `run`'s lease take and a guard's startup stamp were two
  // read-modify-writes of the SAME file, and 150 rounds of exactly this pair on the
  // shipped code lost 12 lease takes, lost 3 guard stamps, and killed 11 of 300 writer
  // processes on `os.replace` (the tmp name was fixed, so the first rename moved it out
  // from under the second). A lost lease take is the harm: the guard then reads
  // "conductor never took the lease", force-takes it, and puts a SECOND writer on the
  // engine, which is the one thing this machine forbids.
  //
  // They are not the same file now: the lease is a file claimed by atomic create, the
  // stamp is one line appended to the guard's own log. The loop is kept at 40 rounds and
  // the claims are the same three, because the point was never that they interleave
  // nicely — it is that neither write can be lost and no writer dies.
  const f = join(home, "state", "race.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  const write = (args) => new Promise((done) => {
    const c = spawn(PY, [STATE_PY, ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (chunk) => { err += chunk; });
    c.on("close", (status) => done({ status, err, pid: c.pid }));
  });

  const stampers = [];
  for (let i = 0; i < 40; i += 1) {
    // `run`'s lease take against a guard's startup stamp, launched together.
    const [a, b] = await Promise.all([
      write(["lease", f, `run/${i}`, "60", "--force"]),
      write(["set", f, "--as", "guard", "guard.pid=" + i]),
    ]);
    assert.equal(a.status, 0, `round ${i}, the lease take died: ${a.err}`);
    assert.equal(b.status, 0, `round ${i}, the guard stamp died: ${b.err}`);
    assert.equal(stateField(f, "lease.holder"), `run/${i}`, `round ${i}: the lease take was overwritten`);
    assert.equal(stateField(f, "guard.pid"), String(i), `round ${i}: the guard stamp was overwritten`);
    stampers.push(b.pid);
  }

  // And every one of those 40 processes is still named: a stamp that accumulated into a
  // list could be trimmed, and one that a later writer overwrote is gone — this is the
  // read the prune makes its kill decision from.
  const named = new Set(stateRun(["pids", f]).stdout.split("\n").filter(Boolean).map(Number));
  for (const pid of stampers) {
    assert.ok(named.has(pid), `the guard that stamped round ${pid} is named nowhere`);
  }
});

test("a record is created by compare-and-create: two concurrent `new` on one id, one wins", async () => {
  // Request ids are per-second (`r-YYYY-MM-DD-HHMMSS`), so two `ask` runs in the same
  // second both see "no file", and the later one used to replace the first request's
  // record with its own: a swap in flight whose record belongs to someone else. The
  // writer lock used to be what made the check atomic; now the check IS the create
  // (`O_EXCL`), so this case pins the syscall rather than the lock around it.
  for (let i = 0; i < 15; i += 1) {
    const f = join(home, "state", `create-${i}.json`);
    const [a, b] = await Promise.all([
      new Promise((done) => {
        const c = spawn(PY, [STATE_PY, "new", f], { stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        c.stderr.on("data", (chunk) => { err += chunk; });
        c.on("close", (status) => done({ status, err }));
      }),
      new Promise((done) => {
        const c = spawn(PY, [STATE_PY, "new", f], { stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        c.stderr.on("data", (chunk) => { err += chunk; });
        c.on("close", (status) => done({ status, err }));
      }),
    ]);
    const refused = [a, b].filter((r) => r.status !== 0);
    assert.equal(refused.length, 1,
      `round ${i}: both creators wrote the record (${a.status}, ${b.status}) — the check is not atomic`);
    assert.match(refused[0].err, /refusing to overwrite/, `round ${i}: ${refused[0].err}`);
    assert.ok(JSON.parse(readFileSync(f, "utf8")).phase, `round ${i}: the winner wrote no record`);
  }
});

test("the lease has one holder per round: a takeover is voted, not renamed", async () => {
  // A rename is atomic but NOT exclusive, so a takeover built on rename alone lets every
  // taker believe it won — and two processes that both hold the lease are two processes
  // swapping one engine, which is the failure the lease exists to prevent. So a takeover
  // is a compare-and-swap: the candidate is linked into a slot named for the exact bytes
  // it replaces (`link` is exclusive), and a taker that observed bytes which are already
  // gone is refused.
  const f = join(home, "state", "takeover.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["lease", f, "run/1", "60"]).status, 0);

  // The tiebreak, decided without a stopwatch: two takes of the SAME observed lease. The
  // first is the round; the second votes on bytes that no longer exist and must lose.
  const cas = spawnSync(PY, ["-c", `
import json, sys
sys.dont_write_bytecode = True  # the suite must not leave bytecode in the repo
sys.path.insert(0, sys.argv[1])
import state
path = sys.argv[2]
_, raw = state.lease_load(path, {})
assert raw is not None, "a takeover votes on the lease file's bytes"
won = state.lease_cas(path, raw, {"holder": "guard/1", "taken_at": 1, "expires_at": 9e9})
lost = state.lease_cas(path, raw, {"holder": "guard/2", "taken_at": 1, "expires_at": 9e9})
print(json.dumps([won, lost, state.lease_load(path, {})[0]["holder"]]))
`, join(REPO, "lib"), f], { encoding: "utf8" });
  assert.equal(cas.status, 0, cas.stderr);
  assert.deepEqual(JSON.parse(cas.stdout), [true, false, "guard/1"],
    `one observed lease, one winner: ${cas.stdout}${cas.stderr}`);

  // Under real racing the record still answers exactly one holder, and no half-finished
  // round is left lying around to be mistaken for a live one. (Who gets refused is a
  // matter of timing; that the refused are refused LOUDLY is pinned above.)
  const race = (args) => new Promise((done) => {
    const c = spawn(PY, [STATE_PY, ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (chunk) => { err += chunk; });
    c.on("close", (status) => done({ status, err }));
  });
  const takers = await Promise.all(
    [0, 1, 2, 3, 4, 5].map((i) => race(["lease", f, `guard/${i}`, "60", "--force"])));
  assert.ok(takers.some((t) => t.status === 0), "somebody won the round");
  assert.match(stateField(f, "lease.holder"), /^guard\/\d+$/, "one holder, and it is a taker");
  assert.deepEqual(readdirSync(join(home, "state")).filter((n) => n.includes(".vote.")), [],
    "a spent vote slot must not outlive its round — a reader cannot tell it from a live one");
});

// A round is a slot, and a slot belongs to whoever linked it. R1-F1 was a loser unlinking
// the slot it collided with, which deletes the WINNER's in-flight round too: the winner's
// rename then finds no slot, and a round with exactly one winner ends with nobody holding
// the lease and the guard walking away from the engine. The other half is the taker that
// crashed between the link and the rename — its slot is named for the bytes the lease
// still holds, so unless it is reaped every later takeover collides with a corpse.
//
// Both fixtures below plant a slot the way a taker leaves one (same slot name the product
// computes, same candidate content), because the case is about a slot that already exists.
const raceOf = (f, holder) => new Promise((done) => {
  const c = spawn(PY, [STATE_PY, "lease", f, holder, "60", "--force"],
    { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  c.stderr.on("data", (chunk) => { err += chunk; });
  c.on("close", (status) => done({ status, err }));
});
const plantSlot = (f, holder) => {
  const planted = spawnSync(PY, ["-c", `
import hashlib, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import state
path, holder = sys.argv[2], sys.argv[3]
_, raw = state.lease_load(path, {})
assert raw is not None, "a takeover votes on the lease file's bytes"
p = state.lease_file(path)
slot = p + ".vote." + hashlib.sha1(raw).hexdigest()[:16]
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=".cand", suffix=".tmp")
os.write(fd, (json.dumps({"holder": holder, "taken_at": 0, "expires_at": 99e9}) + chr(10)).encode())
os.close(fd)
os.link(tmp, slot)
os.unlink(tmp)
print(slot)
`, join(REPO, "lib"), f, holder], { encoding: "utf8" });
  assert.equal(planted.status, 0, planted.stderr);
  return planted.stdout.trim();
};

test("a takeover leaves a live round's slot standing, and reaps one whose taker is gone", async () => {
  const f = join(home, "state", "slot.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["lease", f, "run/1", "60"]).status, 0);

  // The slot of a round that is still running: its taker is this very process.
  const live = plantSlot(f, `guard/${process.pid}`);
  const lost = stateRun(["lease", f, "guard/777", "60", "--force"]);
  assert.equal(lost.status, 3, `a collided round is refused, not fought: ${lost.stderr}`);
  assert.ok(existsSync(live), "the loser must not delete a round it does not own");
  assert.equal(stateField(f, "lease.holder"), "run/1", "and the lease is not the loser's to write");

  // That round is over (the slot is removed by hand here, which is exactly what a winner
  // does when it renames the slot into the lease). Now the same shape, but its taker died
  // between the link and the rename: nobody is coming to rename it in, so it must be
  // reaped or every later takeover of this lease collides with a corpse forever — the
  // guard does not retry a force-take, so a wedge there is a box left unserved.
  rmSync(live, { force: true });
  const dead = await deadPid();
  const corpse = plantSlot(f, `guard/${dead}`);
  const won = stateRun(["lease", f, "guard/777", "60", "--force"]);
  assert.equal(won.status, 0, `a dead taker must not wedge the takeover: ${won.stderr}`);
  assert.equal(stateField(f, "lease.holder"), "guard/777");
  assert.ok(!existsSync(corpse), "the reaped slot is gone, not renamed into the record");
  assert.deepEqual(readdirSync(join(home, "state")).filter((n) => n.includes(".vote.")), [],
    "and the round leaves nothing behind to be mistaken for a live one");
});

test("a corpse whose pid has been recycled is reaped by age, and a contested corpse has one winner", async () => {
  // Liveness alone cannot decide: a pid is RECYCLED, and a recycled pid makes a dead
  // taker's slot look like a round in flight — forever. The takeover path does not retry,
  // so "forever" there is the guard, `doctor --fix` and an operator's `pibar restore` all
  // refused on the same file, over an engine that stays stopped. Age bounds it.
  const f = join(home, "state", "recycled.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["lease", f, "run/1", "60"]).status, 0);

  // A slot naming THIS live process, but old: the pid it names is alive, the round is not.
  const slot = plantSlot(f, `guard/${process.pid}`);
  assert.equal(stateRun(["lease", f, "guard/777", "60", "--force"]).status, 3,
    "a fresh slot naming a live process is somebody's round");
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(slot, old, old);
  assert.equal(stateRun(["lease", f, "guard/777", "60", "--force"]).status, 0,
    "the same slot, aged past the round's lifetime, is a corpse and gets reaped");
  assert.equal(stateField(f, "lease.holder"), "guard/777");

  // Reaping must not be a free-for-all: two takers that `unlink` then `link` can each
  // delete the other's fresh slot, which is the two-winners bug back in through the back
  // door. So a corpse is CLAIMED by renaming it to a unique name, and the round is decided
  // by the exclusive link plus the byte re-check — decided PER OBSERVED LEASE, which is
  // what "one winner" means here: a taker that starts after the winner has already renamed
  // its slot in is looking at different bytes and force-taking those is a legitimate
  // takeover, not a lost round. So the claim is pinned on one observed lease, in one
  // process, with no stopwatch in it.
  const onCorpse = spawnSync(PY, ["-c", `
import hashlib, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import state
path, holder = sys.argv[2], sys.argv[3]
_, raw = state.lease_load(path, {})
p = state.lease_file(path)
slot = p + ".vote." + hashlib.sha1(raw).hexdigest()[:16]
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=".cand", suffix=".tmp")
os.write(fd, (json.dumps({"holder": holder, "taken_at": 0, "expires_at": 99e9}) + chr(10)).encode())
os.close(fd)
os.link(tmp, slot)
os.unlink(tmp)
a = state.lease_cas(path, raw, {"holder": "guard/a", "taken_at": 1, "expires_at": 9e9})
b = state.lease_cas(path, raw, {"holder": "guard/b", "taken_at": 1, "expires_at": 9e9})
print(json.dumps([a, b, state.lease_load(path, {})[0]["holder"], sorted(
    n for n in os.listdir(os.path.dirname(p)) if ".vote." in n)]))
`, join(REPO, "lib"), f, `guard/${await deadPid()}`], { encoding: "utf8" });
  assert.equal(onCorpse.status, 0, onCorpse.stderr);
  const [wonA, wonB, holder, leftovers] = JSON.parse(onCorpse.stdout);
  assert.deepEqual([wonA, wonB], [true, false],
    `one observed lease, one winner, corpse or no corpse: ${onCorpse.stdout}`);
  assert.equal(holder, "guard/a", "and the lease says who");
  assert.deepEqual(leftovers, [], "no claim left behind to be read as a live round");

  // Under real racing the record still answers one holder and leaves nothing standing.
  assert.equal(stateRun(["lease", f, "run/2", "60", "--force"]).status, 0);
  const corpse = plantSlot(f, `guard/${await deadPid()}`);
  const takers = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => raceOf(f, `guard/${i}`)));
  assert.ok(takers.some((t) => t.status === 0), "somebody won a round");
  assert.match(stateField(f, "lease.holder"), /^guard\/\d+$/, "one holder, and it is a taker");
  assert.ok(!existsSync(corpse), "the claimed corpse is unlinked by whoever claimed it");
  assert.deepEqual(readdirSync(join(home, "state")).filter((n) => n.includes(".vote.")), [],
    "and no claim is left to be read as a live round");
});

test("two exit rules that disagree leave `done`: the claim that gets checked, not trusted", () => {
  // The terminal check is a check-then-append, so two exit rules CAN both commit a phase:
  // the run finishes a slow EM restore while the guard's deadline — or a `doctor --fix` —
  // takes the lease over and commits its own. The flock used to make the second one die.
  // The read decides now, and it decides by what a wrong answer costs: `done` is the only
  // terminal phase a live observer re-checks (the guard verifies the port on `done` and
  // stands down on `failed`), so `done` must win in BOTH orders. Keep `failed` and the
  // guard walks away from a port nobody looked at; keep `done` and a box that is actually
  // down gets restored by that same verify.
  const bothWays = (order) => {
    const f = join(home, "state", `terminal-${order.join("-")}.json`);
    assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
    const appended = spawnSync(PY, ["-c", `
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import state
for phase in sys.argv[2].split(","):
    state.append_fact(sys.argv[3], "phase", {"phase": phase}, pid=111)
`, join(REPO, "lib"), order.join(","), f], { encoding: "utf8" });
    assert.equal(appended.status, 0, appended.stderr);
    return { phase: stateField(f, "phase"),
      terminal: stateRun(["snapshot", f]).stdout.replace(/\n$/, "").split("\x1f")[4],
      history: JSON.parse(stateField(f, "history")).map((h) => h.phase) };
  };

  assert.equal(bothWays(["done", "failed"]).phase, "done",
    "a late `failed` may not overwrite a `done` the box earned");
  assert.equal(bothWays(["failed", "done"]).phase, "done",
    "nor may an early one hide the restore that actually happened — same rule, other order");
  const raced = bothWays(["failed", "done", "em_starting"]);
  assert.equal(raced.phase, "done",
    "and a machine phase arriving after the `done` does not un-terminal the record");
  assert.equal(raced.terminal, "1", "and the record stays terminal, so the guard verifies");
  assert.deepEqual(raced.history, ["failed", "done", "em_starting"],
    "every transition is kept: the log says what each process tried, the phase says what won");

  // With no `done` in the argument, the first terminal is what the operator was told, and
  // a machine phase arriving afterwards does not un-terminal the request.
  assert.equal(bothWays(["failed", "abandoned"]).phase, "failed", "first wins when neither is `done`");
  assert.equal(bothWays(["abandoned", "done"]).phase, "done", "`done` beats `abandoned` too, both ways");
  assert.equal(bothWays(["done", "abandoned"]).phase, "done");
  assert.equal(bothWays(["running", "failed", "em_starting"]).phase, "failed",
    "a phase written after the terminal one is history, not truth");
});

test("a terminal phase of ANY name stands the guard down — the enum lives in state.py", async () => {
  // `abandoned` was added after the guard was written. A `done | failed)` list here would
  // have left the guard polling a request that had already given up — a job that will not
  // die, which is the failure this whole branch exists to remove.
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.phase = "abandoned";
  writeState(id, state);
  const r = await pibar(["guard", id]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /phase=abandoned is terminal, the exit rule already ran — standing down/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "standing down is not the same as taking over");
});

// --------------------------------------------------- the launchd incident, 2026-11-24
// The first live swap stopped EM, could not start anything, and then the guard kept
// killing the engine dykzei started by hand until he rebooted the box. Five defects,
// five cases: each one is the thing that would have made the incident impossible.

test("ask refuses when the engine binary is not on the PATH the job gets", async () => {
  const r = await pibar(["ask"], { env: { PATH: "/bin:/usr/bin:/usr/sbin:/sbin" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /no engine binary on the PATH the job gets/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "the refusal has to come BEFORE EM is stopped — that ordering is the whole incident");
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask writes no state");
});

test("the job spec is RunAtLoad with no KeepAlive, and carries the PATH", async () => {
  const r = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const dir = join(home, "launchd");
  for (const suffix of ["", ".guard"]) {
    const plist = readFileSync(join(dir, `com.dykzei.pibar.${id}${suffix}.plist`), "utf8");
    assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
    // `launchctl submit` is implicitly keep-alive: a job that EXITS 0 came back every
    // 10 s, and a guard that stands down by exiting 0 came back forever.
    assert.doesNotMatch(plist, /KeepAlive/, `${suffix}: KeepAlive is what respawned the guard`);
    // The engine `splash-ctl up` starts is a grandchild of this job — `nohup … &` ignores
    // SIGHUP but stays in the process group — and launchd's default false kills the group
    // when the job exits. The second live swap logged `restored` and lost the engine in
    // the same second; this key is why it no longer does.
    assert.match(plist, /<key>AbandonProcessGroup<\/key><true\/>/,
      `${suffix}: without it, the job exiting takes the engine down with it`);
    assert.match(plist, new RegExp(`<key>PATH</key><string>[^<]*${FAKE_BIN.replace(/[/]/g, "\\/")}`),
      "the job must inherit a PATH where `command -v splash` resolves");
    assert.match(plist, /<string>guard<\/string>|<string>run<\/string>/);
  }
});

test("a duplicate run on a finished request touches no engine verb", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  assert.equal(readState(id).phase, "done");
  const before = verbs().length;
  const r = await pibar(["run", id]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /already reads done — nothing to run, and no engine verb/);
  assert.equal(verbs().length, before,
    "a respawned conductor stopped EM as its first verb — that is how the box lost its engine");
});

test("the hold file makes every verb refuse and touch nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = verbs().length;
  writeFileSync(join(home, "hold"), "held by hand — the box is mine now\n");
  for (const args of [["run", id], ["guard", id], ["restore"], ["doctor", "--fix"]]) {
    const r = await pibar(args);
    assert.equal(r.status, 7, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /HELD/);
  }
  assert.equal(verbs().length, before, "held means the engine is not pibar's to touch");
  // The dry run is NOT exempt any more, and the reason is the measures: since T4b.3c3 a dry
  // run runs the repo's gate and writes a handoff, so it is a verb like every other one and
  // `hold` refuses it. "It touches nothing" was the premise of the old assertion, and the
  // premise is gone. The read-only answers are `status`, the logs, and the linter.
  const dry = await pibar(["ask", "--dry-run"]);
  assert.equal(dry.status, 7, "a dry run ran the gate and wrote a file while the box was held");
  assert.match(dry.stdout, /HELD/);
  assert.equal(verbs().length, before, "and it still did not touch the engine on the way out");
});

test("past the restore bound pibar gives up instead of looping", async () => {
  const id = requestId((await pibar(["ask"], { env: { PIBAR_ATTEMPTS: "1" } })).stdout);
  assert.equal((await pibar(["run", id], { env: { FAKE_UP_FAILS: "1" } })).status, 1);
  assert.equal(readState(id).phase, "failed");
  assert.match(readLog(id), /\[attempt 1\/1\]/);

  const before = verbs().length;
  const r = await pibar(["restore"]);
  assert.match(r.stdout, /GIVE UP  the restore bound \(1\) is spent/);
  assert.match(r.stdout, /pibar will not touch the/);
  assert.equal(verbs().length, before, "past the bound there are no more engine verbs, ever");
  assert.equal(readState(id).phase, "failed", "the give-up does not rewrite a terminal phase");
});

test("an engine on neither leg is not pibar's to stop", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  serve("someone/Else-GGUF:Q8_0"); // the operator started this by hand
  const before = verbs().length;
  const r = await pibar(["restore"]);
  assert.match(r.stdout, /NOT MINE TO STOP/);
  assert.deepEqual(verbs().slice(before).filter((v) => ["stop", "restart", "up"].includes(v)), [],
    "the restore path killed the operator's server in the incident; it may never again");
});

test("run re-checks the port before its first verb — a hand-started engine stays up", async () => {
  // The pre-flight runs in `ask`; the swap runs in a job. The gap is where the operator's
  // own server used to get stopped, because `stop EM` is the first verb a run issues.
  const id = requestId((await pibar(["ask"])).stdout);
  serve("someone/Else-GGUF:Q8_0");
  const r = await pibar(["run", id]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /NOT MINE TO STOP/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "it must stand down BEFORE the stop, not undo the stop afterwards");
  assert.equal(readState(id).phase, "failed", "the request is closed out, not left stalled");
});

// ------------------------------------------- the process-group incident, 2026-11-25
// The second live swap did everything right — stop, settle, ED up, dummy turn, ED down,
// EM up, resume line — and the engine died in the same second the job exited, because
// launchd killed the job's process group and `splash-ctl up` leaves the engine in it.
// The plist key is the fix; these two cases are the two observers that must not take a
// ready answer on faith.

test("an engine that answers ready and then dies is not `restored`", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  serve(""); // EM is down when the exit rule starts, so the restore really starts one
  const r = await pibar(["restore"], { env: { FAKE_DIES_AFTER_UP: "1" } });
  assert.match(r.stdout, /answered once and then stopped/);
  assert.doesNotMatch(r.stdout, /ACCEPT  leg=EM .*restored/,
    "`restored` printed over a dead port is the lie this case exists for");
  assert.match(r.stdout, /EM IS DOWN on/);
  assert.equal(readState(id).phase, "failed",
    "the record may not read better than the box does");
  // R1-F1: the exit code is part of the record too — a rule that could not leave EM
  // standing is not a success for whoever ran it.
  assert.equal(r.status, 1, `a failed restore must not exit 0:\n${r.stdout}${r.stderr}`);
});

test("a swap whose main leg dies after ready is recorded failed and exits non-zero", async () => {
  // The shape of the live incident end to end: the whole ladder runs, ED reviews, the
  // main leg comes back up — and then dies. Nothing may read `done`.
  const id = requestId((await pibar(["ask"])).stdout);
  const r = await pibar(["run", id], { env: { FAKE_DIES_AFTER_UP: "1" } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(readState(id).phase, "failed");
  const log = readLog(id);
  assert.match(log, /ACCEPT  leg=ED .*resolved after ready/, "the swap itself has to have really run");
  assert.match(log, /the record reads failed, and the box agrees/);
  assert.match(log, /swap complete \(SD .* RESULT .*\) \(EM not standing\)/);
  assert.doesNotMatch(log, /ACCEPT  leg=EM .*restored/);
});

test("the guard checks the port, not just the record, before standing down from `done`", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = verbs().length;

  const ok = await pibar(["guard", id]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /standing down \(EM verified on :\d+\)/);
  // The stand-down path above takes NO lease — it only looks at the port — so the lease is
  // not where a prune can find a running guard. It has to name itself in the record.
  const guarded = readState(id);
  assert.match(String(guarded.guard?.pid ?? ""), /^\d+$/,
    "the guard stamps its own pid at startup; a leaseless guard is invisible to a lease read");
  assert.notEqual(guarded.guard.pid, guarded.run?.pid,
    "guard.pid is the guard's own process, not the run conductor's copied over");
  assert.deepEqual(verbs().slice(before).filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "a verified stand-down issues no engine verb");

  // The launchd case: the record says `done`, and the engine went when the job exited.
  serve("");
  const r = await pibar(["guard", id]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /the record reads done and :\d+ is not serving the main leg/);
  assert.match(r.stdout, /ACCEPT  leg=EM .*restored/);
  assert.ok(verbs().slice(before).includes("up"), "the guard has to actually start EM again");
  assert.equal(readState(id).phase, "done",
    "a verify restores the box; it does not rewrite a finished request");

  // R2-noted: the verify's own FAILURE path. When the guard cannot bring EM back, the
  // exit code is the only thing the operator sees that is not a log line it already
  // scrolled past, so it has to say so.
  serve("");
  const bad = await pibar(["guard", id], { env: { FAKE_DIES_AFTER_UP: "1" } });
  assert.equal(bad.status, 1,
    `a verify that could not restore EM must not exit 0:\n${bad.stdout}${bad.stderr}`);
  assert.match(bad.stdout, /EM IS DOWN on/);
  assert.equal(readState(id).phase, "done",
    "even a failed verify leaves a finished request finished");
});

test("the record keeps naming the first process that ran under it, not only the last", async () => {
  // The write side of PB3. Every stamper appends to `pids` in the same write as its own
  // scalar, so a record after a swap and a post-run verify names BOTH of its processes
  // even though each scalar answers "who is it NOW" and holds exactly one answer.
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const conductor = readState(id).run.pid;
  // The leaseless stand-down path: this guard takes no lease, so before PB3 the only
  // place it was ever named was `guard.pid` — the field the next guard overwrites.
  assert.equal((await pibar(["guard", id])).status, 0);

  const state = readState(id);
  const named = (state.pids ?? []).map(Number);
  assert.ok(named.includes(Number(conductor)), `the run conductor is missing from ${JSON.stringify(state.pids)}`);
  assert.ok(named.includes(Number(state.guard.pid)), `the guard is missing from ${JSON.stringify(state.pids)}`);
  assert.notEqual(String(state.guard.pid), String(conductor),
    "two processes, two scalars — and the scalar that held the first is the one that got overwritten");
  assert.equal(new Set(named).size, named.length, "a pid is stamped once per process, not once per write");
});

// ------------------------------------------------------- the label teardown
// `run` used to boot out its OWN label as its last act. Booting a label out kills a
// RUNNING job and its process group, so the conductor killed itself on the live box and
// took the engine's group with it. Asking who boots whose job out needs the REAL submit
// path, so these cases bring their own launchctl (tests/fake-bin/launchctl): with
// PIBAR_SUBMIT=none, `job_remove` returns before it ever reaches launchd.

const bootouts = (text) =>
  [...text.matchAll(/cmd=launchctl-bootout arg=gui\/\d+\/(\S+)/g)].map((m) => m[1]);

// A pid that is certainly DEAD: a child that ran and was reaped. (A child nobody waited
// on stays a zombie, and `kill -0` answers "alive" for a zombie.)
async function deadPid() {
  const child = spawn("/usr/bin/true", [], { stdio: "ignore" });
  await new Promise((done) => child.once("exit", done));
  return child.pid;
}

test("a finished run boots out no label, and the next ask prunes the finished ones", async () => {
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  const label = `com.dykzei.pibar.${id}`;
  const esc = label.replace(/\./g, "\\.");

  // The seam is live before anything is asserted, and it names the SANDBOX plist: with a
  // submit that never happened, "no bootout happened" would be true of a run that never
  // got here — and PIBAR_LAUNCHCTL is what makes this case incapable of touching the
  // operator's real gui domain even if PATH resolves `launchctl` to the real client.
  const homeEsc = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(callsText(), new RegExp(`cmd=launchctl-bootstrap arg=gui/\\d+ arg=${homeEsc}/launchd/${esc}\\.plist`),
    "the case has to be on the real submit path, against the sandbox's own job spec");
  assert.deepEqual(bootouts(callsText()).filter((l) => l === label || l === `${label}.guard`).sort(),
    [label, `${label}.guard`],
    "ask pre-boots the labels it is about to submit; that is a dead registration, not the bug");

  const mark = callsText().length;
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);
  assert.deepEqual(bootouts(callsText().slice(mark)), [],
    "the run job booting out its own label is what killed the conductor and its group");

  // The next request sweeps the finished one's registrations away, so a swap does not
  // leave two jobs registered until someone thinks to run `doctor --clean`. Its own two
  // labels are pre-booted by `job_submit` on the way in, so they are filtered out: this
  // assertion is about the PREVIOUS request.
  const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
  const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const finished = bootouts(callsText().slice(mark)).filter((l) => !l.includes(requestId(second.stdout)));
  assert.deepEqual(finished.sort(), [label, `${label}.guard`],
    "a finished request's labels are pruned by the next ask");
});

test("a prune never boots a label whose lease is held by a live process", async () => {
  // The shape the phase-only rule gets wrong: the guard's post-run verify holds a FORCED
  // lease while it restores EM, and the phase never leaves `done`. Booting that label out
  // kills the guard and its process group — the engine it just brought back goes with it.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  const label = `com.dykzei.pibar.${id}`;
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);

  // A REAL lease file, not a lease patched into the base: the holder the prune has to
  // respect lives in `<id>.lease` now, and a case that only ever wrote the legacy shape
  // would leave the file path untested.
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    assert.equal(stateRun(["lease", join(home, "state", `${id}.json`),
      `guard/${child.pid}`, "60", "--force"]).status, 0);
    const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
    const mark = callsText().length;
    const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
    assert.equal(second.status, 0, second.stdout + second.stderr);
    const after = callsText().slice(mark);
    assert.match(after, /cmd=launchctl-list/, "the sweep really looked at the registrations");
    assert.deepEqual(bootouts(after).filter((l) => l === label || l === `${label}.guard`), [],
      "a terminal request with a LIVE lease holder is not a finished one");
  } finally {
    child.kill();
  }

});

// The prune sweep over a written state: patch the finished request's record into the
// shape the case is about, list its two labels as still registered, and hand back the
// next `ask` and the labels it booted out.
async function pruneSweep(id, patch) {
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const label = `com.dykzei.pibar.${id}`;
  writeState(id, await patch(readState(id)));
  const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
  const mark = callsText().length;
  const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const after = callsText().slice(mark);
  assert.match(after, /cmd=launchctl-list/, "the sweep really looked at the registrations");
  return { label, second, kept: bootouts(after).filter((l) => l === label || l === `${label}.guard`) };
}

test("a prune keeps a label whose record names a process that has not exited", async () => {
  // PB1: the lease is released BEFORE the process exits. `run` writes `done`, releases,
  // returns; the guard's verify releases and returns. In the milliseconds between, the
  // record reads terminal with `lease.holder` empty over a process still alive IN THE
  // JOB'S GROUP — so a holder-only liveness read calls it idle and the bootout kills the
  // group the engine sits in. The state shape is writable, so the case does not chase the
  // timing: it writes the shape and reads the prune. Each row names a process the record
  // has to be able to point at once the lease is gone.
  // Since PB3 these rows are also the LEGACY-COMPAT read: a record with no `pids` list at
  // all — one an older pibar wrote — has to be kept alive by its scalars alone.
  const rows = [
    ["run.pid", (state, pid) => ({ ...state, run: { ...state.run, pid } }),
      "a terminal request whose conductor process has not exited is not a finished one"],
    ["lease.released_by", (state, pid) => ({ ...state, lease: { ...state.lease, released_by: pid } }),
      "the guard releases the lease and only then returns, and run.pid is the RUN's pid — long dead by the verify"],
    ["guard.pid", (state, pid) => ({ ...state, guard: { pid } }),
      "the guard's stand-down path verifies the port LEASELESS, so for its whole last stretch it is named nowhere but here"],
  ];
  for (const [field, patch, why] of rows) {
    const submit = { PIBAR_SUBMIT: "launchctl" };
    const id = requestId((await pibar(["ask"], { env: submit })).stdout);
    assert.equal((await pibar(["run", id], { env: submit })).status, 0);
    // A live child stands in for the conductor that has not exited yet, named in the
    // field under test exactly as the real conductor names itself (`st_set run.pid=$$`).
    const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
    child.unref();
    try {
      const sweep = await pruneSweep(id, async (state) => patch({
        ...state,
        lease: { ...state.lease, holder: "", expires_at: 0 },
        run: { ...state.run, pid: await deadPid() },
      }, child.pid));
      assert.deepEqual(sweep.kept, [], `holder empty, ${field} a live pid: ${why}`);
      assert.match(sweep.second.stdout,
        new RegExp(`keeping ${sweep.label.replace(/\./g, "\\.")}[^\n]*${child.pid}`),
        `${field}: the prune has to say WHY it kept the label, naming the live pid it saw`);
    } finally {
      child.kill();
    }
  }
});

test("a prune keeps the label of a live guard that every scalar names a dead process for", async () => {
  // PB3, the gate: two guards on one request. The second one's `st_set guard.pid=$$`
  // overwrites the first one's stamp — and the first is the one still watching the port,
  // because the shorter `PIBAR_VERIFY_S` or another branch lets the second finish first.
  // Now every scalar in the record names a process that has EXITED while a live process
  // runs under the label, named only in `pids`. A single-field read finds nobody alive
  // and boots the label out, which kills the surviving observer and the engine group it
  // just brought back.
  //
  // It fails against the pre-PB3 read by construction: the precondition assert below is
  // the old read's whole view, and every pid in it is dead.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);

  const first = spawn("/bin/sleep", ["120"], { stdio: "ignore" }); // the guard still alive
  first.unref();
  try {
    const gone = await deadPid(); // the second guard, which stamped over it and exited
    const sweep = await pruneSweep(id, (state) => ({
      ...state,
      pids: [first.pid, gone],
      lease: { holder: "", expires_at: 0, released_by: gone },
      run: { ...state.run, pid: gone },
      guard: { pid: gone },
    }));
    const written = readState(id);
    const scalars = [written.lease.holder, written.lease.released_by, written.run.pid, written.guard.pid];
    // The precondition IS the pre-PB3 read's whole view: four fields, every one of them a
    // process that has exited.
    assert.deepEqual(scalars.filter((one) => String(one).split("/").pop() === String(first.pid)), [],
      `the case is only worth running if no scalar names the live guard: ${JSON.stringify(scalars)}`);
    assert.deepEqual(sweep.kept, [],
      `every scalar names a dead pid and only \`pids\` names ${first.pid}: both labels must survive`);
    assert.match(sweep.second.stdout,
      new RegExp(`keeping ${sweep.label.replace(/\./g, "\\.")}[^\n]*${first.pid}`),
      "the prune says which process it found alive, wherever in the record it found it");
  } finally {
    first.kill();
  }
});

test("a prune boots the label of a finished request whose every recorded pid is dead", async () => {
  // The other side of PB1: keeping a live pid must not turn into never pruning. The pids
  // a finished request recorded stay in the file after its processes are gone, so the
  // liveness read has to answer "dead" on every one of them and let the sweep through.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);
  const gone = await deadPid();
  const sweep = await pruneSweep(id, (state) => ({
    ...state,
    lease: { ...state.lease, holder: "", expires_at: 0, released_by: gone },
    run: { ...state.run, pid: gone },
    guard: { pid: gone },
  }));
  assert.deepEqual(sweep.kept.sort(), [sweep.label, `${sweep.label}.guard`],
    `a finished request whose run.pid (${gone}) is dead is still a finished request`);
});

test("a PATH with XML metacharacters still yields a plist launchd can parse", async () => {
  const r = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist", PIBAR_PATH: `/opt/&<x>:/bin:${FAKE_BIN}:/bin:/usr/bin` } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const plist = join(home, "launchd", `com.dykzei.pibar.${id}.plist`);
  const lint = spawnSync("/usr/bin/plutil", ["-lint", plist], { encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  assert.match(readFileSync(plist, "utf8"), /\/opt\/&amp;&lt;x&gt;:\/bin/);
});

// PL1: the disk a finished leg leaves behind. `run` pipes the pane into
// `result/<id>.sd.log`, RP1 leaves `<id>.resume-claim` beside the record, and nothing has
// ever removed either — `doctor --clean` swept labels and never named `result/`. The rule is
// the label prune's own: TERMINALITY plus LIVENESS, never an age, because an age deletes the
// leg you are arguing with and keeps the one still writing. The RESULT `.md` is never a
// target: a prune that can eat it is a prune that can lose a review.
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

// ------------------------------------------------------------- the session start
//
// `pibar main` is the escape hatch: the command you would type yourself once the box is
// back on the main leg. PB2 rules that pibar BUILDS that line — provider and model from
// the record and the port — rather than execing an engine launcher and taking whatever
// resolution rules it happens to have. Two stubs pin the halves of that:
// tests/fake-bin/{splash-up,strata-up} exit 99 and record the call if pibar reaches them,
// and tests/fake-bin/pi records the argv it was handed, so "the line" and "no launcher"
// are pinned by the same run.

const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const piArgs = () => {
  const lines = callsText().split("\n").filter((l) => /^pi( arg=|$)/.test(l));
  assert.ok(lines.length, `pibar execs no pi client. calls:\n${callsText()}`);
  return lines[lines.length - 1].split(" arg=").slice(1);
};
const noLauncher = (text) =>
  assert.doesNotMatch(text, /splash-up|strata-up/,
    "PB2: the session start is pibar's own act — the launcher's resolution rules are not it");

test("pibar main names the provider and the resolved model itself, and execs no launcher", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  serve(ED); // the port is NOT the source when the record resolved one — see the next case

  const r = await pibar(["main", "--session", "sess-parent-1"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", EM, "--session", "sess-parent-1"]);
  assert.match(r.stdout, new RegExp(`MAIN  provider=Splash model=${re(EM)} port=${port} .*the record ${re(id)}`));
  noLauncher(callsText());
  assert.doesNotMatch(piArgs().join(" "), /--thinking/,
    "SU4: the level is pi's and models.json's to pick, not a flag the conductor invents");
});

test("pibar main asks the port too: the record never silently outranks what is resident", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  serve(ED); // the engine changed hands after the restore wrote the record

  const r = await pibar(["main"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The line still names the MAIN leg — this command starts the main session, and a
  // session silently opened on the delegate weights is the wrong leg this schema forbids.
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", EM]);
  assert.match(r.stdout, new RegExp(`WARN  :${port} answers ${re(ED)}, not the ${re(EM)} this line names`),
    "a record naming a weight the engine no longer holds is said out loud, never trusted quietly");
  noLauncher(callsText());
});

test("pibar main falls back to the port, then to the session declaration, and says which it used", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.model = ""; // a request whose restore never resolved an id
  writeState(id, state);

  serve(ED);
  const asked = await pibar(["main"]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", ED]);
  assert.match(asked.stdout, new RegExp(`the engine on 127\\.0\\.0\\.1:${port}`));

  serve(""); // nothing home
  const down = await pibar(["main"]);
  assert.equal(down.status, 0, down.stdout + down.stderr);
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", EM]);
  assert.match(down.stdout, /the SM session's own declaration \(\$PI_MODEL\)/);
  assert.match(down.stdout, new RegExp(`WARN  :${port} answers nothing`),
    "a line that cannot connect says so before the session fails, not after");
  noLauncher(callsText());
});

test("pibar main --print prints one runnable line and starts nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = callsText().length;

  const r = await pibar(["main", "--print", "--session", "sess-parent-1"]);
  assert.equal(r.status, 0, r.stderr);
  // The line names the client pibar WOULD exec — the seam's, here — not a literal `pi`:
  // a printed line that names a different program than the one that runs is a fiction.
  assert.equal(r.stdout.trim(),
    `${join(FAKE_BIN, "pi")} --provider Splash --model ${EM} --session sess-parent-1`);
  assert.equal(callsText().split("\n").filter((l) => /^pi( arg=|$)/.test(l)).length, 0,
    "--print shows the line; it does not exec it");
  assert.equal(callsText().slice(before).match(/cmd=(up|stop|restart)\b/g), null,
    "--print touches no engine verb");
  noLauncher(callsText());
});

test("pibar main with no pi client on PATH prints the line it could not run, and exits 127", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const r = await pibar(["main", "--session", "s-1"], { env: { PIBAR_PI: "no-such-pi-client" } });
  assert.equal(r.status, 127, r.stdout + r.stderr);
  // R1-F1: the fallback used to print `pi …` while refusing `no-such-pi-client` — the
  // operator copied a line for a client pibar had just said it could not find.
  assert.match(r.stdout, new RegExp(`no-such-pi-client --provider Splash --model ${re(EM)} --session s-1`));
  assert.doesNotMatch(r.stdout, /(^|\s)pi --provider/, "the line names the client that was refused");
  noLauncher(callsText());
});

test("pibar main with no EM source anywhere refuses instead of guessing a model", async () => {
  // A session that declares no provider or model is the one case with no EM source:
  // the record names none either (this case writes none), and the port answers
  // nothing — `pi` must not be exec'd with an empty model or a guessed one.
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.model = "";
  writeState(id, state);
  serve("");
  const r = await pibar(["main"], { env: { PI_MODEL: "", PI_PROVIDER: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /no EM model/,
    "a session with nothing to say about EM refuses, rather than landing pi on a model it never declared");
  assert.deepEqual(callsText().split("\n").filter((l) => l === "pi" || l.startsWith("pi arg=")),
    [], "no pi was exec'd");
  noLauncher(callsText());
});

test("pibar main is refused while the box is held, like every other verb", async () => {
  writeFileSync(join(home, "hold"), "held by hand — the box is mine now\n");
  const r = await pibar(["main", "--print"]);
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.match(r.stdout, /HELD/);
  assert.doesNotMatch(r.stdout, /pi --provider/, "held prints no line and starts nothing");
});
