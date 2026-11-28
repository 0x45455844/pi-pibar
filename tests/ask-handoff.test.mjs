/**
 * T4b.3c2a — the leg's brief is the RECORDED handoff.
 *
 * `run` asks the linter about `request.handoff_file` at the boundary and refuses the swap
 * before its first engine verb when that file fails. Until this commit the pane was still
 * told to read `request.task_file`, so the artifact that was CHECKED was not the artifact
 * the delegate READS: the check guarded one file and the leg worked from another.
 *
 * The pins are the two readings and the one string between them:
 *
 *   * a request that recorded a handoff types THAT path, and the task file is nowhere in
 *     the pane — one brief, not two, or the leg has to guess which is authoritative;
 *   * a request with no handoff still types the task file, so the old path is alive in this
 *     commit (T4b.3c2b makes `ask` a writer, which makes the branch unreachable and deletes
 *     it with the case in `handoff.test.mjs` that pins it);
 *   * the path in the typed line is the SAME string the boundary put in its own log line,
 *     read once out of the record — and it is the RAW spelling that was recorded, not a
 *     resolved one. Rawness is a property, not an accident: a relative path means whatever
 *     cwd reads it later, and T4b.3c2b owns changing it (its receipt names the RESOLVED
 *     path), so it is pinned here as it stands and fixed there, where it moves an
 *     assertion.
 *
 * Nothing here is a ruling; the receipt ruling is c2b's. No engine is real: the fake engine
 * answers the port, the fake tmux records what was typed, and the fake `pi` is the leg.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";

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
let taskFile;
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
  taskFile = join(root, "TASK.md");
  writeFileSync(taskFile, "Review the change. The gate ran: npm test.\n");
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
function pibar(args, over = {}) {
  const { env: extra, ...rest } = over;
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, args, {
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

const readLog = (id) => readFileSync(join(home, "log", `${id}.log`), "utf8");
const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");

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

/** A repo under review with no gate of its own — nothing outside the handoff is in play. */
function mkRepo() {
  const dir = join(root, `repo-${(tick += 1)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A handoff that PASSES the boundary: §0–§6 present, §4 stamped, `cwd: .` and `scope:
 * [HEAD]` keep the checker out of git and out of any particular directory. Written to
 * `file` so a case can hand over a path of its own choosing — including a relative one.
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

Review the launch line in the repo named in the front matter.

## 2. REASONING

- The brief the leg reads has to be the brief that was checked, or the check guards a file
  nobody opens.

## 3. JOB

- Say which file the pane was told to read.

## 4. STATE

- \`printf ok -> ok\` at 2026-11-28T10:12:03Z

## 5. RULINGS

- The receipt is c2b's; nothing here rules on it.

## 6. NEXT

1. Fix every finding and re-run the gate named in §0.
`);
  return file;
}

const goodHandoff = () => goodHandoffAt(join(root, `handoff-${(tick += 1)}.md`));

// ------------------------------------------------------------------ the two readings

test("a request that recorded a handoff types THAT file into the pane, not the task file", async () => {
  const repo = mkRepo();
  const handoff = goodHandoff();
  const asked = await pibar(["ask", "--repo", repo, "--task", taskFile, "--handoff", handoff]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  const state = readState(id);
  assert.equal(state.request.handoff_file, handoff, "the record holds both paths");
  assert.equal(state.request.task_file, taskFile);

  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(readLog(id), /HANDOFF  ok /, "the boundary passed this file, so it IS the brief");

  // ONE brief, and it is the checked one. Two lines would leave the leg choosing between a
  // file that passed the linter and one nobody looked at.
  assert.deepEqual(typedBriefs(), [briefOf(handoff)],
    `the pane was not handed the recorded handoff:\n${callsText()}`);
});

test("with no handoff in the record the prompt still names the task file", async () => {
  // The old path, deliberately kept alive by THIS commit: c2a makes the handoff win when the
  // record has one, and c2b is the commit that makes every request have one and deletes the
  // branch. A case that pinned the task file as dead here would be pinning c2b's work.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--task", taskFile]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).request.handoff_file, "", "no handoff was recorded");

  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(readLog(id), /no handoff in the record/);
  assert.deepEqual(typedBriefs(), [briefOf(taskFile)],
    `the task file stopped being the brief:\n${callsText()}`);
});

test("the brief is the SAME string the boundary checked, and it is the raw one from the record", async () => {
  // One read out of the record, used twice: the boundary hands the linter
  // `st request.handoff_file` and the pane is told to read the same value. Recorded RAW, so
  // from one cwd both readings land on one file — and the pin is the STRING, not the file:
  // a resolved path here would mean c2a had already made c2b's property change.
  const repo = mkRepo();
  const raw = "relative-brief.md";
  goodHandoffAt(join(root, raw));

  const asked = await pibar(["ask", "--repo", repo, "--task", taskFile, "--handoff", raw],
                            { cwd: root });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).request.handoff_file, raw, "the record keeps the spelling it got");

  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv(), cwd: root });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);

  const briefs = typedBriefs();
  assert.equal(briefs.length, 1, `expected exactly one brief:\n${callsText()}`);
  assert.equal(briefedPath(briefs[0]), boundaryPath(readLog(id)),
    "the prompt and the boundary check named different files");
  assert.equal(briefedPath(briefs[0]), raw,
    "the path was rewritten between the record and the pane — resolving it is c2b's change");
});

test("a request with neither handoff nor task types no brief, and the leg still runs", async () => {
  // The third reading is the operator typing the brief into the pane by hand. `sd_launch`
  // appends nothing rather than a `Read ` with an empty path — a prompt naming "" is a leg
  // told to read a file that does not exist.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);

  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv() });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.deepEqual(typedBriefs(), [], `a brief was typed for a request that named no file:\n${callsText()}`);
  assert.match(callsText(), /^pi arg=/m, "the leg ran — the absence below is not just a no-op");
  assert.equal(readState(id).phase, "done");
});
