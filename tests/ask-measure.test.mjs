/**
 * T4b.3c1 — `ask --measure`: the declaration on the record, and a preview that NAMES.
 *
 * Two properties, and the second is the one this commit exists for:
 *
 *   * THE RECORD. Every `--measure` is recorded on the request as `request.measure.N`, one
 *     key per flag, in the order typed, verbatim — and verbatim means the TEXT: a bare
 *     `--measure true` is stored as the string `true`, not as a boolean that reads back as
 *     `True` (`state.py`'s coercion only keeps its own text). `ask` is a recorder, not a
 *     runner: the reading is taken later by the pen (`pibar handoff`), and a request that
 *     does not carry what was declared — or carries a re-typed version of it — is a request
 *     nobody can honour at any later verb.
 *
 *   * THE PREVIEW. `ask`'s §4 line used to come from `measure.py ladder`, which was honest
 *     only while `ask` could declare nothing — the only rung that execs was unreachable.
 *     Declare a measure and `ladder` runs it: a four-minute `npm test` inside the verb whose
 *     whole job is to say what would happen, in a directory the operator may not have
 *     chosen, before a swap that may not happen at all. So the PREVIEW calls `measure.py
 *     rung`, which walks the same three rungs in the same order and executes NONE of them.
 *     The pin is a declared measure whose command is `touch <file>`: the file is NOT there
 *     after a dry run that has no brief to compose.
 *
 * Since T4b.3c2b-ii the two halves of that sentence are different verbs, and since T4b.3c3
 * there are three calls to tell apart: a BODY-LESS dry run composes nothing, so it previews and
 * its marker stays absent; a dry run WITH a brief writes `handoff/dry-<id>.md`, and §4 is a
 * READING, so its measure runs; and so does the REAL `ask`, which composes the handoff it
 * records. "The preview runs nothing" and "`ask` measures nothing" are not the same claim, and
 * only the first one is true of a call that writes.
 *
 * What the preview CANNOT say is what §4 would contain — a §4 line is a reading with a
 * stamp, and a stamp is the time a command finished — so it names the command and prints no
 * line. The call that WRITES can, and does: a dry run logs §4's lines once its commands have
 * finished, which is the half of the handoff a preview was never able to show.
 *
 * The fixture repos carry a `.gate` and a commit (`tests/brief.mjs`): §4 has to be FILLABLE
 * for a handoff to be written at all, and §0's `scope:` is the repo's HEAD. `mkRepo(null)`
 * opts out of the gate for the cases whose subject IS rung 3.
 *
 * No engine is started and no engine verb runs: the declared measures are `printf` and
 * `touch`, and the one case that names `splash-ctl` is refused before the record is written.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt, initRepo, withBrief } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const MEASURE = join(REPO, "lib", "measure.py");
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
  root = mkdtempSync(join(tmpdir(), "pibar-ask-measure-"));
  engineState = join(root, "engine");
  mkdirSync(engineState);
  writeFileSync(join(root, "reviewer-prompt.md"), "You are the reviewer delegate.\n");
  writeFileSync(join(root, "profiles.json"), JSON.stringify({
    profiles: { reviewer: { description: "review", deadlineMs: 9000000 } },
  }));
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
    // The declaration file a leg's key is resolved from (PM1.a): the fixture, so no
    // case authenticates with the operator's key and no edit to the box's models.json
    // can fail the suite for a reason no case is about.
    PIBAR_MODELS_JSON: join(REPO, "tests", "fixtures", "models.json"),
    // EM1.d: the capabilities file — the same hermeticity the models file carries.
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

// Async because the fake engine is an IN-PROCESS server: a synchronous spawn blocks the
// event loop that answers it, and every case then reads "no engine answers".
// `brief: false` opts out of the default body, for the cases whose subject is a call that
// names no brief or names its own.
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

const run = (id) => pibar(["run", id]);

const requestId = (text) => {
  const match = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(match, `no request id in:\n${text}`);
  return match[0];
};

// "What does the record say" is a question for `state.py`: the merge of base + facts + lease
// is the one place the layout is known, and a test that re-implemented it would be reading
// its own logic instead of the product's.
const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)],
                      { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const readLog = (id, dry = false) =>
  readFileSync(join(home, "log", `${dry ? "dry-" : ""}${id}.log`), "utf8");

// A refused call can return before the state dir is ever created, so "what was recorded"
// includes the answer "there is no state dir".
const recorded = () =>
  (existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : []);

/**
 * A repo `ask` can be asked over: a commit for §0's `scope:`, and a gate so §4 is FILLABLE —
 * since c2b-ii every live `ask` writes a handoff, and a repo that answers no rung writes
 * nothing, which is not what a `--measure` case is about.
 *
 * The gate does NOT answer rung 2 out from under a declaration: rung 1 wins whenever a
 * measure is declared, and rung 2 runs nothing either way — it inherits the PATH. Pass
 * `mkRepo(null)` for the fixture that is gateless ON PURPOSE, which is the case whose subject
 * is rung 3 answering nothing.
 */
