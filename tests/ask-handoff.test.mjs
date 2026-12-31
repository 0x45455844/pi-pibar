/**
 * `ask` composes the brief, and the old path is dead.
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
 *   * a record naming a handoff nobody wrote: a composed handoff comes with a RECEIPT
 *     naming the same resolved path, and a refused compose leaves no state file, no job, no
 *     handoff and no receipt;
 *   * two briefs for one leg: `--task` and `--handoff` are two answers to one question and
 *     the call is refused (the same shape as the `--measure` + `--handoff` refusal);
 *   * a leg with no brief: `ask` refuses the call before it stops anything (`--dry-run`
 *     excepted, and a body-less dry run writes nothing because there is nothing to compose),
 *     and `run` refuses a record that names no handoff before its first engine verb — the
 *     task-file fallback is deleted, so an empty `request.handoff_file` is a record `ask` did
 *     not write, not a leg to launch;
 *   * a refusal with no address: the exit code is the write path's, unflattened — 1 says the
 *     linter refused the BODY, 2 says the call is bad, 6 says the NAME is taken, and
 *     folding them would cost the operator the sentence that says which one to fix.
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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { askableRepo, bodyAt, initRepo, withBrief } from "./brief.mjs";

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
  for (const junk of ["busy", `dies-${port}`, "pane-seq", "pane-line", "hygiene.txt"])
    rmSync(join(engineState, junk), { force: true });
  writeFileSync(join(engineState, String(port)), EM);
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    // The declaration file a leg's key is resolved from: the fixture, so no
    // case authenticates with the operator's key and no edit to the box's models.json
    // can fail the suite for a reason no case is about.
    PIBAR_MODELS_JSON: join(REPO, "tests", "fixtures", "models.json"),
    // The capabilities file — the same hermeticity the models file carries.
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PIBAR_PORT: String(port),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_PROVIDER: "Splash",
    PIBAR_ED_MODEL: ED,
    PIBAR_POLL_S: "0.05",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "2",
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
const sdEnv = () => ({ FAKE_TMUX_EXEC: "1", PIBAR_SD_START_S: "2" });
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

test("B5: a missing EM ctl refuses at the box preflight, naming the path, writing nothing", async () => {
  // `em_ctl` builds the path; `box_preflight` is the decision point that
  // checks it (ctl_exists). A `restart` leg with an empty $PIBAR_CTL must
  // refuse before any state file, naming the missing ctl.
  const emptyCtl = join(root, `empty-ctl-${(tick += 1)}`);
  mkdirSync(emptyCtl, { recursive: true });
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo], { env: { PIBAR_CTL: emptyCtl } });
  assert.notEqual(asked.status, 0, asked.stdout + asked.stderr);
  assert.match(asked.stdout + asked.stderr, new RegExp(`${emptyCtl.replace(/[.*+?^${}()|[\]\\]/g, "\\\\$&")}/splash-ctl`));
  assert.deepEqual(recorded(), [], "a preflight refusal wrote a state file");
});

test("B3: an explicitly asked undeclared model degrades with a wiring stub, not a refusal", async () => {
  // A spike on freshly pulled weights: the provider is wired, the model id is
  // not yet declared. The ask proceeds past leg resolution (the gates may
  // still refuse on engine truth), names the gap, and prints the stub.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--ed-model", "fresh/pull-27B:Q8"]);
  assert.match(asked.stdout + asked.stderr, /UNWIRED.*fresh\/pull-27B:Q8/);
  assert.match(asked.stdout + asked.stderr, /wiring stub/);
  assert.match(asked.stdout + asked.stderr, /CUSTOM model/);
  assert.doesNotMatch(asked.stderr, /does not carry the delegate model/);
});

test("B3: no ED default and no menu refuses naming the menu path", async () => {
  const repo = mkRepo();
  const menu = join(root, `no-menu-${(tick += 1)}`, "ed-menu.json");
  const asked = await pibar(["ask", "--repo", repo],
                            { env: { PIBAR_ED_PROVIDER: "", PIBAR_ED_MODEL: "", PIBAR_ED_MENU_JSON: menu } });
  assert.equal(asked.status, 2, asked.stdout + asked.stderr);
  assert.match(asked.stderr, /no ED default/);
  assert.ok(asked.stderr.includes(menu), `refusal does not name the menu path:\n${asked.stderr}`);
});

test("R1-F1: a degraded dry run still runs the chain/profile guards — bad --sd-session and unreadable --task refuse", async () => {
  const missing = join(root, `no-such-${(tick += 1)}`, "models.json");
  const repo = mkRepo();
  const chained = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile, "--sd-session", "bogus-chain"],
                              { env: { PIBAR_MODELS_JSON: missing }, brief: false });
  assert.notEqual(chained.status, 0, `a bad --sd-session degraded instead of refusing:\n${chained.stdout}${chained.stderr}`);
  assert.doesNotMatch(chained.stdout, /DRY RUN \(degraded\)/);
  const unreadable = await pibar(["ask", "--dry-run", "--repo", repo, "--task", join(root, "no-such-body.md")],
                                 { env: { PIBAR_MODELS_JSON: missing }, brief: false });
  assert.equal(unreadable.status, 8, unreadable.stdout + unreadable.stderr);
  assert.match(unreadable.stdout, /not readable/);
});

test("R2-F1: a degraded dry run validates the chain against the ASKED ED pair, not the box default", async () => {
  // Splash2 is tier 0 in the fixture engines.json; the box default ED is
  // Splash (tier 3). A degraded dry run with --ed-provider Splash2 and a
  // chain must refuse on the tier, not fall through to the record check
  // against the stale default pair.
  const missing = join(root, `no-such-${(tick += 1)}`, "models.json");
  const repo = mkRepo();
  const asked = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile,
                             "--ed-provider", "Splash2", "--sd-session", "bogus-chain"],
                            { env: { PIBAR_MODELS_JSON: missing }, brief: false });
  assert.notEqual(asked.status, 0, asked.stdout + asked.stderr);
  assert.match(asked.stderr, /above-tier-1/, `the tier check did not fire on the asked pair:\n${asked.stderr}`);
});

test("R3-F1: an explicitly empty --ed-provider is validated verbatim, not as the box default", async () => {
  // chain_guard must see the empty provider (engines.json answers nothing
  // for it), not the Splash default that `${5:-...}` substituted.
  const missing = join(root, `no-such-${(tick += 1)}`, "models.json");
  const repo = mkRepo();
  const asked = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile,
                             "--ed-provider", "", "--sd-session", "bogus-chain"],
                            { env: { PIBAR_MODELS_JSON: missing }, brief: false });
  assert.notEqual(asked.status, 0, asked.stdout + asked.stderr);
  assert.match(asked.stderr, /engines\.json answers nothing/, `the empty pair was not validated verbatim:\n${asked.stderr}`);
});

test("R1-F2/F3: a wired provider with no model rows degrades on the asked id, byte-for-byte (incl. &)", async () => {
  // Empty declares no models at all: the B3 fallback must resolve its socket
  // without a default model, and the asked id must land in the record
  // uncorrupted (the old sed replacement turned `&` into the matched text).
  const fixture = JSON.parse(readFileSync(join(REPO, "tests", "fixtures", "models.json"), "utf8"));
  fixture.providers.Empty = { baseUrl: "http://localhost:8100/v1", api: "openai-completions",
                              apiKey: "!$HOME/.local/bin/engine-key show Empty", models: [] };
  const modelsFile = join(root, `models-${(tick += 1)}.json`);
  writeFileSync(modelsFile, JSON.stringify(fixture));
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--ed-provider", "Empty", "--ed-model", "fresh&pull"],
                            { env: { PIBAR_MODELS_JSON: modelsFile } });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  assert.match(asked.stdout, /UNWIRED.*fresh&pull/);
  assert.equal(readState(requestId(asked.stdout)).engine.ed.model, "fresh&pull",
               "the record does not name the model as asked");
});

test("B2: a dry run with no models.json degrades — names the gap, assesses the brief, writes nothing", async () => {
  // A dry run stops nothing, so a missing declaration is a gap to name, not a
  // refusal: the brief's presence and the §4 rung are assessed print-only, and
  // no handoff, receipt, leg.err, state file or job is written.
  const repo = mkRepo();
  const missing = join(root, `no-such-${(tick += 1)}`, "models.json");
  const asked = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                            { env: { PIBAR_MODELS_JSON: missing }, brief: false });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  assert.match(asked.stdout + asked.stderr, /no-file/);
  assert.match(asked.stdout, /DRY RUN \(degraded\)/);
  assert.match(asked.stdout, /nothing was written/);
  assert.equal(existsSync(join(home, "leg.err")), false, "a degraded dry run wrote leg.err");
  assert.equal(existsSync(join(home, "handoff")), false, "a degraded dry run wrote a handoff");
  assert.deepEqual(recorded(), [], "a degraded dry run wrote a state file");
});

test("a relocated PIBAR_CTL serves an ask — resolution is $CTL, not the inherited PATH", async () => {
  // The flat ctl layout ruling (docs/engines.md): `$PIBAR_CTL/<family>-ctl`, and no
  // PATH fallback — a launchd one-shot inherits an empty PATH, so $CTL is the only
  // seam. Every other case here runs with FAKE_BIN on PATH; this one takes it OFF
  // and points $CTL at a fresh directory of symlinks, so an ask+run that still
  // passes can only have found its ctl through $CTL (pibar prepends $CTL to PATH
  // itself, bin/pibar:466).
  const relocated = join(root, `ctl-${(tick += 1)}`);
  mkdirSync(relocated, { recursive: true });
  for (const name of readdirSync(FAKE_BIN)) symlinkSync(join(FAKE_BIN, name), join(relocated, name));
  // PIBAR_PATH is the job's recorded PATH (bin/pibar:437), where the precheck
  // looks for the engine binary — it rides with the ctl dir here, while the
  // INHERITED PATH stays clean of FAKE_BIN, which is the point of the case.
  const relocatedEnv = { PATH: "/bin:/usr/bin:/usr/sbin:/sbin", PIBAR_CTL: relocated,
                          PIBAR_PATH: `${relocated}:/bin:/usr/bin:/usr/sbin:/sbin` };

  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo], { env: relocatedEnv });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.ok(existsSync(join(home, "handoff", `${id}.md`)), "no handoff from a relocated ctl");

  paneSeq("pi", "zsh");
  const ran = await pibar(["run", id], { env: { ...relocatedEnv, ...sdEnv() } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(readLog(id), /HANDOFF  ok /, "the relocated ctl did not drive the leg");
});

test("the key command resolves $PIBAR_CTL only: an empty $CTL refuses, naming the missing $CTL ctl", async () => {
  // Key-command resolution, not em_ctl (the `status` case below pins that
  // one directly). The fixture's apiKey is `!$PIBAR_CTL/splash-ctl key …`,
  // and leg.py runs it verbatim through /bin/sh: with an EMPTY $PIBAR_CTL
  // and FAKE_BIN on the inherited PATH, a bare-name fallback would find
  // splash-ctl and the ask would proceed. The ruled behaviour refuses,
  // naming the missing $CTL/splash-ctl, before anything is written.
  const emptyCtl = join(root, `empty-ctl-${(tick += 1)}`);
  mkdirSync(emptyCtl, { recursive: true });
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo], { env: { PIBAR_CTL: emptyCtl } });
  assert.notEqual(asked.status, 0, `ask proceeded with an empty $PIBAR_CTL:\n${asked.stdout}${asked.stderr}`);
  assert.match(`${asked.stdout}${asked.stderr}`, new RegExp(`${emptyCtl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/splash-ctl`),
               "the refusal does not name the missing $CTL ctl");
  assert.deepEqual(recorded(), [], "a refused ask wrote a state file");
});

test("em_ctl resolves $PIBAR_CTL only: status with an empty $CTL names the missing path, never PATH's ctl", async () => {
  // `status` shells `$(em_ctl) status` directly (bin/pibar cmd_status), so
  // this pins em_ctl itself, not the key command: with an EMPTY $PIBAR_CTL
  // and FAKE_BIN on the inherited PATH, a PATH fallback would run the fake
  // ctl and print READY; the ruled behaviour prints the shell's error
  // naming the missing $CTL/splash-ctl instead.
  const emptyCtl = join(root, `empty-ctl-${(tick += 1)}`);
  mkdirSync(emptyCtl, { recursive: true });
  const st = await pibar(["status"], { brief: false, env: { PIBAR_CTL: emptyCtl } });
  assert.match(`${st.stdout}${st.stderr}`, new RegExp(`${emptyCtl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/splash-ctl`),
               "status did not name the missing $CTL ctl");
  assert.doesNotMatch(`${st.stdout}${st.stderr}`, /READY/, "status ran a ctl from the inherited PATH");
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
  assert.match(asked.stderr, /wants --task FILE/);
  assert.deepEqual(recorded(), [], "a body-less ask still recorded a request");
  assert.deepEqual(swapVerbs(), [], "and still stopped the box to say no");

  // A body-less dry run stays available and writes NOTHING: with no body there is nothing to
  // compose, so the write path never runs and the call is the rung preview it always was. It
  // is the exception to the rule above rather than a hole in it — the dry run that HAS a brief
  // writes, and the next case is about that file.
  const dry = await pibar(["ask", "--dry-run", "--repo", repo], { brief: false });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(readLog(requestId(dry.stdout), true), /DRY RUN/);
  assert.deepEqual(recorded(), [], "a dry run wrote a state file");
  assert.equal(existsSync(join(home, "handoff")), false, "a dry run wrote a handoff");
});

test("a flag with no value is a bad call, not a crash from `set -u`", async () => {
  // `ask` reads its flags under `set -u`, and until the leg-flag work only `--measure` asked
  // whether a value was there: `pibar ask --role` at the end of a line died with bash's
  // `unbound variable`, which is a crash where the header promises exit 2 and a reason. The
  // pen (`pibar handoff`) already answers this way — same words, pinned in
  // handoff-write.test.mjs — so this is one rule for the verb that had ten unguarded flags,
  // three of them new with the leg flags. Nothing is written and no engine is asked, either.
  for (const flag of ["--role", "--task", "--handoff", "--repo", "--deadline", "--temp",
                      "--session", "--em-provider", "--ed-provider", "--ed-model"]) {
    const r = await pibar(["ask", flag], { brief: false });
    assert.equal(r.status, 2, `${flag} at the end did not answer 2: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`${flag} wants a value`),
                 `${flag}: the refusal did not name the flag`);
    assert.deepEqual(recorded(), [], `${flag} left a state file behind`);
    assert.deepEqual(swapVerbs(), [], `${flag} asked the box for an engine verb`);
  }
});

test("a dry run WITH a brief emits the handoff, and the frozen checker accepts the bytes", async () => {
  // `--dry-run` is not a preview OF a write, it IS the write — at a name that cannot
  // be mistaken for a sent one. §4 is a READING, so the only dry run that can fill it is one
  // that takes it: the measures run HERE, pre-swap, while the box still answers.
  //
  // What the emitted file has to be is one thing: the bytes the boundary will accept. The
  // checker below is the SAME frozen program `run` asks at the swap, asked here about the file
  // this verb wrote — a dry run whose handoff fails `check` advertises a brief the leg refuses,
  // which is the one promise a preview is not allowed to break.
  const repo = mkRepo();
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                          { brief: false });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  const id = requestId(dry.stdout);
  const file = join(home, "handoff", `dry-${id}.md`);

  // The path is in the log, in the writer's own words: a run you did not watch is read back
  // from its log, and "it wrote a handoff" without an address is not an address.
  assert.ok(readLog(id, true).includes(`wrote ${file} (`),
            `the dry log does not name the file it wrote:\n${readLog(id, true)}`);

  const text = readFileSync(file, "utf8");
  // §0's `id:`, the `.md`, and the `.json` receipt are ONE thing named three ways, and the
  // name is the dry one: a dry run must never be able to take the live request's path.
  assert.ok(text.includes(`id: dry-${id}`), `§0's id is not the file's:\n${text}`);
  assert.match(text, /^- inherited: \.gate/m, `§4 did not come from the repo's gate:\n${text}`);

  // THE GATE. `handoff.py check` over the emitted bytes, in the repo their pointers point into.
  const checked = spawnSync(PY, [join(REPO, "lib", "handoff.py"), "check", file, "--repo", repo],
                            { encoding: "utf8" });
  assert.equal(checked.status, 0, `${checked.stdout}${checked.stderr}`);

  // The receipt beside it, naming the same resolved path: one write path, receipt included,
  // whatever verb is holding the pen.
  const receipt = readReceipt(`dry-${id}`);
  assert.equal(receipt.handoff.path, file, "the receipt receipts a different file");
  assert.equal(Number(receipt.handoff.bytes), readFileSync(file).length,
               "the receipt's byte count is not the file's");

  // And the two things a dry run does NOT produce: the record and the jobs. An empty `state/`
  // is the whole difference between this and a live ask, and the box was never touched.
  assert.deepEqual(recorded(), [], "a dry run wrote a state file");
  assert.deepEqual(swapVerbs(), [], "a dry run stopped or started the engine");
  assert.equal(served(), EM, "the box still serves the main leg");
});

test("a taken dry name answers its own code — 6, and the line names the NAME, not the body", async () => {
  // Two asks in one clock second are one handoff. The first dry run writes
  // dry-<id>.md and its receipt; an ask that lands in the SAME second computes the id
  // that handoff already took, and the pen refuses to overwrite — a correct refusal,
  // since §0's `id:`, the `.md` and the `.json` are one thing named thrice. But the
  // refusal used to answer 1, the linter's code, and a caller that branches on the code
  // read "fix your brief" out of a collision the brief never caused. The taken name
  // answers 6, and the line says so: the body is fine, the call is well-formed, the
  // NAME is not free.
  const repo = mkRepo();
  const first = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                            { brief: false });
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const id = requestId(first.stdout);
  const md = join(home, "handoff", `dry-${id}.md`);
  const before = readFileSync(md, "utf8");
  const receiptBefore = readFileSync(join(home, "handoff", `dry-${id}.json`), "utf8");

  // The clock seam answers the request-id format with the SAME second — the planted value
  // is the id minus its `r-` prefix, which `ask` adds itself — so this ask computes the
  // name the handoff above already carries.
  const second = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                             { brief: false, env: { FAKE_CLOCK_ID: id.slice(2) } });
  assert.equal(second.status, 6,
    `a taken name answered ${second.status}, not its own code:\n${second.stdout}${second.stderr}`);
  assert.match(second.stdout, /REFUSED  the NAME is taken \(exit 6\)/);
  assert.match(second.stdout, /already receipts/);
  assert.match(second.stdout, /NAME is taken, not the body — nothing new was written \(exit 6\)/);
  assert.equal(readFileSync(md, "utf8"), before, "the taken handoff is the bytes it was written as");
  assert.equal(readFileSync(join(home, "handoff", `dry-${id}.json`), "utf8"), receiptBefore,
               "the taken receipt is the record it was written as");
  assert.deepEqual(recorded(), [], "a dry run wrote a state file");
});

test("a stale or incomplete receipt answers 6 without claiming the handoff stands", async () => {
  const repo = mkRepo();
  const first = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                            { brief: false });
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const id = requestId(first.stdout);
  const md = join(home, "handoff", `dry-${id}.md`);
  const receipt = join(home, "handoff", `dry-${id}.json`);
  const receiptBefore = readFileSync(receipt, "utf8");

  // Stale: the handoff is gone, the receipt stands. The refusal must name
  // the receipt, not claim the handoff is there.
  rmSync(md);
  const stale = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                            { brief: false, env: { FAKE_CLOCK_ID: id.slice(2) } });
  assert.equal(stale.status, 6, stale.stdout + stale.stderr);
  assert.match(stale.stdout, /REFUSED  the NAME is taken \(exit 6\)/);
  assert.match(stale.stdout + stale.stderr, /stale receipt/);
  assert.doesNotMatch(stale.stdout, /the existing handoff and receipt stand/);
  assert.equal(existsSync(md), false, "the stale handoff must not be recreated");
  assert.equal(readFileSync(receipt, "utf8"), receiptBefore, "the stale receipt is untouched");

  // Incomplete: the receipt records no handoff.path. Same answer, same
  // honesty about what stands.
  rmSync(receipt);
  writeFileSync(receipt, "");
  const incomplete = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile],
                                 { brief: false, env: { FAKE_CLOCK_ID: id.slice(2) } });
  assert.equal(incomplete.status, 6, incomplete.stdout + incomplete.stderr);
  assert.match(incomplete.stdout + incomplete.stderr, /records no handoff\.path/);
  assert.doesNotMatch(incomplete.stdout, /the existing handoff and receipt stand/);
});

test("a dry run refuses what the live call would refuse, at the same exit code", async () => {
  // The dry run's whole claim is "this is what the real call does", and a call that answers 0
  // where the live one answers 1 is not a preview of it. A repo with a HEAD and NO gate has no
  // rung to fill §4, so the write path refuses — and the dry run refuses with it, at the same
  // code, with the same reasons, and still writes nothing.
  const bare = join(root, `repo-gateless-${(tick += 1)}`);
  mkdirSync(bare, { recursive: true });
  writeFileSync(join(bare, "README.md"), "# Fixture\n\nThe repo under review.\n");
  initRepo(bare);

  const dry = await pibar(["ask", "--dry-run", "--repo", bare, "--task", bodyFile],
                          { brief: false });
  const live = await pibar(["ask", "--repo", bare, "--task", bodyFile], { brief: false });
  assert.equal(dry.status, live.status, `dry answered ${dry.status}, live ${live.status}:\n${dry.stdout}`);
  assert.equal(dry.status, 1, `an empty §4 is the linter's answer, not a bad call:\n${dry.stdout}`);
  assert.match(dry.stdout, /REFUSED  the handoff was refused \(exit 1\)/);

  // Refused means refused, on both paths: no handoff, no receipt, no record.
  assert.equal(existsSync(join(home, "handoff")), false, "a refused dry run wrote a handoff");
  assert.deepEqual(recorded(), [], "a refused ask wrote a state file");
});

test("--print dumps the brief to stdout; with no brief there is nothing to dump", async () => {
  // The flag exists because §4's readings are the part the log lines cannot show, and the
  // file is a page of text: the log names the path, `--print` shows the artifact.
  const repo = mkRepo();
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile, "--print"],
                          { brief: false });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  const file = join(home, "handoff", `dry-${requestId(dry.stdout)}.md`);
  assert.ok(dry.stdout.includes(readFileSync(file, "utf8").trim()),
            `--print did not dump the brief it wrote:\n${dry.stdout}`);

  // The body-less dry run has no brief to dump, and says so instead of printing an empty block
  // that reads like a brief with nothing in it.
  resetHome();
  const bare = await pibar(["ask", "--dry-run", "--repo", repo, "--print"], { brief: false });
  assert.equal(bare.status, 0, bare.stdout + bare.stderr);
  assert.match(bare.stdout, /--print: nothing to print/);
  assert.equal(bare.stdout.includes("## 1. TASK"), false, "a body-less dry run printed a brief");

  // The LIVE verb prints too: the brief is written before anything is stopped, so "show me
  // what you are about to send" is answerable on the way to a swap, not only on a dry run.
  resetHome();
  const live = await pibar(["ask", "--repo", repo, "--print"]);
  assert.equal(live.status, 0, live.stdout + live.stderr);
  const liveFile = readState(requestId(live.stdout)).request.handoff_file;
  assert.ok(live.stdout.includes(readFileSync(liveFile, "utf8").trim()),
            `--print did not dump the brief the request now names:\n${live.stdout}`);
});

test("a dry run that ADOPTS a handoff writes nothing, and says which brief it read", async () => {
  // The adopted brief is already written — by another hand — so this call has nothing to
  // compose and nothing to measure: no file, no receipt, no rung run. The log says WHICH of
  // the three dry-run endings this is, because "DRY RUN" alone does not answer the question
  // the operator is actually asking, which is "did it write anything".
  const repo = mkRepo();
  const file = goodHandoff();
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--handoff", file],
                          { brief: false });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(readLog(requestId(dry.stdout), true), /DRY RUN.*adopted/);
  assert.equal(existsSync(join(home, "handoff")), false, "an adopted dry run wrote a handoff");
  assert.deepEqual(recorded(), [], "a dry run wrote a state file");
  assert.deepEqual(swapVerbs(), [], "a dry run stopped or started the engine");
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
