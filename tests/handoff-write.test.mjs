/**
 * The pen: write the handoff, and record that you did.
 *
 * `pibar handoff` grew a second mode beside the linter. Give it the brief SM wrote
 * (§1/§2/§3/§5/§6) and the measurements the caller declared (`label::command`), and it
 * runs those measures HERE — pre-swap, while the main engine is still resident and a gate
 * can still be run — composes §0 and §4 around the brief, asks the FROZEN `handoff.check`
 * about the composed bytes, and only then writes. The path is `measure.py` → `compose` →
 * `handoff.check` → write → receipt, and this suite is the proof that the wiring is that
 * path and not a shorter one.
 *
 * Three classes, and the second is the one that pays:
 *
 *   * the file that comes out is the file the swap will accept: the LINT mode of the same
 *     verb — the second caller of the same program — is run against the written bytes, so
 *     "the pen says ok" and "the leg says ok" are one fact, not two opinions;
 *   * a refusal writes NOTHING. Not an empty file, not a receipt, not the directory: the
 *     home directory the pen was handed does not exist afterwards. A half-written handoff
 *     is the artifact a later session mistakes for a sent one;
 *   * the receipt is a record with one writer. `handoff.` is in `state.py`'s WRITERS and
 *     the four fields are its subtree, so `run` cannot stamp a handoff it did not write.
 *
 * The one half-state the path allows is exit 3 — the file written, the receipt not — and it
 * is pinned here rather than argued: the receipt always lands under `$PIBAR_HOME/handoff`
 * while `--out` is the caller's, so a home directory that cannot be written still lets the
 * handoff be written and forces the receipt to fail. Every refusal below asserts the ABSENCE
 * of all four artifacts; this one asserts the opposite of exactly one of them.
 *
 * What each case pins about the refusals is the NUMBERING too: a reason from the linter
 * names a line of the COMPOSED file, and what SM has to fix is a line of the BODY, so the
 * reason has to say which file it names (`compose.relocate`). And what each pins about
 * §0 is that every value in it came from the call or from a measurement — the gate line is
 * the command that ran and the status the kernel gave it, never a claim typed beside it.
 *
 * The engine is never touched: no fake engine is started, no `PIBAR_CTL` is consulted, and
 * the one case that tries to measure an engine verb is refused before anything execs.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const STATE = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";

// The brief, in the shape the linter takes: every body section present and filled, every
// number beside a command, every pointer resolving in this repo. It is a fixture and not a
// file in the tree because a fixture that lives in the worktree gets linted by the next
// person's grep.
const BRIEF = `## 1. TASK

Review the pen: the writer mode of \`pibar handoff\`, in the repo named in the front
matter. The scope is the range there, and the gate ran before the send.

## 2. REASONING

- A rule with two implementations drifts, and the drift is invisible until one side of the
  swap decides differently. The precedent is \`lib/result.py:1\`, whose own docstring says
  so.
- A byte written before the linter answers is a handoff that was sent unchecked, so the pen
  composes into memory and asks \`lib/handoff.py:1\` about the composed bytes.

## 3. JOB

- Read \`lib/publish.py\` against the pins, then the suite that names them.
- The gate already ran: \`npm test\`.
- Out of scope: the engine, and the leg itself.

## 5. RULINGS

- Do not re-open the receipt's field list: four fields, and the file names the rest.
- A hand-typed §4 stays refused; do not soften the stamp rule.

## 6. NEXT

1. Fix every finding, commit the addressing, re-run the gate named in §3.
2. Reserved to dykzei: reintegrating into main.
3. Read §7 when it lands — the conductor appends the RESULT there, verbatim.
`;

const SESSION = "11112222-3333-4444-5555-666677778888";
let root;
let brief;
let profiles;
let pointerFile;
let sha;
let parent;
let tick = 0;

before(() => {
  root = mkdtempSync(join(tmpdir(), "pibar-pen-"));
  brief = join(root, "brief.md");
  writeFileSync(brief, BRIEF);
  // The role profile the deadline is read from, with numbers of its own: pinned against
  // the shipped profiles/sd.json the case would only be a copy of that file's contents.
  profiles = join(root, "profiles.json");
  writeFileSync(profiles, JSON.stringify({
    profiles: {
      reviewer: { description: "review", deadlineMs: 9000000 },
      worker: { description: "work", deadlineMs: 60000 },
    },
  }));
  // The scope has to be a sha the linter can resolve in the repo under review, and the
  // repo under review IS this one: the pen is being tried on the tool that will use it.
  const head = spawnSync("git", ["-C", REPO, "rev-parse", "--short", "HEAD"],
                         { encoding: "utf8" });
  assert.equal(head.status, 0, head.stderr);
  sha = head.stdout.trim();
  const first = spawnSync("git", ["-C", REPO, "rev-parse", "--short", "HEAD~1"],
                          { encoding: "utf8" });
  assert.equal(first.status, 0, first.stderr);
  parent = first.stdout.trim();
  // A file holding nothing but a pointer, OUTSIDE the repo under review: the case that
  // needs a pointer in a command's OUTPUT (and not in its text) cannot get one from a
  // `printf`, because the printf would carry the same pointer in the command too, and then
  // dropping the quote would fix nothing.
  pointerFile = join(root, "pointer.txt");
  writeFileSync(pointerFile, "notes/nope.py:99\n");
});

/** A home directory that has never been written to. Not created on purpose: a case that
 *  ends in a refusal asserts the pen left it NONEXISTENT, which it cannot do if the
 *  harness mkdir'd it first. */