function mkRepo(gate = "printf ok\n") {
  tick += 1;
  const dir = join(root, `repo-${tick}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Fixture\n\nThe repo under review.\n");
  if (gate !== null) writeFileSync(join(dir, ".gate"), gate);
  return initRepo(dir);
}

/** A handoff whose §4 is empty and whose §0 has no `gate:` — the artifact the --no-measure
 *  waiver is for, used here to prove the waiver still reaches `run` through the record now
 *  that the same verb records measures beside it. */
function emptyHandoffFile() {
  tick += 1;
  const file = join(root, `handoff-${tick}.md`);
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

Review the conductor in the repo named in the front matter.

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

/** Ask the resolver directly — the same CLI `ask` calls, so a case can pin the two verbs
 *  disagree in exactly one place and nowhere else. */
function rung(args, over = {}) {
  const r = spawnSync(PY, [MEASURE, "rung", ...args], {
    cwd: REPO, encoding: "utf8", env: process.env, ...over,
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

// ------------------------------------------------------------------ the record

test("every --measure is recorded as request.measure.N, one per flag, in the order typed", async () => {
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo,
                             "--measure", "unit::printf unit",
                             "--measure", "lint::printf lint",
                             "--measure", "printf bare"]);
  assert.equal(asked.status, 0, asked.stderr);
  const state = readState(requestId(asked.stdout));
  assert.deepEqual(state.request.measure, {
    1: "unit::printf unit",
    2: "lint::printf lint",
    3: "printf bare",
  }, "the declaration is on the request or nowhere — a later verb has no other source");
});

test("a spec is recorded verbatim, including a `::` that belongs to the command", async () => {
  // The split is the resolver's (`measure.split_measure`, FIRST `::` only) and `ask` must
  // not re-do it: a record that stored half a command would have the pen run something else.
  const repo = mkRepo();
  const spec = "grep::grep -n 'A::B' src.rs";
  const asked = await pibar(["ask", "--repo", repo, "--measure", spec]);
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(readState(requestId(asked.stdout)).request.measure["1"], spec);
});

test("a request with no --measure records no measure keys at all", async () => {
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo]);
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(readState(requestId(asked.stdout)).request.measure, undefined,
               "an empty subtree is not the same as a measure nobody declared");
});

// ------------------------------------------------------------------ the preview

test("the preview names the declared rung and the command it would run", async () => {
  const repo = mkRepo("npm test\n");
  const dry = await pibar(["ask", "--dry-run", "--repo", repo,
                           "--measure", "gate::npm test"]);
  assert.equal(dry.status, 0, dry.stderr);
  const log = readLog(requestId(dry.stdout), true);
  assert.match(log, /§4\s+rung: declared/, `rung 1 must win over the repo's own gate:\n${log}`);
  assert.match(log, /would run \[gate\]: `npm test`/, log);
});

