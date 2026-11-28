/**
 * The declaration (T4b.3b): the `--measure` ladder — ONE answer to "what goes in §4".
 *
 * Three rungs, in order, and the first that answers wins: a measure the caller DECLARED
 * (`label::command`, repeatable), else the gate the REPO declares (`.gate`, else
 * `scripts.test` in `package.json`), else NOTHING — which `--no-measure` says is meant.
 * The resolver lives in `lib/measure.py` and both verbs call it: `pibar handoff` writes
 * the file from its answer and `pibar ask` previews it, so the two cannot hold different
 * opinions about the same §4.
 *
 * What this suite is mostly about is what each rung is FORBIDDEN to do, because every rung
 * is a way to put a line in the one section the model may not write:
 *
 *   * rung 2 RUNS NOTHING. A `.gate` whose command would create a file is the pin: the
 *     ladder records WHERE the gate lives, and a ladder that executed the repo's command
 *     would be running a command nobody declared, in a directory the caller did not choose.
 *   * the marker line is the whole line. `- inherited: .gate` is the protocol's shape and
 *     the frozen linter waives the command rule only for a line that is nothing but the
 *     marker — so the gate's own command is reported to the human and never pasted into
 *     the record beside the stamp.
 *   * the file the marker names is CHECKED at the send, so a gate deleted between the
 *     write and the swap is a refusal, not a leg that cannot find its gate.
 *   * rung 3 waives the SEND and never the write. `--no-measure` composes an empty §4 and
 *     the frozen linter refuses it exactly as it refuses one that nobody meant: the pen
 *     writes nothing the linter refuses, and the waiver lives on the request instead.
 *   * the waiver at the boundary is the EMPTINESS and nothing else. `measure.py waived`
 *     reads the checker's own reasons, and §4 itself has to be what refuses — so a broken
 *     §1 behind an empty §4, and a thin §0 beside a §4 somebody typed out, both stay
 *     refused. A waiver that covers a whole check is a hole with a flag on it.
 *
 * No engine is started and no engine verb runs: the declared measures here are `printf`
 * and `true`, and the one case that could have created a file asserts that it did not.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const LIB = join(REPO, "lib");
const MEASURE = join(LIB, "measure.py");
const HANDOFF = join(LIB, "handoff.py");
const STATE = join(LIB, "state.py");
const PY = process.env.PY || "python3";

const SESSION = "11112222-3333-4444-5555-666677778888";

// A brief with no pointers and no bare numbers: the fixture repos this suite builds are
// three files deep on purpose, and a brief that cited `lib/handoff.py:1` would be refused
// for a missing pointer in every case that is about something else. `--scope HEAD` for the
// same reason — HEAD is a word, not a sha, and a fixture repo is not a git repo.
const BRIEF = `## 1. TASK

Review the ladder: the resolver that answers what goes in §4, in the repo named in the
front matter. The scope is the range there, and the gate ran before the send.

## 2. REASONING

- Two callers, one answer: a second resolver is a second opinion about the same §4, and
  the drift is invisible until one side of the swap decides differently.
- A gate the repo declares is a command named in the record, never inferred afterwards.

## 3. JOB

- Read the resolver against the pins, then the suite that names them.
- Out of scope: the engine, and the leg itself.

## 5. RULINGS

- Do not run an inherited gate: the second rung records where the command lives.
- A hand-typed §4 stays refused; do not soften the stamp rule.

## 6. NEXT

1. Fix every finding, commit the addressing, re-run the gate named in §3.
2. Reserved to dykzei: reintegrating into main.
`;

let root;
let brief;
let profiles;
let tick = 0;

before(() => {
  root = mkdtempSync(join(tmpdir(), "pibar-ladder-"));
  brief = join(root, "brief.md");
  writeFileSync(brief, BRIEF);
  profiles = join(root, "profiles.json");
  writeFileSync(profiles, JSON.stringify({
    profiles: {
      reviewer: { description: "review", deadlineMs: 9000000 },
    },
  }));
});

after(() => rmSync(root, { recursive: true, force: true }));

/** A repo under review, built from nothing: `{gate, pkg, dotOnly, pkgOnly}`. A fixture that
 *  inherited the real repo's `package.json` would answer rung 2 in every case in this file,
 *  which is the one thing a ladder suite cannot have. */