function freshHome() {
  tick += 1;
  return join(root, `home-${tick}`);
}

/** One call of the pen, into a home the case names — the file and the receipt are two
 *  paths over one id, so a case has to be able to say the home twice. */
function penIn(home, args, over = {}) {
  const { env, ...spawn } = over;
  return spawnSync(PIBAR, ["handoff", "--repo", REPO, ...args], {
    cwd: REPO,
    encoding: "utf8",
    env: { ...process.env, PIBAR_HOME: home, PI_SESSION_ID: SESSION,
           PIBAR_DELEGATOR: profiles, ...env },
    ...spawn,
  });
}

const read = (path) => readFileSync(path, "utf8");
const frontMatter = (text) => text.split("---")[1] ?? "";
const stateSection = (text) => (text.match(/## 4\. STATE\n+([\s\S]*?)\n## /) || [, ""])[1];

/** Ask a python one-liner, with `argv` after the code. Used for the two cases the CLI
 *  cannot reach: `measure.state_line` always writes a `…Z` stamp, so an `@epoch` §4 line
 *  can only be handed to `newest_stamp` directly. */
function py(code, argv = []) {
  // With `-c`, python names argv[0] `-c` itself, so the caller's values start at argv[1].
  const r = spawnSync(PY, ["-c", code, ...argv],
                      { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, `${r.stderr}\n${code}`);
  return r.stdout.trim();
}
const newestStamp = (text) => py([
  "import sys; sys.path.insert(0, 'lib'); import publish;",
  "print(publish.newest_stamp(sys.argv[1]))",
].join(" "), [text]);

/** The one file in the pen's directory with this suffix — the id is a secret the case
 *  does not need, and "exactly one" is itself part of what every case pins. */
function only(dir, suffix) {
  const names = readdirSync(dir).filter((one) => one.endsWith(suffix));
  assert.equal(names.length, 1, `expected one ${suffix} in ${dir}: ${readdirSync(dir)}`);
  return join(dir, names[0]);
}

/** The receipt, merged from its base and its fact log, as `state.py view` reads it. */
const receipt = (path) => {
  const r = spawnSync(PY, [STATE, "view", path], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

/** Write one handoff into a fresh home and return the home, the directory, and the answer. */
function wrote(args, over = {}) {
  const home = freshHome();
  const r = penIn(home, args, over);
  assert.equal(r.status, 0, `the pen refused: ${r.stderr}`);
  const dir = join(home, "handoff");
  assert.ok(existsSync(dir), `exit 0 and no ${dir}`);
  return { home, dir, stdout: r.stdout, stderr: r.stderr };
}

// ───────────────────────────────────────────────────────── the file that gets sent

test("a body and one measure write a handoff the frozen linter accepts", () => {
  const { dir } = wrote(["--body", brief, "--scope", sha, "--measure", "gate::printf 'gate-ok\\n'"]);
  const md = only(dir, ".md");
  const text = read(md);

  // §0 is composed, in full, and every one of its eight keys names something the call gave.
  const fm = frontMatter(text);
  for (const key of ["id", "role", "engine", "parent_session", "cwd", "scope", "gate",
                     "deadline_s"]) {
    assert.match(fm, new RegExp(`^${key}: \\S`, "m"), `§0 has no ${key}:\n${fm}`);
  }
  assert.match(fm, /^id: h-\d{4}-\d{2}-\d{2}-\d{6}$/m, "§0's id is the handoff's own");
  assert.match(fm, /^parent_session: 11112222-/m, "the parent session comes from the caller");
  assert.match(fm, new RegExp(`^scope: \\[${sha}\\]$`, "m"));
  // §4 is the runner's line, verbatim, stamp and all — the section the model does not write.
  assert.match(stateSection(text), /^- `printf 'gate-ok\\n' -> exit 0: gate-ok` at \d{4}-/m);
  assert.match(text, /## 1\. TASK/);

  // THE pin: the SECOND caller of the same program, run as a human would, accepts the
  // bytes. "The pen says ok" and "the swap will say ok" are one fact, not two opinions —
  // the drift between them is the defect `lib/handoff.py` names for its own two callers.
  const linted = spawnSync(PIBAR, ["handoff", md, "--repo", REPO],
                           { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(linted.status, 0, `${linted.stderr}\n${text}`);
  assert.match(linted.stdout, /^ok/);
});

test("the receipt holds the four fields, and no other writer owns them", () => {
  const { dir, stdout } = wrote(["--body", brief, "--scope", sha,
                                 "--measure", "gate::printf 'gate-ok\\n'"]);
  const md = only(dir, ".md");
  const json = only(dir, ".json");
  const handoff = receipt(json).handoff;

  assert.equal(handoff.path, md, "the receipt names the file it is the receipt of");
  assert.equal(handoff.bytes, readFileSync(md).length, "bytes is the file's size, not a guess");
  assert.match(handoff.verdict, /^ok sections=\d+ state=\d+ pointers=\d+$/,
    "the verdict is the linter's own answer line, as `result.verdict` is finish's");
  assert.match(stdout, new RegExp(handoff.verdict), "and it is the line the caller was told");
  assert.equal(typeof handoff.stamped, "string");
  assert.match(handoff.stamped, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

  // One writer per byte: the subtree belongs to the pen. A writer that can stamp a
  // handoff it did not write is a record that says a measurement ran when nothing
  // measured it.
  for (const writer of ["run", "guard", "exit"]) {
    const stolen = spawnSync(PY, [STATE, "set", json, "--as", writer,
                                  `handoff.path=${join(root, "forged.md")}`],
                             { encoding: "utf8" });
    assert.equal(stolen.status, 2, `${writer} was allowed to write handoff.path`);
    assert.match(stolen.stderr, /belongs to 'handoff'/);
  }
  assert.equal(receipt(json).handoff.path, md, "and the field still says what the pen said");
});

test("the receipt's stamp is the newest one §4 carries, not the pen's clock", () => {
  // Two measures, the SECOND one slow, so the two stamps are a second apart: the newest
  // one is the later reading, and a pen that stamped its own clock instead of the file
  // would still usually agree to the second — which is why this case buys a real spread
  // rather than trusting the two clocks to disagree on their own.
  const { dir } = wrote(["--body", brief, "--scope", sha,
                         "--measure", "fast::printf 'a\\n'",
                         "--measure", "slow::sleep 1.2 && printf 'b\\n'"]);
  const text = read(only(dir, ".md"));
  const handoff = receipt(only(dir, ".json")).handoff;
  const stamps = [...stateSection(text).matchAll(/ at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/g)]
    .map((one) => one[1]);
  assert.equal(stamps.length, 2, text);
  assert.notEqual(stamps[0], stamps[1], "the two readings are a second apart, or the case proves nothing");
  assert.equal(handoff.stamped, stamps[1], "the receipt carries the NEWER reading");
  assert.ok(stamps.includes(handoff.stamped), "and it is a stamp the FILE carries");
});

// ─────────────────────────────────────────────────────────── a refusal writes nothing

test("a typed §4 is refused, and the reason names the BODY line", () => {
  const home = freshHome();
  const typed = join(root, "typed-4.md");
  writeFileSync(typed, BRIEF.replace("## 5. RULINGS",
    "## 4. STATE\n\n- `npm test -> 185 pass, 0 fail` at 2026-11-27T10:11:12Z\n\n"
    + "## 5. RULINGS"));
  const r = penIn(home, ["--body", typed, "--scope", sha, "--measure", "gate::true"]);
  assert.equal(r.status, 1, `a typed §4 composed: ${r.stdout}`);
  // Compose never wrote the file, so there is nothing to translate FROM: the reason names
  // the body line, by the body's own numbering, and says who owns the section.
  assert.match(r.stderr, /^body line \d+: the body carries §4 STATE/m);
  assert.match(r.stderr, /§4 is composed from the measurements/);
  assert.ok(!existsSync(home), `a refusal wrote into ${home}`);
});

test("a refusal from the linter is told in the body's numbering", () => {
  // The other half of the map: this reason comes from `handoff.check` about the COMPOSED
  // bytes, so its line number names a file SM never wrote. `compose.relocate` has to say
  // which file it names and where the same place is in the brief.
  const home = freshHome();
  const diary = join(root, "diary.md");
  writeFileSync(diary, BRIEF.replace("- A rule with two implementations drifts",
                                     "- I think a rule with two implementations drifts"));
  const r = penIn(home, ["--body", diary, "--scope", sha, "--measure", "gate::true"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /is a diary marker/);
  assert.match(r.stderr, /line \d+ of the body \(line \d+ of the composed handoff\)/,
    r.stderr);
  assert.ok(!existsSync(home));
});

test("an unsafe measure refuses, and nothing is pasted around it", () => {
  // The pointer is in the COMMAND, so the runner cannot drop its way out (exit 4: do not
  // paste). The pen is where that becomes a refusal: a §4 assembled from a line its own
  // runner called unpasteable is a handoff that fails at the swap, with an engine stopped
  // in between.
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", sha,
                         "--measure", "gate::echo ok # notes/nope.py:99"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /exit 4: do not paste/);
  assert.match(r.stderr, /notes\/nope\.py:99/);
  assert.ok(!existsSync(home), "the file was never written, so there is nothing to unpaste");
});

test("no measure inherits this repo's gate: the pen's §4 line is the protocol's, not its own", () => {
  // A call that declares no measure is no longer an empty §4: it is
  // rung 2, and the repo under review IS this one, which declares its gate the way every
  // repo does — `scripts.test` in `package.json`. What the case still pins is
  // the ruling behind the whole row: the pen invents no §4 line of its own. The one line it
  // writes is the protocol's marker, §0's `gate:` names the same file and claims no verdict,
  // and the frozen linter is what checks the file exists. Rung 3 — nothing declared and
  // nothing to inherit — needs a repo with no gate at all, so it lives in
  // `tests/measure-ladder.test.mjs`.
  const { dir } = wrote(["--body", brief, "--scope", sha]);
  const text = read(only(dir, ".md"));
  assert.match(text, /^## 4\. STATE\n\n- inherited: package\.json$/m, text);
  assert.match(text, /^gate: inherited: package\.json$/m, text);
});

test("an engine verb is refused before it execs, and nothing is written", () => {
  // The measurement is declared, the verb is `pibar restore`, and one engine is resident.
  // `measure.py` refuses before exec; the pen refuses because the measurement does not
  // exist — and the reason is the runner's, said once.
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", sha, "--measure", "x::pibar restore"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /refused before exec/);
  assert.match(r.stderr, /must not be able to stop it/);
  assert.ok(!existsSync(home));
});

test("a taken path is refused, not overwritten: one handoff, one receipt", () => {
  // The id is per-second, and the receipt lands AFTER the file, so the file is created
  // O_EXCL. Overwriting a handoff would leave the receipt that names it describing bytes
  // that are no longer there — the dead-number defect, in the record instead of the prose.
  const home = freshHome();
  const out = join(root, "round-1.md");
  const receipt2 = join(home, "handoff", "round-1.json");
  const first = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                             "--out", out]);
  assert.equal(first.status, 0, first.stderr);
  const before = readFileSync(out, "utf8");
  const second = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                              "--out", out]);
  // The taken name answers its OWN code (6), not the linter's 1 — the body is fine
  // and the call is well-formed, and a caller that branches on the code must not read
  // "fix your brief" out of a collision.
  assert.equal(second.status, 6, `the second write replaced ${out}`);
  assert.match(second.stderr, /already receipts/);
  assert.match(second.stderr, /which is still there — one/);
  assert.match(second.stderr, /NAME is taken, not the body/);
  assert.match(second.stderr, new RegExp(receipt2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "the refusal names the RECEIPT that is taken — it is the ask that happens before the gate");
  assert.equal(readFileSync(out, "utf8"), before, "the first handoff is the bytes it was written as");

  // …and the writer's own O_EXCL, which is the branch that answers when the FILE is taken
  // but its receipt is not: a second home, so the receipt ask passes and `publish.py` is the
  // one that refuses. Without it, a run that wrote a file and lost its receipt would be
  // silently overwritten by the next one.
  const elsewhere = freshHome();
  const third = penIn(elsewhere, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                                  "--out", out]);
  assert.equal(third.status, 1, `the writer overwrote a file whose receipt was elsewhere`);
  assert.match(third.stderr, /already exists — one handoff, one receipt/);
  assert.match(third.stderr, new RegExp(out.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "this refusal names the HANDOFF file, not a receipt — different half-state, different answer");
  assert.equal(readFileSync(out, "utf8"), before, "still the bytes it was written as");
  assert.ok(!existsSync(join(elsewhere, "handoff")),
            "and no receipt was recorded for a file it did not write");
});

test("exit 3 is the half-state it names: the handoff stands, only its receipt is missing", () => {
  // The receipt is the LAST thing the write path does, so there is exactly one window in
  // which the file exists and its record does not. It is normally a disk fault or a race,
  // and it is inducible here without either: the receipt always lands in
  // `$PIBAR_HOME/handoff`, while `--out` is the caller's — so a home directory that cannot
  // be written still writes the handoff elsewhere, and then cannot receipt it.
  const home = freshHome();
  const dir = join(home, "handoff");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o500);            // r-x: the receipt cannot be created; the file elsewhere can
  const out = join(root, "unreceipted.md");
  let r;
  try {
    r = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true", "--out", out]);
  } finally {
    chmodSync(dir, 0o700);          // the temp root has to stay removable
  }
  assert.equal(r.status, 3, `exit 3 is the half-state, and this fixture forces it: ${r.stdout}${r.stderr}`);
  // The FILE stands — it is the artifact, it was written first, and it is linted and
  // sendable. A refusal that said "nothing written" here would send the operator to clear a
  // handoff that does not exist and leave the one that does.
  assert.ok(existsSync(out), "the handoff is written FIRST; exit 3 is about its record, not its bytes");
  assert.equal(readdirSync(dir).length, 0, "a receipt was recorded where the refusal says none could be");
  // And the answer names the caller (WHO is the pen here) and the half-state, in that order.
  assert.match(r.stderr, /^pibar handoff: wrote .* but could not record the receipt/m,
               `the refusal names neither the verb nor the file it wrote:\n${r.stderr}`);
  assert.match(r.stderr, /the handoff is complete and linted — only the record of the write is missing/);
});

test("a date in a gate command is not the receipt's stamp", () => {  // `handoff.STAMP` is the linter's "does this line carry a stamp", and it takes a bare
  // date. That is right for a waiver and wrong for a MAXIMUM: `git log --since=2027-01-01`
  // out-ranks the reading's own timestamp, and the receipt would report a day the command
  // merely named. The stamp that counts is the one that carries a time.
  const { dir } = wrote(["--body", brief, "--scope", sha,
                         "--measure", "since::git log --since=2027-01-01 --oneline > /dev/null"]);
  const text = read(only(dir, ".md"));
  const handoff = receipt(only(dir, ".json")).handoff;
  assert.match(stateSection(text), /--since=2027-01-01/, "the command is in §4 as typed");
  assert.doesNotMatch(handoff.stamped, /^2027-01-01$/);
  assert.match(handoff.stamped, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(stateSection(text).includes(handoff.stamped));
});

// ────────────────────────────────────────────────────── the round-1 findings, pinned

test("a future date in a command's OUTPUT is not the receipt's stamp either", () => {
  // The whole reading — command AND quoted output — sits inside one pair of
  // backticks, so a timestamp the command PRINTED used to out-rank the reading's own stamp
  // and date the receipt three years out. The stamp that counts is the one in stamp
  // position, after the closing backtick.
  const { dir } = wrote(["--body", brief, "--scope", sha,
                         "--measure", "log::printf '2030-01-01T00:00:00Z\\n'"]);
  const text = read(only(dir, ".md"));
  const handoff = receipt(only(dir, ".json")).handoff;
  assert.match(stateSection(text), /: 2030-01-01T00:00:00Z` at /,
    "the future timestamp is in the line, inside the quote");
  assert.doesNotMatch(handoff.stamped, /^2030-/);
  assert.ok(stateSection(text).includes(handoff.stamped));
});

test("§4 stamps are read in stamp position: a unit pin on the two shapes the linter takes",
     () => {
       // The CLI cannot produce an `@epoch` §4 line (`measure.state_line` always writes a
       // `…Z`), and a quote carrying a timestamp is easier to state than to schedule, so
       // both shapes are pinned against the function that reads them.
       const quoted = [
         "## 4. STATE",
         "",
         "- `git log --format=%cI -> exit 0: 2030-01-01T00:00:00Z` at 2026-11-27T10:11:12Z "
         + "(wall 0.10s)",
       ].join("\n");
       assert.equal(newestStamp(quoted), "2026-11-27T10:11:12Z",
         "the reading's stamp, not the one inside the quote");
       const epoch = "## 4. STATE\n\n- `uptime -> exit 0` at @1764230472 (wall 0.02s)\n";
       assert.equal(newestStamp(epoch), "@1764230472",
         "an epoch is reported AS THE FILE CARRIES IT, not converted into a stamp the "
         + "handoff does not contain");
       const pair = "## 4. STATE\n\n- `a -> exit 0` at @1764230472 (wall 0.02s)\n"
         + "- `b -> exit 0` at @999999999 (wall 0.01s)\n";
       assert.equal(newestStamp(pair), "@1764230472",
         "epochs compare as NUMBERS: @999999999 is Sep 2001 and sorts above a 2025 stamp "
         + "as text");
     });

test("two writes in the same second, two --out, two receipts", () => {
  // The id is per-second and the receipt used to be named after the ID, so the
  // second call of a pair wrote a linted handoff and then failed to record it — exit 3 and
  // a file with no receipt. The receipt is named after the FILE it receipts now.
  const home = freshHome();
  const a = join(root, "round-a.md");
  const b = join(root, "round-b.md");
  const first = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                             "--out", a]);
  const second = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                              "--out", b]);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, `the second write in the same second: ${second.stderr}`);
  assert.deepEqual(readdirSync(join(home, "handoff")).filter((n) => n.endsWith(".json")).sort(),
                   ["round-a.json", "round-b.json"]);
  assert.equal(receipt(join(home, "handoff", "round-b.json")).handoff.path, b);
});

test("a file literally named --body is still a file the linter reads", () => {
  // The mode switch scanned the WHOLE argv, so the verb's own escape hatch — "a file
  // whose name starts with a dash goes after --" — was a lie for exactly this name, and the
  // lint mode turned into a writer that died on a usage error.
  const { dir } = wrote(["--body", brief, "--scope", sha, "--measure", "gate::true"]);
  const named = join(root, "--body");
  writeFileSync(named, read(only(dir, ".md")));
  const home = freshHome();
  // The token has to BE `--body`, so the call runs from the directory holding it: an
  // absolute path ending in `--body` never matched the switch in the first place.
  const r = penIn(home, ["--", "--body"], { cwd: root });
  assert.equal(r.status, 0, `the switch hijacked the file: ${r.stderr}`);
  assert.match(r.stdout, /^ok/);
  assert.ok(!existsSync(home), "it linted; it did not write");
});

test("the id is the pen's: a caller cannot desync §0, the file and the receipt", () => {
  // `--id` is publish.py's plumbing and the verb forwards its argv verbatim, so a
  // caller could put one id in §0 over a file named with another — and `--id ../../x` would
  // have made a record field into a path. Refused, not silently overridden.
  const home = freshHome();
  for (const arg of ["--id", "--id=h-custom"]) {
    const args = ["--body", brief, "--scope", sha, "--measure", "gate::true"];
    if (arg === "--id") args.push("--id", "h-custom"); else args.push(arg);
    const r = penIn(home, args);
    assert.equal(r.status, 2, `${arg} was accepted: ${r.stdout}`);
    assert.match(r.stderr, /the pen owns the id/);
  }
  assert.ok(!existsSync(home));
});

test("a value slot cannot swallow the one flag the pen refuses", () => {
  // `--role --id x` and `--out --id x` read `--id` as the VALUE of the flag before
  // it, so the refusal above never fired and argparse answered `expected one argument`
  // instead — exit 2 either way, but the reason that says WHY was gone. `--body` got the
  // check because its commit introduced the swallow; these four slots
  // behave exactly as `ecc6b03` does, and a commit whose whole claim is that the pen's
  // answers do not move may not move one. Every slot, both spellings.
  const home = freshHome();
  const tail = ["--body", brief, "--scope", sha, "--measure", "gate::true"];
  for (const slot of ["--role", "--repo", "--session", "--out", "--body"]) {
    for (const id of [["--id", "h-x"], ["--id=h-x"]]) {
      const r = penIn(home, [...tail, slot, ...id]);
      assert.equal(r.status, 2, `${slot} ${id[0]} was not refused: ${r.stdout}`);
      assert.match(r.stderr, /the pen owns the id/,
                   `${slot} swallowed ${id[0]} — argparse answered in the pen's place`);
    }
  }
  assert.ok(!existsSync(home), "a refusal writes nothing — not even the home");
});

test("a path that would break the receipt line is refused before anything is written", () => {
  // The receipt arrives from the pen as ONE 0x1f-separated line and `read` stops at
  // a newline, so a path carrying either shifts every field after it — a record whose
  // `bytes` holds the verdict is a record that lies about its own file.
  const home = freshHome();
  for (const bad of [join(root, "bad\nname.md"), join(root, "bad\x1fname.md")]) {
    const r = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                           "--out", bad]);
    assert.equal(r.status, 2, `a path with a control character was accepted: ${r.stdout}`);
    assert.match(r.stderr, /carries a newline or the 0x1f separator/);
  }
  assert.ok(!existsSync(home));
});

test("the same basename in two directories is two handoffs, not one taken name", () => {
  // Keying the receipt on the BASENAME made `x.md` in one directory hold a name for
  // `x.md` in another, and the second write — whose own file was free — was refused. The
  // ask goes to the record now, and a name held by a different handoff is disambiguated
  // with a digest of the path instead of refusing.
  const home = freshHome();
  const dirA = join(root, "dirA");
  const dirB = join(root, "dirB");
  mkdirSync(dirA, { recursive: true });
  mkdirSync(dirB, { recursive: true });
  const a = join(dirA, "review.md");
  const b = join(dirB, "review.md");
  const first = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                             "--out", a]);
  assert.equal(first.status, 0, first.stderr);
  const second = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true",
                              "--out", b]);
  assert.equal(second.status, 0,
               `a free file refused because another directory shares its basename: ${second.stderr}`);
  const names = readdirSync(join(home, "handoff")).filter((n) => n.endsWith(".json")).sort();
  assert.equal(names.length, 2, `expected two receipts: ${names}`);
  assert.ok(names.includes("review.json"), names.join(" "));
  const other = names.find((n) => n !== "review.json");
  assert.match(other, /^review-[0-9a-f]{8}\.json$/, "the twin is named by the path's digest");
  assert.equal(receipt(join(home, "handoff", "review.json")).handoff.path, a);
  assert.equal(receipt(join(home, "handoff", other)).handoff.path, b);
  assert.ok(existsSync(a) && existsSync(b), "both handoffs are on disk");
});