test("the preview runs nothing; every ask that WRITES a handoff runs the measure", async () => {
  // `touch` is the command, so the proof is a file, and the three calls answer it three ways:
  //
  //   * the BODY-LESS dry run has nothing to compose, so the write path never runs: it names
  //     the command and executes nothing, and its marker stays absent. A preview that ran a
  //     four-minute gate is not a preview;
  //   * the dry run WITH a brief WRITES a handoff, and §4 is a READING, so its measure runs
  //     and its marker is THERE (T4b.3c3: the dry run that fills §4 is the one that takes it);
  //   * the REAL `ask` composes the handoff it records, and its marker is there too. Since
  //     c2b-ii the live ask is a writer, and a handoff whose §4 names a reading no process
  //     took is the fiction the whole write path exists to prevent.
  const repo = mkRepo();
  const previewMarker = join(root, "preview-none-marker");
  const preview = await pibar(["ask", "--dry-run", "--repo", repo,
                               "--measure", `make::touch ${previewMarker}`]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.ok(/rung: declared/.test(readLog(requestId(preview.stdout), true)));
  assert.equal(existsSync(previewMarker), false,
               "the body-less preview EXECUTED the declared measure");

  resetHome();
  const dryMarker = join(root, "preview-dry-marker");
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile,
                           "--measure", `make::touch ${dryMarker}`], { brief: false });
  assert.equal(dry.status, 0, `${dry.stdout}${dry.stderr}`);
  assert.equal(existsSync(dryMarker), true,
               "a dry run wrote a handoff whose §4 names a reading no process took");

  resetHome();
  const liveMarker = join(root, "preview-live-marker");
  const asked = await pibar(["ask", "--repo", repo, "--measure", `make::touch ${liveMarker}`]);
  assert.equal(asked.status, 0, `${asked.stdout}${asked.stderr}`);
  assert.equal(existsSync(liveMarker), true,
               "`ask` recorded a measure its handoff never took — §4 claims a reading nobody ran");
  // The reading is in the handoff, with a stamp beside it — which is what the preview cannot
  // print and this verb can, because by now the command has actually finished.
  const id = requestId(asked.stdout);
  const handoff = readFileSync(readState(id).request.handoff_file, "utf8");
  const stateLine = `- \`touch ${liveMarker} -> exit 0\` at `;
  const at = handoff.indexOf(stateLine);
  assert.ok(at >= 0, `§4 has no line for the reading this ask took:\n${handoff}`);
  assert.match(handoff.slice(at + stateLine.length), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/,
               "the §4 line carries no stamp, so it is a claim about a reading, not one");
  // And the declaration is still on the record, because recording is what this verb does.
  assert.equal(readState(id).request.measure["1"], `make::touch ${liveMarker}`);
});

test("the preview prints no §4 line; the dry run that writes one prints it", async () => {
  // A §4 line is a reading with a stamp, and a stamp is the time a command finished. A
  // preview that printed one would be the tool writing down a measurement that did not
  // happen — the exact fiction §4's stamp rule exists to make impossible.
  //
  // The dry run that HAS a brief is not a preview of that section: it runs the measure to fill
  // the file, and its log prints the lines the file carries — which is the half the preview
  // could never show, and the reason anyone runs a dry run before a swap.
  const repo = mkRepo();
  const bare = await pibar(["ask", "--dry-run", "--repo", repo,
                            "--measure", "unit::printf hello"]);
  assert.equal(bare.status, 0, bare.stderr);
  const preview = readLog(requestId(bare.stdout), true);
  assert.doesNotMatch(preview, /at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/,
                      `a preview printed a stamped §4 line:\n${preview}`);
  assert.doesNotMatch(preview, /-> exit /, `a preview printed a reading:\n${preview}`);

  resetHome();
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--task", bodyFile,
                           "--measure", "unit::printf hello"], { brief: false });
  assert.equal(dry.status, 0, `${dry.stdout}${dry.stderr}`);
  const log = readLog(requestId(dry.stdout), true);
  assert.match(log, /-> exit /, `the dry run logged no reading for the measure it ran:\n${log}`);
  assert.match(log, /at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/,
               `the §4 lines in the dry log carry no stamp:\n${log}`);
});

test("the preview still answers the rungs it shares with the writer, identically", async () => {
  // Rungs 2 and 3 run nothing either way, so the preview's answer IS the writer's answer.
  const gated = mkRepo("npm test\n");
  const inherited = await pibar(["ask", "--dry-run", "--repo", gated]);
  assert.equal(inherited.status, 0, inherited.stderr);
  assert.match(readLog(requestId(inherited.stdout), true),
               /§4\s+rung: inherited — §4 will carry `- inherited: \.gate`/);

  const gateless = mkRepo(null);
  const waived = await pibar(["ask", "--dry-run", "--repo", gateless, "--no-measure"]);
  assert.equal(waived.status, 0, waived.stderr);
  assert.match(readLog(requestId(waived.stdout), true), /§4\s+rung: waived/);
});

// ------------------------------------------------- a declaration that cannot be taken

test("a measure naming an engine verb is refused before the record is written", async () => {
  // The runner refuses it before exec, so the preview knows without running (`precheck` is
  // the same four checks), and `ask` refuses the WHOLE ask: a record holding a measure no
  // process can ever take is the fiction the record exists to avoid, and the pen would
  // bounce it after the brief was typed.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--measure", "gate::splash-ctl up 8100"]);
  assert.equal(asked.status, 2, `expected a refusal:\n${asked.stdout}${asked.stderr}`);
  const log = readLog(requestId(asked.stdout), false);
  assert.match(log, /refused before exec: the command names engine control/, log);
  assert.match(log, /REFUSED  a declared measure cannot be taken/, log);
  assert.deepEqual(recorded(), [], "a refused ask leaves nothing to reconcile");
});