function mkRepo(what = {}) {
  tick += 1;
  const dir = join(root, `repo-${tick}`);
  mkdirSync(dir, { recursive: true });
  if (what.gate !== undefined) writeFileSync(join(dir, ".gate"), what.gate);
  if (what.pkg !== undefined) {
    writeFileSync(join(dir, "package.json"),
                  typeof what.pkg === "string" ? what.pkg : JSON.stringify(what.pkg));
  }
  return dir;
}

/** Ask the resolver. -> {status, out, err, json}, the last only when `--json` was asked. */
function ladder(args, over = {}) {
  const r = spawnSync(PY, [MEASURE, "ladder", ...args], {
    cwd: REPO, encoding: "utf8", env: process.env, ...over,
  });
  const out = { status: r.status, out: r.stdout, err: r.stderr };
  if (args.includes("--json")) out.json = JSON.parse(r.stdout);
  return out;
}

/** One call of the pen, into a home the case names. The home is NOT created: a case that
 *  ends in a refusal asserts the pen left it nonexistent, which it cannot do if the
 *  harness mkdir'd it first. */
function penIn(home, args, over = {}) {
  const { env, ...spawn } = over;
  return spawnSync(PIBAR, ["handoff", ...args], {
    cwd: REPO,
    encoding: "utf8",
    env: { ...process.env, PIBAR_HOME: home, PI_SESSION_ID: SESSION,
           PIBAR_DELEGATOR: profiles, ...env },
    ...spawn,
  });
}

function freshHome() {
  tick += 1;
  return join(root, `home-${tick}`);
}

/** The pen into a fresh home, with the brief and a scope: the three flags every case that
 *  gets as far as composing needs. */
function pen(args, over = {}) {
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", "HEAD", ...args], over);
  return { home, ...r };
}

const read = (path) => readFileSync(path, "utf8");

/** The one file with this suffix in the pen's directory — "exactly one" is part of what
 *  every case here pins. */
function only(dir, suffix) {
  const names = readdirSync(dir).filter((one) => one.endsWith(suffix));
  assert.equal(names.length, 1, `expected one ${suffix} in ${dir}: ${readdirSync(dir)}`);
  return join(dir, names[0]);
}

/** Write one handoff and hand back the home, the directory, the file, and the text. */
function wrote(args, over = {}) {
  const r = pen(args, over);
  assert.equal(r.status, 0, `the pen refused: ${r.stderr}`);
  const dir = join(r.home, "handoff");
  const md = only(dir, ".md");
  return { ...r, dir, md, text: read(md), receipt: only(dir, ".json") };
}