test("a stale receipt is named as one, and clearing it unblocks the write", () => {
  // The refusal used to assert "the file it receipts is still where it was" without
  // looking. When the handoff had been deleted the message was false AND the advice was the
  // wrong one — the record is what has to go, not the file.
  const home = freshHome();
  const out = join(root, "stale.md");
  const args = ["--body", brief, "--scope", sha, "--measure", "gate::true", "--out", out];
  assert.equal(penIn(home, args).status, 0);
  rmSync(out);
  const again = penIn(home, args);
  // The taken-name block answers its own code 6, not the linter's 1: the body is
  // fine, the NAME is what is held.
  assert.equal(again.status, 6, `a deleted handoff was rewritten over: ${again.stdout}`);
  assert.match(again.stderr, /that file is gone: a/);
  assert.match(again.stderr, /stale receipt/);
  assert.doesNotMatch(again.stderr, /still there/,
                      "the message does not assert a file it has not looked at");
  assert.ok(!existsSync(out), "and it still did not write");
  rmSync(join(home, "handoff", "stale.json"));
  assert.equal(penIn(home, args).status, 0, "deleting the stale receipt unblocks the write");
});

test("a path that can never hold a receipt is refused BEFORE the gate runs", () => {
  // The earlier check sat after the measures ran, so a four-minute gate ran, the
  // path was rejected, and the reading was thrown away. This pins the ORDER, not the
  // refusal: the measure leaves a file behind if it ran, and it must not be there — and
  // the ladder did not change it, because rung 1 is the only rung that execs and the whole
  // ladder is called after the call itself is checked.
  const home = freshHome();
  const ran = join(root, "gate-ran");
  const r = penIn(home, ["--body", brief, "--scope", sha,
                         "--measure", `gate::touch ${ran} && printf ok\\n`,
                         "--out", join(root, "bad\nname.md")]);
  assert.equal(r.status, 2, `the bad path was accepted: ${r.stdout}`);
  assert.match(r.stderr, /carries a newline or the 0x1f separator/);
  assert.ok(!existsSync(ran), "the measure ran anyway — the gate was spent on a refused call");
  assert.ok(!existsSync(home));
});

