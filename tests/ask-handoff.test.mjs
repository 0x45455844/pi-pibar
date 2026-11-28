/**
 * T4b.3c2b-ii — `ask` composes the brief, and the old path is dead.
 *
 * `ask` is a writer now. `--task` is the BODY (§1/§2/§3/§5/§6, no §0 and no §4) and the
 * handoff the leg reads is composed from it on the pen's ONE write path (`handoff_commit`):
 * file first, receipt after, and the RESOLVED path recorded on the request. `--handoff`
 * still ADOPTS a file another hand wrote, and its path is resolved the same way before it is
 * recorded — so the pane, the boundary's linter, and the receipt name one file whatever cwd
 * reads them from.
 *
 * What that makes impossible, and is pinned here:
 *
 *   * a record naming a handoff nobody wrote (PB5): a composed handoff comes with a RECEIPT
 *     naming the same resolved path, and a refused compose leaves no state file, no job, no
 *     handoff and no receipt;
 *   * two briefs for one leg: `--task` and `--handoff` are two answers to one question and
 *     the call is refused (the same shape as the `--measure` + `--handoff` refusal);
 *   * a leg with no brief: `ask` refuses the call before it stops anything (`--dry-run`
 *     excepted, because a dry run touches nothing), and `run` refuses a record that names no
 *     handoff before its first engine verb — the task-file fallback is deleted, so an empty
 *     `request.handoff_file` is a record `ask` did not write, not a leg to launch;
 *   * a refusal with no address: the exit code is the write path's, unflattened — 1 says the
 *     linter refused the BODY, 2 says the call is bad, and folding them would cost the
 *     operator the sentence that says which one to fix.
 *
 * The ask line that reports the write is `wrote <path> (<n> bytes)`, NOT `HANDOFF  …`:
 * `run`'s boundary logs `HANDOFF  ok sections=…` into the SAME log file and the suites grep
 * for it, so a same-shaped ask line would make the boundary pin pass vacuously.
 *
 * No engine is real: the fake engine answers the port, the fake tmux records what was typed,
 * and the fake `pi` is the leg.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { askableRepo, bodyAt, withBrief } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const STATE_PY = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";

const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
const ED = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";

let server;
let port;
let root;
let engineState;
let home;
let calls;
let bodyFile;
let tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-ask-handoff-"));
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
  // The brief the sites below ask with when they are not asking about the brief itself.
  bodyFile = bodyAt(root, "BRIEF.md");
  server = startFakeEngine(engineState);
  await new Promise((done) => server.once("listening", done));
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
    rmSync(join(engineState, junk), { force: true });
  writeFileSync(join(engineState, String(port)), EM);
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_PORT: String(port),
    PIBAR_HOST: "127.0.0.1",
    PIBAR_EM_MODEL: EM,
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

// Async: the fake engine is an IN-PROCESS server, and a synchronous spawn blocks the event
// loop that answers it.
//
// `brief: false` opts OUT of the default body, for the cases whose whole subject is a call
// that names no brief — the helper provisions the suite's old body-less sites, and a case
// that means to be body-less says so.
function pibar(args, over = {}) {
  const { env: extra, brief = true, ...rest } = over;
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, brief ? withBrief(args, bodyFile) : args, {
      stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

// The pane RUNS what it is typed (that is what a pane does), and the walk `pi -> zsh` is a
// leg that started and ended. Without the exec the fake `pi` never sees the SD argv and the
// brief it was handed is not observable.
const sdEnv = () => ({ FAKE_TMUX_EXEC: "1", PIBAR_SD_START_S: "30" });
const paneSeq = (...cmds) =>
  writeFileSync(join(engineState, "pane-seq"), `${cmds.join("\n")}\n`);

const requestId = (text) => {
  const match = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(match, `no request id in:\n${text}`);
  return match[0];
};

const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)],
                      { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

/** The receipt record of a handoff — the same `state.py` view, one directory over. */
const readReceipt = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "handoff", `${id}.json`)],
                      { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view of the receipt failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const readLog = (id, dry = false) =>
  readFileSync(join(home, "log", `${dry ? "dry-" : ""}${id}.log`), "utf8");
const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
// "Did the box get touched" is the engine verbs, not the whole call log: `ask` writes files
// and `run` types pane lines, and neither stops or starts an engine.
const swapVerbs = () => [...callsText().matchAll(/cmd=(\w+)/g)].map((m) => m[1])
  .filter((v) => ["up", "stop", "restart"].includes(v));
const served = () => readFileSync(join(engineState, String(port)), "utf8").trim();
// A refused call can return before the state dir has anything in it, so "what was recorded"
// includes the answer "there is no state file".
const recorded = () => (existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : []);

/**
 * Every brief the leg was handed, as one string each. The fake `pi` records its argv as
 * `arg=<value>` per token, so the prompt — the one argument with spaces in it — survives
 * whole when the line is split on ` arg=`.
 */
const typedBriefs = () =>
  callsText().split("\n").filter((line) => line.startsWith("pi arg="))
    .flatMap((line) => line.split(" arg=").slice(1))
    .filter((token) => token.includes("and do the job it describes"));

const briefOf = (file) =>
  `Read ${file} and do the job it describes. Call finish with the RESULT when it is done.`;

/** The path the BOUNDARY named in its own log line — the string it handed the linter. */
const boundaryPath = (log) => {
  const m = /HANDOFF  [^\n]*— (\S+)(?:\n|$)/.exec(log);
  assert.ok(m, `no HANDOFF line in:\n${log}`);
  return m[1];
};

/** The path the typed brief names. */
const briefedPath = (brief) => {
  const m = /^Read (.+) and do the job it describes/.exec(brief);
  assert.ok(m, `the brief does not name a file to read: ${brief}`);
  return m[1];
};

/**
 * A repo `ask` can write a handoff about: a commit for §0's `scope:`, and a `.gate` so §4 is
 * FILLABLE — rung 2 inherits the PATH and runs none of it, so nothing executes to get here.
 * `ask` has no `--scope` flag: HEAD is the scope, and a repo with no commit gets no scope and
 * no handoff, which is the other case below.
 */
function mkRepo() {
  return askableRepo(join(root, `repo-${(tick += 1)}`));
}

/**
 * A handoff that PASSES the boundary, written by a hand: §0–§6 present, §4 stamped, `cwd: .`
 * and `scope: [HEAD]` keep the checker out of git and out of any particular directory. This
 * is the ADOPTED artifact — `ask` composes nothing when it is given one.
 */
function goodHandoffAt(file) {
  writeFileSync(file, `---
id: r-brief
role: reviewer
engine: ED/Splash:8100
parent_session: sess-parent-1
cwd: .
scope: [HEAD]
gate: "printf ok -> ok"
deadline_s: 60
---

## 1. TASK

Review the brief the leg reads, in the repo named in the front matter.

## 2. REASONING

- The brief the leg reads has to be the brief that was checked, or the check guards a file
  nobody opens.

## 3. JOB

- Say which file the pane was told to read.

## 4. STATE

- \`printf ok -> ok\` at 2026-11-28T10:12:03Z

## 5. RULINGS

- The receipt is the writer's; nothing here rules on it.

## 6. NEXT

1. Fix every finding and re-run the gate named in §0.
`);
  return file;
}

const goodHandoff = () => goodHandoffAt(join(root, `handoff-${(tick += 1)}.md`));

/** The body a case writes for itself, when the default one is not the point. */
function writeBody(name, text) {
  const file = join(root, name);
  writeFileSync(file, text);
  return file;
}

// ------------------------------------------------------------------ the composed rung

test("a composed ask writes the handoff, its receipt, and records the same resolved path", async () => {
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  const file = join(home, "handoff", `${id}.md`);

  // The record names the RESOLVED path the writer wrote, which is ask's own default: the
  // request id names §0, the file, and the receipt in one breath.
  assert.equal(readState(id).request.handoff_file, file);
  assert.ok(existsSync(file), "no handoff was written for a request that promises one");

  // §0 from the call and the ground, §4 from rung 2 — the repo's own gate, PATH only.
  const text = readFileSync(file, "utf8");
  assert.match(text, new RegExp(`^id: ${id}$`, "m"), "§0's id is not the request's");
  assert.match(text, /^scope: \[[0-9a-f]{7,}\]$/m, "§0 carries no scope from the repo's HEAD");
  assert.match(text, /^- inherited: \.gate/m, "§4 did not come from the repo's gate:\n" + text);

  // THE RECEIPT, which is the whole difference between a composed handoff and a record that
  // names one: it is a record of its own, and it names the SAME resolved path.
  const receipt = readReceipt(id);
  assert.equal(receipt.handoff.path, file, "the receipt receipts a different file");
  assert.equal(Number(receipt.handoff.bytes), readFileSync(file).length,
               "the receipt's byte count is not the file's");
  assert.match(receipt.handoff.verdict, /^ok sections=6 state=1 pointers=\d+$/);

  // The write is logged, and NOT in the boundary's own words — see the header.
  const ask = readLog(id);
  assert.match(ask, new RegExp(`wrote ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(`));
  assert.doesNotMatch(ask, /^HANDOFF  /m,
    "ask logged the write in the boundary's words, so the boundary pin could pass unread");

  // And the leg reads that file, past a boundary that passed it.
  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(readLog(id), /HANDOFF  ok /, "the boundary passed this file, so it IS the brief");
  assert.deepEqual(typedBriefs(), [briefOf(file)],
    `the pane was not handed the composed handoff:\n${callsText()}`);
});

test("a refused compose writes NOTHING: no handoff, no receipt, no state file, no job", async () => {
  // A body with §1 and nothing else. The linter names the missing sections in the BODY's
  // numbering, the write path refuses, and `ask` refuses with it — and the half-state the
  // commit exists to prevent is a record naming a handoff that was never written.
  const repo = mkRepo();
  const body = writeBody("thin-body.md", "## 1. TASK\n\nReview the change and say what is wrong.\n");

  const asked = await pibar(["ask", "--repo", repo, "--task", body], { brief: false });
  assert.equal(asked.status, 1, `1 is the linter's answer about a body:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /REFUSED  the handoff was refused \(exit 1\)/);
  // The reasons are the write path's, re-logged rather than swallowed: a refusal that names
  // no section leaves the operator guessing which half of the file to fix.
  assert.match(asked.stdout, /no §2|§2 REASONING/, "the refusal does not name what is missing");

  assert.deepEqual(recorded(), [], "a refused compose still wrote a request");
  assert.equal(existsSync(join(home, "handoff")), false, "a refused compose still wrote a handoff");
  assert.deepEqual(swapVerbs(), [], "a refused compose touched no engine");
});

test("the write path's exit code is ask's, unflattened: 1 is a brief, 2 is a call", async () => {
  // One refusal, two addresses. A repo that is not there is a BAD CALL (publish.py's 2) and a
  // repo with no commit is a BODY the linter will not take (its 1: an empty `scope:`), and an
  // operator who is told "2" for a missing commit goes looking for a typo in the flags.
  const missing = join(root, "no-such-repo");
  const bad = await pibar(["ask", "--repo", missing]);
  assert.equal(bad.status, 2, `a bad call stays 2:\n${bad.stdout}${bad.stderr}`);
  assert.match(bad.stdout, /REFUSED  the handoff was refused \(exit 2\)/);
  assert.deepEqual(recorded(), []);

  // A repo with a gate and no commit: §4 is fillable, so the refusal is the empty scope, and
  // the line naming the failed command is in the log beside it.
  const noHead = join(root, `repo-nohead-${(tick += 1)}`);
  mkdirSync(noHead, { recursive: true });
  writeFileSync(join(noHead, ".gate"), "printf ok\n");
  const scoped = await pibar(["ask", "--repo", noHead]);
  assert.equal(scoped.status, 1, `an empty scope is the linter's answer:\n${scoped.stdout}${scoped.stderr}`);
  assert.match(scoped.stdout, /rev-parse --short HEAD/);
  assert.match(scoped.stdout, /scope/);
  assert.deepEqual(recorded(), [], "a scope-less compose still wrote a request");
  assert.equal(existsSync(join(home, "handoff")), false);
});

// ------------------------------------------------------------------ the adopted rung

test("an adopted handoff is recorded RESOLVED, and the pane and the boundary name that one file", async () => {
  // The property c2a pinned as RAW and this commit changes: `ask` used to store `--handoff`
  // as it was given, so a relative spelling meant whatever cwd read it later — the pane from
  // one directory and the boundary from another. Both now read the resolved path, and the pin
  // is that the two STRINGS agree, not that either one is short.
  const repo = mkRepo();
  const raw = "relative-brief.md";
  goodHandoffAt(join(root, raw));

  const asked = await pibar(["ask", "--repo", repo, "--handoff", raw], { cwd: root });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  const recordedPath = readState(id).request.handoff_file;
  // Pinned as properties, not as a string: the resolved spelling is the KERNEL's cwd, which
  // under $TMPDIR on this box is `/private/var/…` where $PWD says `/var/…`. A test that
  // spelled the answer would be a second implementation of "resolved" — and the property is
  // the one the pane and the boundary need: an absolute path, not the raw one, and ONE string
  // that all three readers hold.
  assert.ok(isAbsolute(recordedPath), `the record kept a relative path: ${recordedPath}`);
  assert.notEqual(recordedPath, raw, "the record kept the raw spelling it was handed");
  assert.ok(existsSync(recordedPath), `the recorded path is not the file: ${recordedPath}`);

  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv(), cwd: root });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);

  const briefs = typedBriefs();
  assert.equal(briefs.length, 1, `expected exactly one brief:\n${callsText()}`);
  assert.equal(briefedPath(briefs[0]), boundaryPath(readLog(id)),
    "the prompt and the boundary check named different files");
  assert.equal(briefedPath(briefs[0]), recordedPath,
    "the pane read a different string than the one the record names");
});

