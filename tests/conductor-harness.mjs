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
 *
 * The suite runs as `topic--section.test.mjs` files: each topic (conductor-swap /
 * -legs / -box / -guard / -launchd / -prune / -transcripts / -main / -deadline, and
 * transition-pairs) is split at its own `// ----` fences, and a section too big for one
 * file is split by case groups (swap's polite stop became -stop-agent / -stop-bound /
 * -reopen-wait / -reopen-claim; box's exit rule became -exit-restore / -exit-engines /
 * -exit-refusals-doctor). `node --test` gives one process per FILE and runs files in
 * parallel, so a single 3000-line file is serial while its sections are not. This
 * module holds the setup, the seams, and the helpers; each shard imports them and
 * holds its cases, unchanged — a shard never reads another shard's files. The
 * `conductor-` prefix is load-bearing: `test:fast` excludes the conductor shards by
 * it. New shards keep it.
 *
 * The refinements: shards balance by MEASURED time, not test count, and the wall
 * follows the slowest FILE under load — after a split the wall moves to the next-
 * slowest file, so measure per file before calling the lever done. And measure per
 * CASE before splitting a file: one case can hold half a shard's wall by paying a
 * bound it is not about — the shown-not-typed case ran the SD_EXIT_S default before
 * the reopen it pinned, and a per-case timer beat any split. What the split does NOT
 * buy: a longer poll. Raising the suite's PIBAR_POLL_S to spend fewer spawn-cycles
 * made the wall LONGER (the polls are waits, not burns), and the floor under every
 * `run` case is the ~150 processes it spawns, most of them `state.py` reads — that is
 * batched-state work, not layout work. Two tripwires keep it honest:
 * `scripts/test.mjs` caps file parallelism at cores − 1 (a fixed 12
 * was measured slower than uncapped, 128 s vs 105 s) —
 * and `tests/shard-ratchet.test.mjs` caps every test file at 900 lines
 * (current maximum 848) and pins the harness-prefix split, so a file
 * cannot quietly regrow into the next 388 s monolith. This doctrine is
 * pibar's: another repo adopts it when its own suite feels the pain, never
 * before — pibar is the citadel, not the missionary.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt, initRepo, withBrief } from "./brief.mjs";

export const REPO = resolve(import.meta.dirname, "..");
export const PIBAR = join(REPO, "bin", "pibar");
export const FAKE_BIN = join(REPO, "tests", "fake-bin");

export const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
export const ED = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";
// The code default for the label prefix is now generic (com.pibar), so the suite
// declares its own identity through the same seam a box does — no case writes a plist
// under an identity it did not declare.
export const LABEL_PREFIX = "com.pibar.suite";

export let server;
export let port;
export let root;
export let stateDir;
export let home;
export let calls;
export let taskFile;
export let tick = 0;

/** The per-test counter, bumped: gate and fixture names carry it so two cases never share a path. */
export function bumpTick() { tick += 1; return tick; }

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-suite-"));
  stateDir = join(root, "engine");
  mkdirSync(stateDir);
  // The role profile the leg's surface is read from. Its `model` names the REMOTE box
  // on purpose: the leg's model comes off the port, and a case pins that a profile
  // cannot put the trial on the other machine.
  writeFileSync(join(root, "reviewer-prompt.md"), "You are the reviewer delegate.\n");
  writeFileSync(join(root, "worker-prompt.md"), "You are the worker delegate.\n");
  // The brief the suite asks with. `--task` is the BODY a handoff is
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

export function resetHome() {
  tick += 1;
  home = join(root, `home-${tick}`);
  mkdirSync(join(home, "state"), { recursive: true });
  mkdirSync(join(home, "log"), { recursive: true });
  calls = join(root, `calls-${tick}`);
}

beforeEach(() => {
  resetHome();
  for (const junk of ["busy", `dies-${port}`, "pane-seq", "pane-line", "hygiene.txt"])
    rmSync(join(stateDir, junk), { force: true });
  serve(EM);
});

// The pane's process, as a walk: the SD case says `zsh pi zsh` and the fake tmux
// consumes one line per query, the last sticking. Written per case and deleted in
// `beforeEach`, because a cursor that outlives its case reads the NEXT case's idle
// shell as a delegate still running.
export const paneSeq = (...cmds) => writeFileSync(join(stateDir, "pane-seq"), `${cmds.join("\n")}\n`);

// The leg's environment. `FAKE_TMUX_EXEC` makes the pane RUN the line it is typed, which
// is how the fake `pi` receives the SD argv the cases pin; `PIBAR_SD_START_S` is raised
// off the suite's 0 so the walk `pi -> zsh` is read as a leg that ended, not as one that
// never started.
export const sdEnv = (over = {}) => ({ FAKE_TMUX_EXEC: "1", PIBAR_SD_START_S: "2", ...over });

// The argv the fake `pi` recorded for the LEG's exec, as the values it was handed. The
// reopen line a finished leg types also execs the fake pi (with FAKE_TMUX_EXEC), so the
// leg's exec is identified by the `--tools` flag the SD surface always carries — the
// reopen line carries none — the resume line carries no loadout flag).
export const piArgv = () => {
  const lines = callsText().split("\n").filter((line) => line.startsWith("pi arg=") && line.includes("--tools"));
  assert.ok(lines.length, `no SD pi exec was recorded in:\n${callsText()}`);
  return lines[lines.length - 1].split(" ").slice(1).map((token) => token.replace(/^arg=/, ""));
};

export const expectArgv = (argv, pairs) => {
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    assert.equal(argv[argv.indexOf(pairs[i]) + 1], pairs[i + 1],
      `${pairs[i]} is not ${pairs[i + 1]} in: ${argv.join(" ")}`);
  }
};