test("a relative --out is the same handoff as its absolute spelling", () => {
  // The receipt RECORDS the resolved path while the verb compared it against
  // the RAW --out, so every relative, `~`, or `..` spelling was "a different file" — the
  // same-file refusal died, the stale-receipt branch became unreachable, and one handoff
  // collected two receipts. Both sides are resolved now, by the same two calls publish.py
  // makes. That is also why the expected path below is a realpath and not the temp root:
  // under $TMPDIR the kernel's cwd is /private/var/... where $PWD says /var/...,
  // and a $PWD splice would have reproduced the bug in the test instead of the tool.
  const home = freshHome();
  const rel = join(root, "rel");
  mkdirSync(join(rel, "sub"), { recursive: true });
  const target = join(rel, "review.md");
  const base = ["--body", brief, "--scope", sha, "--measure", "gate::true"];
  const receipts = () => readdirSync(join(home, "handoff"))
    .filter((n) => n.endsWith(".json")).sort();

  const first = penIn(home, [...base, "--out", "rel/review.md"], { cwd: root });
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(receipts(), ["review.json"], "one receipt, named after the file");
  assert.equal(receipt(join(home, "handoff", "review.json")).handoff.path,
               realpathSync(target), "the receipt records the RESOLVED path");

  // The same file spelled through a `..`: recognised as the handoff it already wrote.
  const again = penIn(home, [...base, "--out", "rel/sub/../review.md"], { cwd: root });
  assert.equal(again.status, 6, `a re-write of the same file was allowed: ${again.stdout}`);
  assert.match(again.stderr, /which is still there — one/);
  assert.deepEqual(receipts(), ["review.json"], "and no second receipt was minted for it");

  // And with the handoff deleted, the STALE branch — the one an earlier finding named and made
  // unreachable for exactly this spelling.
  rmSync(target);
  const stale = penIn(home, [...base, "--out", "rel/./review.md"], { cwd: root });
  assert.equal(stale.status, 6, `a stale receipt was not caught: ${stale.stdout}`);
  assert.match(stale.stderr, /that file is gone: a/);
  assert.match(stale.stderr, /stale receipt/);
  assert.deepEqual(receipts(), ["review.json"], "still one receipt for one handoff");
});