const receiptOf = (path) => {
  const r = spawnSync(PY, [STATE, "view", path], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

/** The second caller of the frozen linter: `pibar handoff FILE`, the lint mode. */
const lint = (file, repo) => spawnSync(PIBAR, ["handoff", file, "--repo", repo],
                                       { cwd: REPO, encoding: "utf8", env: process.env });

/** `handoff.py check` on a file, with its stderr kept — the classifier's input IS this
 *  stderr, so the cases feed it the checker's real words and not a paraphrase. */
function check(file, repo) {
  const r = spawnSync(PY, [HANDOFF, "check", file, "--repo", repo],
                      { cwd: REPO, encoding: "utf8", env: process.env });
  return { ...r, reasons: r.stderr.split("\n").filter(Boolean) };
}

const waived = (text) => spawnSync(PY, [MEASURE, "waived", "-"], {
  cwd: REPO, encoding: "utf8", env: process.env, input: text,
});

/** A handoff whose §4 is empty and whose §0 has no `gate:` — the shape rung 3 composes,
 *  written by hand so the cases about the BOUNDARY do not need a pen that refuses to write
 *  it. `extra` is appended to §1 to break something the waiver must not reach. */
function emptyHandoff(repo, { extra = "", state = "" } = {}) {
  tick += 1;
  const file = join(root, `handoff-${tick}.md`);
  writeFileSync(file, `---
id: r-ladder
role: reviewer
engine: ED/Splash:8100
parent_session: ${SESSION}
cwd: .
scope: [HEAD]
deadline_s: 60
---

## 1. TASK

Review the ladder in the repo named in the front matter.${extra ? ` ${extra}` : ""}

## 2. REASONING

- Two callers, one answer, and the drift is invisible until one side decides differently.

## 3. JOB

- Read the resolver against the pins.

## 4. STATE
${state ? `\n${state}\n` : ""}
## 5. RULINGS

- A hand-typed §4 stays refused.

## 6. NEXT

1. Fix every finding and re-run the gate named in §3.
`);
  return file;
}

// ───────────────────────────────────────────────────────────── the rungs, one by one

test("a declared measure is the first rung, and it wins over a gate the repo declares", () => {
  const repo = mkRepo({ gate: "npm test\n", pkg: { scripts: { test: "npm test" } } });
  const r = ladder(["--repo", repo, "--measure", "gate::printf 'gate-ok\\n'"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.out, /^rung: declared — 1 measure\(s\) in §4$/m, r.out);
  // The §4 line is the runner's own shape — command, status, stamp, wall — and the gate
  // file is not mentioned: rung 1 answered, so nothing is inherited beside it.
  assert.match(r.out, /- `printf 'gate-ok\\n' -> exit 0: gate-ok` at \d{4}-\d{2}-\d{2}T/, r.out);
  assert.doesNotMatch(r.out + r.err, /inherited/, "rung 1 must not also inherit a gate");
});

test("a declared measure splits on the FIRST `::`, because a command may legally carry one",
     () => {
  // R1-F4, the pin the row's round named as missing (untested before the move too, so this
  // is not new surface — it is surface that finally has a case). `grep -n 'A::B'` is a real
  // command with a real `::` inside it, and a splitter that took the LAST separator would
  // name half a program: the label would swallow the pipeline and the command would start
  // mid-string, so the reading recorded would be of a command nobody typed.
  const repo = mkRepo();
  const spec = "count::printf 'A::B\\n' | grep -c 'A::B'";
  const r = ladder(["--repo", repo, "--measure", spec, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const [record] = r.json.records;
  assert.equal(record.label, "count", r.stdout);
  assert.equal(record.command, "printf 'A::B\\n' | grep -c 'A::B'", r.stdout);
  // And the label stays OUT of the line — §4 is reproducible from the command alone, and a
  // second name for one command is a second source of truth about what ran.
  assert.deepEqual(r.json.lines, [record.line]);
  assert.match(record.line, /^- `printf 'A::B\\n' \| grep -c 'A::B' -> exit 0: 1` at /, record.line);
  assert.doesNotMatch(record.line, /count/, "the label is the caller's, not the record's");
});

test("a measure with no `::` is one command with no label, not a command missing half its name", () => {
  const repo = mkRepo();
  const r = ladder(["--repo", repo, "--measure", "printf 'bare\\n'", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const [record] = r.json.records;
  assert.equal(record.label, "", r.stdout);
  assert.equal(record.command, "printf 'bare\\n'", r.stdout);
});

test("with nothing declared, `.gate` is the second rung and §4 carries the marker line", () => {
  const repo = mkRepo({ gate: "npm test\n" });
  const r = ladder(["--repo", repo, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.rung, "inherited");
  // The line is the protocol's shape and the WHOLE line: the linter waives the command rule
  // only for a marker that is everything the line holds, so the gate's command — which the
  // resolver read — stays out of the record.
  assert.deepEqual(r.json.lines, ["- inherited: .gate"]);
  assert.equal(r.json.inherited, ".gate");
  assert.equal(r.json.gate_command, "npm test", "the command is read, to say the file names one");
});

test("the second rung records where the gate lives and RUNS nothing", () => {
  // The pin is a file: `.gate` holds a command that would create one, and the ladder is
  // asked twice (library and CLI) with the repo as its working directory. A rung that ran
  // the repo's command would be executing whatever a checked-in file says, on a path the
  // caller never chose, with no label and no stamp for the reading.
  const marker = join(root, "rung-2-ran-this");
  const repo = mkRepo({ gate: `touch ${marker}\n` });
  assert.equal(ladder(["--repo", repo]).status, 0);
  assert.ok(!existsSync(marker), "rung 2 executed the gate file it was only meant to name");
});

test("with no `.gate`, `scripts.test` in package.json is the gate", () => {
  // Roadmap N3: the command lives in `package.json`, not in a prose section. The marker
  // names the FILE, because that is the path the send can check.
  const repo = mkRepo({ pkg: { name: "x", scripts: { test: "node --test" } } });
  const r = ladder(["--repo", repo, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.rung, "inherited");
  assert.deepEqual(r.json.lines, ["- inherited: package.json"]);
  assert.equal(r.json.gate_command, "node --test");
  assert.deepEqual(r.json.looked, ["no .gate in the repo"],
    "what discovery tried comes back with the answer");
});

test("a `.gate` that names no command is not a gate, and the note says which it was", () => {
  // Blank or comments only: a placeholder somebody made. Inheriting it would put
  // `- inherited: .gate` in §4 for a gate that runs nothing — the quiet under-report §4
  // exists to prevent — so discovery falls through, and the note distinguishes "no .gate"
  // from "a .gate that says nothing", because they want different fixes.
  const blank = mkRepo({ gate: "# the gate\n\n" });
  const r = ladder(["--repo", blank]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^rung: none/m, r.out);
  assert.match(r.err, /\.gate holds no command line \(blank or comments only\)/, r.err);

  // …and the fall-through is real: the same blank `.gate` beside a declaring package.json
  // resolves to the package, not to nothing.
  const both = mkRepo({ gate: "# nothing\n", pkg: { scripts: { test: "make check" } } });
  const down = ladder(["--repo", both, "--json"]);
  assert.equal(down.json.rung, "inherited");
  assert.equal(down.json.inherited, "package.json");
  assert.deepEqual(down.json.looked, [".gate holds no command line (blank or comments only)"]);
});

test("a package.json with no scripts.test, and one that is not JSON, are notes and not crashes", () => {
  const noTest = mkRepo({ pkg: { name: "x", scripts: {} } });
  assert.match(ladder(["--repo", noTest]).err, /package\.json declares no scripts\.test/);

  // A repo mid-edit has a truncated package.json. The ladder's answer is still "no gate
  // here"; a traceback would be read as the tool failing instead of the repo answering.
  const broken = mkRepo({ pkg: '{"name": "x", "scripts": {"test": ' });
  const r = ladder(["--repo", broken]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, /package\.json is not JSON/, r.err);
  assert.doesNotMatch(r.err, /Traceback/, r.err);
});

test("nothing declared and nothing to inherit is rung three, and the advice answers it", () => {
  const repo = mkRepo();
  const r = ladder(["--repo", repo]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^rung: none — nothing to put in §4$/m, r.out);
  // All three ways, named: a writer who reads only this refusal can act on it.
  assert.match(r.err, /§4 would be EMPTY/, r.err);
  assert.match(r.err, /--measure "label::command"/, r.err);
  assert.match(r.err, /`\.gate`, or `scripts\.test`/, r.err);
  assert.match(r.err, /--no-measure/, r.err);
  // And the refusal says what was LOOKED FOR, in the repo it looked.
  assert.match(r.err, /no \.gate in the repo; no package\.json in the repo/, r.err);
});

test("`--no-measure` answers rung three with the waiver, and says whose waiver it is", () => {
  const repo = mkRepo();
  const r = ladder(["--repo", repo, "--no-measure"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.out, /^rung: waived — §4 is empty on purpose/m, r.out);
  // The sentence that keeps the flag from being read as a licence to write.
  assert.match(r.out, /the pen still writes nothing the linter refuses/i, r.out);
  assert.deepEqual(ladder(["--repo", repo, "--no-measure", "--json"]).json.lines, [],
    "the waiver puts no line in §4 — the emptiness is the answer");
});

// ─────────────────────────────────────────────────────────── the pen, through the ladder

test("an inherited gate composes a §4 the frozen linter accepts, in a fixture repo", () => {
  const repo = mkRepo({ gate: "npm test\n" });
  const { md, text, receipt } = wrote(["--repo", repo]);

  assert.match(text, /^## 4\. STATE\n\n- inherited: \.gate$/m, text);
  // §0's gate is DERIVED from the rung too: the file, with no arrow and no status, because
  // rung 2 ran nothing — a `gate:` that read like a reading is the second claim that goes
  // stale, and this repo has one already in §4.
  assert.match(text, /^gate: inherited: \.gate$/m, text);

  // The SECOND caller of the linter, on the bytes that were written: "the pen says ok" and
  // "the leg says ok" are one fact.
  const checked = lint(md, repo);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /sections=6\x1Fstate=1/, checked.stdout);

  // And the receipt's stamp is the marker, as the file carries it: an inherited §4 carries
  // no moment, and a receipt that invented one would date the write from nothing.
  assert.equal(receiptOf(receipt).handoff.stamped, "inherited: .gate");
});

test("a gate file gone by the send refuses: the record names a gate the leg cannot run", () => {
  // The hazard is the gap between the write and the swap, and the frozen linter is the one
  // that closes it — rung 2 checks existence at the send, not at the write, and this is the
  // case that says so.
  const repo = mkRepo({ gate: "npm test\n" });
  const { md } = wrote(["--repo", repo]);
  rmSync(join(repo, ".gate"));

  const checked = lint(md, repo);
  assert.equal(checked.status, 1, read(md));
  assert.match(checked.stderr, /inherited: \.gate is not a file the leg can run/, checked.stderr);
});

test("no measure and no gate file: the pen refuses with the three answers, and writes nothing", () => {
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", "HEAD", "--repo", mkRepo()]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /nothing was declared and the repo declares no gate/, r.stderr);
  assert.match(r.stderr, /declare the reading/, r.stderr);
  // Refused BEFORE composing: the pen has no §4 to write, so it does not write a file, a
  // receipt, or the directory that would hold them.
  assert.ok(!existsSync(home), "a refusal created the pen's home");
});

test("`--no-measure` composes an empty §4 and the frozen linter still refuses it", () => {
  // The rung 3 pin, and the one that keeps the flag honest: nothing makes an empty §4
  // sendable, so the pen composes it, is refused by the same program that gates a sent
  // file, and writes nothing. What `--no-measure` buys is the SEND's waiver — recorded on
  // the request, not in a flag nobody re-reads — and the message has to say so, or the
  // reader concludes the flag is broken.
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", "HEAD", "--repo", mkRepo(),
                         "--no-measure"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /§4 STATE \(line \d+ of the composed handoff[^)]*\) is empty/, r.stderr);
  assert.match(r.stderr, /front matter has no gate/, r.stderr);
  assert.match(r.stderr, /the waiver is the SEND's/i, r.stderr);
  assert.match(r.stderr, /pibar ask --no-measure/, r.stderr);
  assert.ok(!existsSync(home), "the pen wrote a handoff the linter refused");
});

test("`--measure` beside `--no-measure` is a bad call, and nothing is measured or written", () => {
  // One question, two opposite answers. A pen that ran the declared measures AND recorded
  // a waiver would leave a record saying both that something was measured and that the
  // emptiness was meant.
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", "HEAD", "--repo", mkRepo(),
                         "--no-measure", "--measure", "gate::true"]);
  assert.equal(r.status, 2, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /opposite answers/, r.stderr);
  assert.ok(!existsSync(home));
});

test("rung one still runs through the pen: the declared reading is what §4 holds", () => {
  // The ladder did not replace the runner; it decides WHEN the runner is asked. In a repo
  // that declares a gate, a declared measure wins and §4 keeps its stamp, its status, and
  // the gate line the kernel answered.
  const repo = mkRepo({ gate: "npm test\n" });
  const { text, receipt } = wrote(["--repo", repo, "--measure", "gate::printf 'gate-ok\\n'"]);
  assert.match(text, /^gate: printf 'gate-ok\\n' -> exit 0$/m, text);
  assert.match(text, /- `printf 'gate-ok\\n' -> exit 0: gate-ok` at \d{4}-\d{2}-\d{2}T/, text);
  assert.doesNotMatch(text, /- inherited:/, text);
  assert.match(receiptOf(receipt).handoff.stamped, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
});

// ─────────────────────────────────────────────────── the waiver at the boundary check

test("the emptiness pair is waived, from the checker's own words", () => {
  // Fed the REAL stderr of `handoff.py check` on a real empty-§4 handoff: the classifier's
  // patterns are anchored on the linter's wording, so a paraphrase in this case would pass
  // while the boundary failed.
  const repo = mkRepo();
  const checked = check(emptyHandoff(repo), repo);
  assert.equal(checked.status, 1);
  assert.equal(checked.reasons.length, 2, checked.stderr);

  const r = waived(checked.stderr);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /^waived: /, r.stdout);
});

test("emptiness beside a broken section is NOT waived, and the other fault is named", () => {
  // The Q3 ruling: emptiness is detected separately from broken. A waiver that swallowed
  // the whole check would send a broken §1 to a leg with the engine already stopped, and
  // afterwards the emptiness and the breakage are indistinguishable.
  const repo = mkRepo();
  const checked = check(emptyHandoff(repo, { extra: "Twelve findings, 12 of them unmeasured." }),
                        repo);
  assert.equal(checked.status, 1);
  assert.ok(checked.reasons.some((one) => /§4 STATE .* is empty/.test(one)), checked.stderr);
  assert.ok(checked.reasons.some((one) => /number with no command/.test(one)), checked.stderr);

  const r = waived(checked.stderr);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /not waived: line \d+ \(§1 TASK\)/, r.stderr);
  assert.match(r.stderr, /does not reach them/, r.stderr);
});

test("a thin §0 beside a §4 somebody filled in is not waived: §4 is not what refuses", () => {
  // The waiver says NOTHING WAS MEASURED. Here something is in §4 — typed, stamped, and
  // nobody's measurement — and the only refusal is the missing `gate:`. Waiving that would
  // turn a flag about emptiness into a pass for a thin front matter.
  const repo = mkRepo();
  const file = emptyHandoff(repo, {
    state: "- `npm test -> exit 0: ok` at 2027-01-01T00:00:00Z (wall 1.00s)",
  });
  const checked = check(file, repo);
  assert.equal(checked.status, 1);
  assert.deepEqual(checked.reasons.filter((one) => /§4 STATE/.test(one)), [], checked.stderr);

  const r = waived(checked.stderr);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /§4 is not what refuses this handoff/, r.stderr);
});

test("a refusal with no reasons is not waived: a crash is not an emptiness", () => {
  const r = waived("\n\n");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /no reasons at all/, r.stderr);
  assert.match(r.stderr, /crash to read/, r.stderr);
});

test("the waiver is asked of a file too, because the boundary keeps the checker's stderr in one", () => {
  const repo = mkRepo();
  const checked = check(emptyHandoff(repo), repo);
  const err = join(root, "boundary.err");
  writeFileSync(err, checked.stderr);
  const r = spawnSync(PY, [MEASURE, "waived", err], { cwd: REPO, encoding: "utf8" });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);

  // A path that cannot be read is exit 2 — the checker's absence is not a verdict, and a
  // boundary that read it as "not waived" would refuse a handoff for the tool's own error.
  const missing = spawnSync(PY, [MEASURE, "waived", join(root, "nope.err")],
                            { cwd: REPO, encoding: "utf8" });
  assert.equal(missing.status, 2, missing.stdout);
  assert.match(missing.stderr, /cannot read the reasons/, missing.stderr);
});