export const engineFile = () => join(stateDir, String(port));
export const serve = (id) => writeFileSync(engineFile(), id);
export const served = () => (existsSync(engineFile()) ? readFileSync(engineFile(), "utf8").trim() : "");
export const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
export const verbs = () => [...callsText().matchAll(/cmd=(\w+)/g)].map((m) => m[1]);

export function env(over = {}) {
  const merged = {
    // FAKE_BIN on PATH because the conductor resolves the ENGINE binary from PATH,
    // the way splash-ctl does (`command -v splash`); see tests/fake-bin/splash.
    // The spawn-census seam (tests/live/spawn-census.sh): when the env names a shim
    // dir, it goes FIRST so every exec the conductor makes is logged and passed on.
    // Unset — every normal run — and the PATH is byte-identical to what it was.
    PATH: `${process.env.PIBAR_SPAWN_CENSUS ? `${process.env.PIBAR_SPAWN_CENSUS}:` : ""}${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    // The declaration file a leg's key is resolved from: the fixture, so no
    // case authenticates with the operator's key and no edit to the box's models.json
    // can fail the suite for a reason no case is about.
    PIBAR_MODELS_JSON: join(REPO, "tests", "fixtures", "models.json"),
    // The capabilities file: the same hermeticity the models fixture carries —
    // no case authenticates against the operator's engines.json.
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PIBAR_PORT: String(port),
    PIBAR_HOST: "127.0.0.1",
    PIBAR_LABEL_PREFIX: LABEL_PREFIX,
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_PROVIDER: "Splash",
    PIBAR_ED_MODEL: ED,
    PIBAR_POLL_S: "0.05",
    PIBAR_SM_REOPEN_S: "2",
    // The fake engine has no SSD to drain — the production drain wait is a per-test
    // opt-in, so the suite never pays it by default.
    PIBAR_STOP_DRAIN_S: "0",
    // The self-busy wait bound, tuned down like the other clocks: a case that plants a busy
    // port and never releases it must refuse at the bound in a second, not at 300.
    PIBAR_BUSY_WAIT_S: "2",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "2",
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
  // The box default decoupled ED from the session's provider (the ED menu's
  // default pair — bin/pibar's ED_PROVIDER default, resolved from ed-menu.json),
  // so the suite pins the pair explicitly: a case overriding PI_PROVIDER drags
  // ED along, unless it names its own.
  if (!("PIBAR_ED_PROVIDER" in over) && merged.PI_PROVIDER) {
    merged.PIBAR_ED_PROVIDER = merged.PI_PROVIDER;
  }
  return merged;
}

// `over.env` holds the case's overrides; it is merged into the suite env, never
// dropped in over it — a spread that lands last would replace the whole object.
// Async on purpose. The fake engine is an in-process server, and spawnSync
// blocks the event loop that answers it: a synchronous helper makes every case
// hang until its HTTP timeout and read as "no engine answers".
// `brief: false` opts out of the default body, for a case whose subject is a call that names
// no brief or hands its own.
export function pibar(args, over = {}) {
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

export const spawnPibar = (args, over = {}) => {
  const { env: extra, ...rest } = over;
  return spawn(PIBAR, args, { stdio: "ignore", ...rest, env: env(extra || {}) });
};

export const requestId = (text) => {
  const match = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(match, `no request id in:\n${text}`);
  return match[0];
};
export const STATE_PY = join(REPO, "lib", "state.py");
export const PY = process.env.PY || "python3";
// A record is three things on disk (the base, the per-writer fact logs, the lease), so
// "what does the state say" is a question for `state.py`: the merge is the one place the
// layout is known, and a test that re-implemented it would be reading its own logic
// instead of the product's.
export const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)], { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};
// Hand a WHOLE record to the state dir. The request's own facts and lease go with it:
// leave them and the hand-written base is merged UNDER them, so the shape the case is
// about is never the shape a reader sees. What is left is the legacy layout — one file,
// everything in it — which is a real thing a record can be (state.py's readers handle it,
// and so does every `doctor`/prune call against a request an older pibar wrote).
export const writeState = (id, obj) => {
  const stem = join(home, "state", id);
  rmSync(`${stem}.lease`, { force: true });
  rmSync(`${stem}.facts`, { recursive: true, force: true });
  writeFileSync(join(home, "state", `${id}.json`), JSON.stringify(obj));
};
export const readLog = (id, dry = false) => readFileSync(join(home, "log", `${dry ? "dry-" : ""}${id}.log`), "utf8");

// A probe that never settles must not hang the poll: a child that already
// exited will never emit "exit" again, and an await on it is a suite that stops
// printing instead of failing. So every probe is raced against a short clock.
export async function waitFor(what, probe, ms = 30000) {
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

export const phaseIs = (id, ...phases) => {
  const phase = readState(id).phase;
  return phases.includes(phase);
};


// The shards import the toolkit through here, one source for the whole suite.
export { assert, spawn, spawnSync, existsSync, mkdtempSync, mkdirSync, readFileSync,
         readdirSync, realpathSync, rmSync, utimesSync, writeFileSync, join, resolve, tmpdir };
export { bodyAt, initRepo, withBrief };

// Helpers two shards share, lifted out of the section that defined them:
// `re` (exit rule + session start), `stateRun` (state.py refusals + label teardown),
// `deadPid` (state.py refusals + label teardown).

export const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const stateRun = (args) => spawnSync(PY, [STATE_PY, ...args], { encoding: "utf8" });

// A pid that is certainly DEAD: a child that ran and was reaped. (A child nobody waited
// on stays a zombie, and `kill -0` answers "alive" for a zombie.)
export async function deadPid() {
  const child = spawn("/usr/bin/true", [], { stdio: "ignore" });
  await new Promise((done) => child.once("exit", done));
  return child.pid;
}