// ────────────────────────────────────────────────────────── §0 says what the call said

test("§0's gate is the measurement that ran, not a claim typed beside it", () => {
  const { dir } = wrote(["--body", brief, "--scope", sha,
                         "--measure", "unit::printf 'gate-ok\\n'",
                         "--measure", "shape::printf '99 tests\\n'"]);
  const fm = frontMatter(read(only(dir, ".md")));
  assert.match(fm, /^gate: printf 'gate-ok\\n' -> exit 0; printf '99 tests\\n' -> exit 0$/m,
    `gate is not the two commands and the two statuses:\n${fm}`);
});

test("a gate that FAILS is still a reading, and the handoff still writes", () => {
  // The pen is not a quality gate. §4 records what a program took; `exit 1` is a reading,
  // and a pen that refused to write a failing gate would be a pen that hides the one
  // number the leg most needs.
  const { dir } = wrote(["--body", brief, "--scope", sha,
                         "--measure", "gate::printf 'nope\\n'; exit 3"]);
  const text = read(only(dir, ".md"));
  assert.match(frontMatter(text), /^gate: printf 'nope\\n'; exit 3 -> exit 3$/m);
  assert.match(stateSection(text), /-> exit 3: nope` at \d{4}-/);
});

test("a dropped output quote is said, not refused: the reading stands", () => {
  // The pointer is in the OUTPUT, so the runner drops the quote whole and keeps the
  // command, the exit code, the stamp and the wall time. That is the runner's decision
  // and the pen passes it through — said out loud, because a §4 the writer did not
  // know was shortened is a surprise at the worst time.
  const home = freshHome();
  const r = penIn(home, ["--body", brief, "--scope", sha,
                         "--measure", `gate::cat ${pointerFile}`]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /the output quote was dropped/);
  const text = read(only(join(home, "handoff"), ".md"));
  assert.match(stateSection(text), new RegExp(`\`cat ${pointerFile} -> exit 0\` at `));
  assert.ok(!stateSection(text).includes("nope.py:99"),
    "the quote is gone WHOLE — the line keeps the command, the exit, the stamp and the wall");
});