test("one brief, one answer: --task and --handoff together are refused, and nothing is recorded", async () => {
  // `--task` is a body to compose and `--handoff` is a file as written; both at once is two
  // claims about the brief, and since the task-file fallback died nothing reads
  // `request.task_file` on the run side — the second one would be recorded and never read.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--task", bodyFile,
                             "--handoff", goodHandoff()], { brief: false });
  assert.equal(asked.status, 2, asked.stdout + asked.stderr);
  assert.match(asked.stderr, /two answers to one question/);
  assert.deepEqual(recorded(), []);
  assert.equal(existsSync(join(home, "handoff")), false);
});

test("ask refuses a call that names no brief, and --dry-run stays available", async () => {
  // The leg's brief is a handoff: there is no task-file path and nothing to type into the
  // pane by hand, so a call with neither flag has no job. Refused BEFORE the swap, because
  // `run` would only refuse it after the first engine verb.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo], { brief: false });
  assert.equal(asked.status, 2, asked.stdout + asked.stderr);
  assert.match(asked.stderr, /wants --task BODY/);
  assert.deepEqual(recorded(), [], "a body-less ask still recorded a request");
  assert.deepEqual(swapVerbs(), [], "and still stopped the box to say no");

  // A dry run touches nothing, so it stays available: it is how you find out what an ask
  // WOULD compose before you commit to the swap.
  const dry = await pibar(["ask", "--dry-run", "--repo", repo], { brief: false });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(readLog(requestId(dry.stdout), true), /DRY RUN/);
  assert.deepEqual(recorded(), [], "a dry run wrote a state file");
  assert.equal(existsSync(join(home, "handoff")), false, "a dry run wrote a handoff");
});