test("a dry run with measures writes no state file", async () => {
  // The record is what makes a request, and a dry run makes none. It DOES write a handoff when
  // it has a brief (ask-handoff.test.mjs puts those bytes through `handoff.py check`), and the
  // receipt beside it — `state/` stays empty either way, which is the whole difference between
  // this call and the live one.
  const repo = mkRepo();
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--measure", "unit::true"]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(recorded(), [], "a dry run leaves nothing behind");
});

// ------------------------------------------------------------------ bad calls

test("--measure and --no-measure are refused together, and nothing is recorded", async () => {
  // One question, two opposite answers: a record carrying both says a reading was taken AND
  // that the emptiness was meant, and the reader at the boundary cannot tell which happened.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--measure", "unit::true", "--no-measure"]);
  assert.equal(asked.status, 2);
  assert.match(asked.stderr, /opposite answers/);
  assert.deepEqual(recorded(), []);
});

test("--measure with --handoff is refused: the adopted file already carries its §4", async () => {
  // §4 is not mutable after the send, so a measure recorded beside an adopted handoff is a
  // reading the record claims and nothing ever took.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--handoff", emptyHandoffFile(),
                             "--measure", "unit::true"]);
  assert.equal(asked.status, 2);
  assert.match(asked.stderr, /records a reading that never runs/);
  assert.deepEqual(recorded(), []);
});

test("a blank --measure is refused: a flag that names no command", async () => {
  // One rule, one home. The resolver owns what a spec may contain (`precheck` answers an
  // empty command), so the verb carries no blank check of its own — and U+00A0 and U+2003 are
  // pinned because bash's `[:space:]` in the C locale does not know them while Python's
  // `strip()` does: a verb-side check would have let those through to a record holding a
  // measure that names no command.
  const repo = mkRepo();
  for (const spec of ["   ", "", "\t", "\u00a0", " \u2003 "]) {
    resetHome();
    const asked = await pibar(["ask", "--repo", repo, "--measure", spec]);
    assert.equal(asked.status, 2, `expected a refusal for ${JSON.stringify(spec)}`);
    assert.match(asked.stdout, /a measure command is empty/,
                 `the resolver's reason is missing for ${JSON.stringify(spec)}`);
    assert.match(asked.stdout, /REFUSED  a declared measure cannot be taken/);
    assert.deepEqual(recorded(), [], `${JSON.stringify(spec)} was recorded`);
  }
});