test("§0's deadline is the leg's: the role profile's, and the call's over it", () => {
  // `ask` resolves the deadline profile-first, and §0 declaring a different number would
  // be a number in the handoff that describes a different run.
  const reviewer = wrote(["--body", brief, "--scope", sha, "--measure", "gate::true"]);
  assert.match(frontMatter(read(only(reviewer.dir, ".md"))), /^deadline_s: 9000$/m);
  const worker = wrote(["--body", brief, "--scope", sha, "--role", "worker",
                        "--measure", "gate::true"]);
  assert.match(frontMatter(read(only(worker.dir, ".md"))), /^deadline_s: 60$/m);
  const told = wrote(["--body", brief, "--scope", sha, "--role", "worker", "--deadline", "120",
                      "--measure", "gate::true"]);
  assert.match(frontMatter(read(only(told.dir, ".md"))), /^deadline_s: 120$/m,
    "the caller's --deadline wins over the profile's");
});

test("the scope, the role and the session come from the call, and repeatable flags repeat",
     () => {
       const { dir } = wrote(["--body", brief, "--scope", sha, "--scope", parent,
                              "--role", "worker", "--session", "sess-overridden",
                              "--measure", "gate::true"]);
       const fm = frontMatter(read(only(dir, ".md")));
       assert.match(fm, new RegExp(`^scope: \\[${sha}, ${parent}\\]$`, "m"),
         "two --scope flags are a two-sha scope, not one that overwrote the other");
       assert.match(fm, /^role: worker$/m);
       assert.match(fm, /^parent_session: sess-overridden$/m,
         "the caller's --session beats the inherited PI_SESSION_ID");
     });