// ------------------------------------------------------------------- the dead path

test("run refuses a record that names no handoff, before its first engine verb", async () => {
  // The branch that used to fall through to the task file is gone, so an empty
  // `request.handoff_file` is a record `ask` did not write: a hand-edited state file, or an
  // `ask` from before this commit. It is not a leg — the pane would be typed a `Read` of
  // nothing — and the refusal lands where every other boundary refusal lands: EM standing,
  // the phase closed out, the resume line printed.
  const repo = mkRepo();
  const id = requestId((await pibar(["ask", "--repo", repo])).stdout);
  const base = join(home, "state", `${id}.json`);
  const rec = JSON.parse(readFileSync(base, "utf8"));
  rec.request.handoff_file = "";
  writeFileSync(base, JSON.stringify(rec));

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  const log = readLog(id);
  assert.match(log, /REFUSED  the request names no handoff/);
  assert.doesNotMatch(log, /the old path/, "the old path is deleted, not merely unreachable");
  assert.deepEqual(typedBriefs(), [], "a leg was launched with no brief to read");
  assert.deepEqual(swapVerbs(), [], "no engine verb runs behind a request with no brief");
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "Decided 9: the box still has its engine, untouched");
  assert.match(log, /RESUME  pi --session sess-parent-1/, "and the resume line still prints");
});