test("a bad spec outranks a bad repo, so a bad spec is never recorded", async () => {
  // The order is the caller's contract: a spec verdict is exit 1, which refuses the ask, and a
  // missing --repo is exit 2, which does not. Answer 2 for a folded spec and the request is
  // recorded with a spec the record cannot hold — `state.py get` would read it back as two
  // lines, and c2 would hand two measures to a verb that asked for one.
  const missing = join(root, "no-such-repo-either");
  const asked = await pibar(["ask", "--repo", missing, "--measure", "a::printf x\nprintf y"]);
  assert.equal(asked.status, 2, `${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /a measure spec is one line and holds no field separator/);
  assert.match(asked.stdout, /REFUSED  a declared measure cannot be taken/);
  assert.deepEqual(recorded(), [], "a folded spec was recorded beside a bad --repo");

  // Same order at the resolver itself: the spec reason answers 1, not the ground's 2.
  const bad = rung(["--repo", missing, "--measure", "a::printf x\nprintf y"]);
  assert.equal(bad.status, 1, `expected the spec verdict, got ${bad.status}: ${bad.err}`);
  const blank = rung(["--repo", missing, "--measure", ""]);
  assert.equal(blank.status, 1, `expected the spec verdict, got ${blank.status}`);
  assert.match(blank.err, /a measure command is empty/);

  // A MIX is answered in full: the spec that is fine still gets its `would` line, and the rung
  // line names WHICH spec was refused rather than sweeping the declaration away.
  const mixed = rung(["--repo", missing, "--measure", "good::printf x",
                      "--measure", "bad::printf a\nprintf b"]);
  assert.equal(mixed.status, 1, `${mixed.out}${mixed.err}`);
  assert.match(mixed.err, /measure #2/, `the refused spec is not the one the caller typed:\n${mixed.err}`);
  assert.match(mixed.out, /a declared spec was refused before the repo was read/);
  assert.match(mixed.out, /would run \[good\]: `printf x`/,
               `the good spec lost its would line:\n${mixed.out}`);
  assert.doesNotMatch(mixed.out, /printf a/, "a refused spec was reported as a would-run");
});

test("a spec holding a line or field separator is refused, and nothing is recorded", async () => {
  // The rule is the RESOLVER's (`measure.split_measure` owns one-line-and-one-field) and the
  // verb refuses the ask off its reason, so there is one character list in the repo. Every
  // separator `BREAK` counts is pinned, not just `\n`: U+2028 is a line break to the
  // resolver's own regex and to `compose`, and it hides in the LABEL, where a command-only
  // check never looks — which is exactly where the record would be split in two.
  const repo = mkRepo();
  const cases = [
    "a::printf one\nprintf two",      // \n in the command
    "a\u2028b::printf x",             // U+2028 in the label
    "a\u2029b::printf x",             // U+2029 in the label
    "a\rb::printf x",                 // CR anywhere
    "a\u001fb::printf x",             // the 0x1f field separator
    "a::printf\u001fx",               // …and in the command
  ];
  for (const spec of cases) {
    resetHome();
    const asked = await pibar(["ask", "--repo", repo, "--measure", spec]);
    assert.equal(asked.status, 2, `expected a refusal for ${JSON.stringify(spec)}`);
    assert.match(asked.stdout, /one line and holds no field separator/,
                 `the resolver's reason is missing for ${JSON.stringify(spec)}`);
    assert.match(asked.stdout, /REFUSED  a declared measure cannot be taken/);
    assert.deepEqual(recorded(), [], `${JSON.stringify(spec)} was recorded`);
  }
});

test("a spec is stored as TEXT even when it parses as a number or a bool", async () => {
  // The verbatim claim, pinned on the shapes that used to break it. `state.py` coerces what
  // parses, so a bare `--measure true` was stored as the JSON boolean and read back as
  // `True` — a different command than the one declared, and silent until the pen (c2) reads
  // the record and execs it. §4 stamps the command from the record, so a record that
  // re-writes a command is the fiction the section exists to prevent.
  const repo = mkRepo();
  const specs = ["true", "false", "007", "1e5", "+5", "1_0"];
  const asked = await pibar(["ask", "--repo", repo,
                             ...specs.flatMap((spec) => ["--measure", spec])]);
  assert.equal(asked.status, 0, asked.stderr);
  const measure = readState(requestId(asked.stdout)).request.measure;
  assert.deepEqual(measure, { 1: "true", 2: "false", 3: "007", 4: "1e5", 5: "+5", 6: "1_0" },
                   "the record holds a different value than the flag carried");
  for (const [key, value] of Object.entries(measure)) {
    assert.equal(typeof value, "string", `request.measure.${key} is a ${typeof value}`);
  }
});

test("a spec that starts with a dash is a command, not an option of the resolver", async () => {
  // `--measure VALUE` lets argparse read a `-…` spec as its own option and answer "expected
  // one argument", which blames the resolver for the shape of a command. The `=` form takes
  // it as a value, and the preview names it.
  const repo = mkRepo();
  const dry = await pibar(["ask", "--dry-run", "--repo", repo, "--measure", "-printf x"]);
  assert.equal(dry.status, 0, `${dry.stdout}${dry.stderr}`);
  const log = readLog(requestId(dry.stdout), true);
  assert.match(log, /would run: `-printf x`/, log);
  assert.doesNotMatch(log, /expected one argument/, log);
});

test("the resolver failing on the ground is not a bad MEASURE — and it is still a bad CALL", async () => {
  // Exit 1 is the only code that is a verdict ABOUT a measure; 2 is a bad call and 3 an
  // internal error, so the PREVIEW does not refuse the ask off a 2: the declaration is
  // exactly what was typed, and the log says UNPREVIEWED rather than accusing a measure of a
  // missing directory.
  //
  // What moved in c2b-ii is what happens NEXT. `ask` now composes the handoff it records, and
  // the write path needs the same repo to measure in and resolve pointers against, so
  // `publish.py` answers the missing `--repo` with its own 2 and the whole ask refuses. That
  // is the honest order, not a regression: a request recorded against a repo that is not
  // there is a request whose §4 can never be filled and whose pointers resolve nowhere.
  const missing = join(root, "no-such-repo");
  const asked = await pibar(["ask", "--repo", missing, "--measure", "unit::printf hi"]);
  assert.equal(asked.status, 2, `${asked.stdout}${asked.stderr}`);
  const log = asked.stdout;
  assert.match(log, /is not a directory/, log);
  assert.match(log, /UNPREVIEWED/, log);
  assert.doesNotMatch(log, /REFUSED  a declared measure cannot be taken/, log);
  assert.match(log, /REFUSED  the handoff was refused \(exit 2\)/);
  assert.deepEqual(recorded(), [], "a request was recorded against a repo that is not a directory");
});