test("the brief arrives from stdin, and the id names the file and the receipt alike", () => {
  const home = freshHome();
  const r = penIn(home, ["--body", "-", "--scope", sha, "--measure", "gate::true"],
                  { input: BRIEF });
  assert.equal(r.status, 0, r.stderr);
  const dir = join(home, "handoff");
  const md = only(dir, ".md");
  const id = md.match(/(h-\d{4}-\d{2}-\d{2}-\d{6})\.md$/)[1];
  assert.ok(existsSync(join(dir, `${id}.json`)), "the receipt is the id's, beside the file");
  assert.match(frontMatter(read(md)), new RegExp(`^id: ${id}$`, "m"),
    "§0, the .md and the .json are one thing named three ways");
  assert.match(r.stdout, new RegExp(`^wrote ${md} \\(\\d+ bytes\\)`, ""));
});

// ─────────────────────────────────────────────────────────────────── the verb, whole

test("the lint mode still answers beside the writer mode", () => {
  // The writer mode is chosen by `--body`. Everything else is the verb that was already
  // here, and a mode switch that swallowed it would take the human's only pre-flight.
  const example = spawnSync(PIBAR, ["handoff", "example"],
                            { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(example.status, 0, example.stderr);
  assert.match(example.stdout, /^---\nid: r-/);

  const { dir } = wrote(["--body", brief, "--scope", sha, "--measure", "gate::true"]);
  const checked = spawnSync(PIBAR, ["handoff", only(dir, ".md"), "--repo", REPO],
                            { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(checked.status, 0, checked.stderr);

  const bare = spawnSync(PIBAR, ["handoff"], { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /wants FILE, - \(stdin\), or example/);
});

test("pibar help still prints the whole verb list, both handoff modes included", () => {
  // `usage()` prints a LINE RANGE of this file's header, so the range is the one place a
  // new verb can be added and silently not printed. The last line of the block is the pin:
  // if the range stops short, the verb list is cut in the middle of a sentence and nobody
  // finds out until they are reading help at 2 a.m. for a verb that is not in it.
  const h = spawnSync(PIBAR, ["help"], { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /^  pibar ask \[--dry-run\] \[--print\]/m,
               "ask's usage line, or a new flag is not in help");
  // The leg flags are in the same line: a flag that exists but is not in help is a
  // flag nobody finds at 2 a.m.
  assert.match(h.stdout, /\[--em-provider P\] \[--ed-provider P\] \[--ed-model M\]/,
               "the leg flags are not in ask's usage line");
  // The fourth call shape is a flag like any other: it lives on the usage line, and
  // the pin is what keeps it there.
  assert.match(h.stdout, /\[--ed-model M\] \[--standalone\]/,
               "--standalone is not in ask's usage line");
  assert.match(h.stdout, /^  pibar handoff \[--repo DIR\] FILE\|-\|example/m);
  assert.match(h.stdout, /^  pibar handoff --body FILE\|-/m);
  assert.match(h.stdout, /self-lint, write, record — the measures run HERE/);
  // The LAST line of the block, restated whenever the block grows: this is the pin that fails
  // when `usage()`'s `sed` range stops short of the header it is printing.
  assert.match(h.stdout, /the id the engine actually served, beside/);
  assert.match(h.stdout, /A LEG NAMES ITS PROVIDER/);
  // The derivation paragraph is inside the same range: the transition is the thing an operator needs
  // from help at the moment a leg names a second provider, and a range that stops short of it
  // is the same silent cut this case exists to catch.
  assert.match(h.stdout, /THE PAIR DERIVES A TRANSITION/);
  assert.match(h.stdout, /PIBAR_LOCAL_HOSTS=/, "the local-hosts seam is not in the seam list");
});

test("a flag with no value is a bad call, not a crash", () => {
  // The scan reads the caller's last --role/--repo/--session to resolve the defaults it
  // passes BEFORE them, and a truncated flag list has to answer with a message rather than
  // an unbound variable from bash.
  const home = freshHome();
  for (const flag of ["--role", "--repo", "--session"]) {
    const r = penIn(home, ["--body", brief, "--scope", sha, "--measure", "gate::true", flag]);
    assert.equal(r.status, 2, `${flag} at the end did not answer 2: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /wants a value/);
    assert.ok(!existsSync(home));
  }
});