test("--measure with no value is a bad call, not an empty declaration", async () => {
  // The parser's own refusal, which lands before a brief is even asked about — so this case
  // opts out of the default body: appending one would GIVE `--measure` a value and answer a
  // different question than the one the case asks.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--measure"], { brief: false });
  assert.equal(asked.status, 2);
  assert.match(asked.stderr, /wants LABEL::COMMAND/);
  assert.deepEqual(recorded(), []);
});

// ------------------------------------------------- the waiver still reaches `run`

test("--no-measure still reaches `run` through the record, unchanged", async () => {
  // The other half of the verb's record, pinned so this commit cannot be the one that quietly
  // moved the waiver off the request: `run` reads `request.no_measure` at the boundary and
  // waives the emptiness for THAT request alone.
  const repo = mkRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const state = readState(id);
  assert.equal(state.request.no_measure, 1);
  assert.equal(state.request.measure, undefined);

  const ran = await run(id);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /WAIVED  §4 empty by request \(request\.no_measure=1\)/, log);
  assert.equal(readState(id).phase, "done");
});

// ------------------------------------------------------ the resolver's two verbs

test("rung names what ladder runs: the same measure, one file, one difference", async () => {
  // The pair the whole split is for, at the resolver itself. Same repo, same spec:
  //   * `rung` (the preview's) leaves the file ABSENT and prints the command;
  //   * `ladder` (the pen's) creates it, because that is the verb a gate is meant to run.
  // If these two ever agree on more than the rung name, the preview is lying or the writer
  // is not measuring.
  const repo = mkRepo();
  const marker = join(repo, "rung-marker");
  const spec = `make::touch ${marker}`;

  const preview = rung(["--repo", repo, "--measure", spec, "--json"]);
  assert.equal(preview.status, 0, preview.err);
  const answer = JSON.parse(preview.out);
  assert.equal(answer.rung, "declared");
  assert.equal(answer.ran, false);
  assert.deepEqual(answer.would, [{ label: "make", command: `touch ${marker}` }]);
  assert.deepEqual(answer.lines, [], "a preview holds no §4 lines");
  assert.equal(existsSync(marker), false, "`rung` EXECUTED the measure it was naming");

  const text = rung(["--repo", repo, "--measure", spec]);
  assert.match(text.out, /rung: declared — 1 measure\(s\) WOULD run/);
  assert.match(text.out, new RegExp(`would run \\[make\\]: \`touch ${marker}\``));

  const pen = spawnSync(PY, [MEASURE, "ladder", "--repo", repo, "--measure", spec],
                        { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(pen.status, 0, pen.stderr);
  assert.match(pen.stdout, /rung: declared — 1 measure\(s\) in §4/);
  assert.equal(existsSync(marker), true, "`ladder` did not run the declared measure");
});

test("rung refuses the same specs the runner would, with nothing run", async () => {
  // The engine guard and the one-line rule are checks on the STRING, so the preview can say
  // "this would be refused" without executing it — and it must say it with the SAME words,
  // because `precheck` is one implementation for both verbs.
  const repo = mkRepo();
  const engine = rung(["--repo", repo, "--measure", "gate::splash-ctl status 8100"]);
  assert.equal(engine.status, 1);
  assert.match(engine.err, /refused before exec: the command names engine control/);

  const folded = rung(["--repo", repo, "--measure", "a::printf one\nprintf two"]);
  assert.equal(folded.status, 1);
  // The SPEC rule answers first, because a spec is checked before it is split: the message
  // names the spec, not the command. `measure.py run -- <command>` still hits the command
  // rule (`precheck`), which is where a folded command arrives without a spec around it.
  assert.match(folded.err, /a measure spec is one line and holds no field separator/);

  // And the rung is still `declared` with the reason beside it: the writer's answer to the
  // same call is the same refusal, not a silent drop.
  assert.match(engine.out, /rung: declared/);
});
