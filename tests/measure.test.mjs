/**
 * The §4 runner: run it, stamp it, never read it.
 *
 * `lib/measure.py` writes the one line §4 STATE accepts, and the line's authority is that
 * a PROGRAM took the reading — §4 is the section the model does not write
 * (`docs/handoff-protocol.md`). The classes the task names are all here: exit 0, exit 1,
 * a hang stopped at its timeout, an output past the cap, and an engine verb refused before
 * it execs.
 *
 * Two more classes make the runner trustworthy at the boundary it feeds, and they are the
 * ones a reviewer should try hardest to break:
 *
 *   * the only number the runner asserts about a result is the exit code the kernel
 *     reported. A command that prints `0 failed, 3 passed` and exits 1 is recorded as
 *     `exit 1` with those words quoted — the words are the reader's to weigh, and a
 *     runner that parsed them would be the second dead number in `SESSION_G.md`;
 *   * the line survives `lib/handoff.py`, the FROZEN §4 rules, when it is pasted into the
 *     §4 it is destined for. When the quote is what the linter would refuse — output
 *     naming `other/repo/x.py:99` is a pointer to that linter — the quote is DROPPED and
 *     said, never edited: a quote edited to please a checker is evidence edited. The
 *     invariant every branch of that decision is pinned for: `quoted` is true exactly when
 *     the line carries the quote, so a record never names a reading the reader cannot find
 *     (and never loses one that was not the objection).
 *
 * The kill cases pin the process GROUP, not the leader: `sleep N & sleep N`, N drawn per
 * case by `sleeper()`, survives a kill of the shell and keeps the pipe's write end open,
 * which is exactly how a leg that was timed out goes on hanging.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync,
  writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const MEASURE = join(REPO, "lib", "measure.py");
const HANDOFF = join(REPO, "lib", "handoff.py");
const PY = process.env.PY || "python3";

// The canonical line, exactly as the task states it, with the two variants the shape has
// to have: a timed-out command has no exit code to report, and a capped output has a cut
// to declare. A newline anywhere in the line fails this match, so the one-line rule is
// pinned by the same assertion as the shape.
const LINE = new RegExp([
  "^- `(?<cmd>.*?) -> ",
  "(?<status>exit -?\\d+|timeout after \\d+(?:\\.\\d+)?s)(?:: (?<out>.*))?`",
  " at (?<stamp>\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z) \\(wall \\d+\\.\\d{2}s\\)",
  "( \\(output capped at \\d+ of \\d+ bytes\\))?$",
].join(""));

let root;

before(() => { root = mkdtempSync(join(tmpdir(), "pibar-measure-")); });
after(() => rmSync(root, { recursive: true, force: true }));

/** Ask the runner. `command` is the measured command line, `args` the runner's own flags. */
const run = (command, args = [], over = {}) => spawnSync(
  PY, [MEASURE, "run", ...args, "--", command],
  // The record carries the capped output, and the default cap is 1 MB: a capped measurement
  // asked for as JSON is a bigger answer than spawnSync's own default buffer, and a truncated
  // stdout is a JSON parse error instead of the record the case is about.
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    cwd: over.cwd ?? REPO,
    // The engine guard reads the declaration, so the suite pins the fixture's
    // families (splash/strata/omlx) instead of the box's engines.json.
    env: { ...process.env, PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
      ...(over.env ?? {}) } },
);

/** The same call with `--json`: the record is the only view of what the runner knows. */
const rec = (command, args = [], over = {}) => {
  const r = run(command, ["--json", ...args], over);
  return { ...r, record: r.stdout.trim() ? JSON.parse(r.stdout) : null };
};

/** The linter's own EXAMPLE, with its §4 body replaced by the lines the runner wrote. */
const intoExample = (lines) => {
  const ex = spawnSync(PY, [HANDOFF, "example"], { encoding: "utf8" });
  assert.equal(ex.status, 0, ex.stderr);
  const cut = ex.stdout.indexOf("## 5. RULINGS");
  const head = `${ex.stdout.slice(0, ex.stdout.indexOf("## 4. STATE") + "## 4. STATE".length)}`;
  return `${head}\n\n${lines.join("\n")}\n\n${ex.stdout.slice(cut)}`;
};

const lint = (text, repo = REPO) => spawnSync(PY, [HANDOFF, "check", "-", "--repo", repo],
  { input: text, encoding: "utf8" });

// ------------------------------------------------------------------ the canonical line

test("a passing command is one §4 line: the command, exit 0, the output, a stamp, a wall", () => {
  // Two runs of the same command do NOT print the same line (the wall time differs by the
  // millisecond), so stdout is judged on its own: one line, and that line is the shape.
  const plain = run("printf 'gate-ok\\n'");
  const [only, ...rest] = plain.stdout.split("\n");
  assert.deepEqual(rest, [""], "stdout is one line and a newline, nothing else");
  assert.match(only, LINE);
  const { record } = rec("printf 'gate-ok\\n'");
  assert.match(record.line, LINE);
  assert.equal(record.exit, 0);
  assert.equal(record.status, "exit 0");
  assert.match(record.line, /`printf 'gate-ok\\n' -> exit 0: gate-ok` at /);
  // The probe handoff the runner asks the linter with has to be clean, or every line the
  // runner ever writes comes back `unsafe` — so `checked` is a fact about the probe too.
  assert.equal(record.lint, "checked", JSON.stringify(record.lint_reasons));
});

test("the number in the line is the kernel's, never one read out of the output", () => {
  // The failure this closes is the runner becoming the thing that wrote down `459`: a
  // command that SAYS it passed and exits 1 is recorded as exit 1, with its words quoted
  // verbatim for a reader who is allowed to disagree with the exit code.
  const { record } = rec("printf '0 failed, 3 passed\\n'; exit 1");
  assert.equal(record.exit, 1);
  assert.match(record.line, /-> exit 1: 0 failed, 3 passed`/);
  assert.equal(record.quoted, true);
});

test("the stamp is the tool's: UTC Zulu, and the wall time has two decimals", () => {
  const { record } = rec("printf 'x\\n'");
  assert.match(record.line, / at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z \(wall \d+\.\d{2}s\)$/);
  // A real now, not a constant a writer could type: the stamp is within a minute of this run.
  assert.ok(Math.abs(Date.now() - Date.parse(record.stamp)) < 60_000, record.stamp);
});

test("output is folded onto the one line §4 accepts, and the record keeps the bytes", () => {
  const { record } = rec("printf 'a\\nb\\n'");
  assert.equal(record.out, "a\nb\n", "the record is what the command printed");
  assert.match(record.line, /: a⏎b`/);
  assert.ok(!record.line.includes("\n"), "a §4 line is one line");
});

test("colour and a backtick cannot break the quote open", () => {
  // \033 is colour and \140 is a backtick, both through printf so the SHELL never sees a
  // quote it has to balance. The quote lives inside backticks: one from the output would
  // close the span and let the rest of the line read as the handoff's own prose.
  const { record } = rec("printf '\\033[31mRED\\033[0m \\140tick\\140\\n'");
  assert.ok(record.out.includes("\x1b"), "the record keeps the raw bytes");
  assert.ok(!record.line.includes("\x1b"), "the line carries no escape sequence");
  assert.equal([...record.line].filter((c) => c === "`").length, 2, "exactly the span's own");
  assert.match(record.line, /RED ˋtickˋ/);
});

test("a backtick in the COMMAND cannot open a span either", () => {
  // Both halves of the line are quoted. A command carrying a backtick would otherwise let
  // the output escape out of the span, and the rest of the line would read as prose.
  const { record } = rec("echo 'a`b'");
  assert.equal(record.out.trim(), "a`b", "the record keeps what the command printed");
  assert.equal([...record.line].filter((c) => c === "`").length, 2, "the span's own two");
  assert.match(record.line, /aˋb/);
});

test("output that is nothing but whitespace is not quoted", () => {
  // `quote()` trims, so non-empty bytes can quote to an empty string. A dangling `: `
  // would read as a quote of something, and a reader could not tell this from output.
  const { record } = rec("printf '\\n\\n\\n'");
  assert.equal(record.out, "\n\n\n", "the bytes are still in the record");
  assert.equal(record.quoted, false);
  assert.doesNotMatch(record.line, /: `/, "no dangling colon where a quote would be");
  assert.match(record.line, /-> exit 0` at /);
});

test("a command that would quote to nothing is refused: the line names what ran", () => {
  // Colour and nothing else quotes to an empty string, and `- ` -> exit 127: …`` is a
  // reading with no command in it — the one thing a §4 line may not be.
  const r = run("\x1b[31m");
  assert.equal(r.status, 2, `expected 2, got ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /names no command/);
});

test("--label goes in the record and never in the line", () => {
  // The line has to be reproducible from the command alone. A name the runner invented
  // would be a second source of truth about what was run, and names go stale.
  const { record } = rec("printf 'x\\n'", ["--label", "gate"]);
  assert.equal(record.label, "gate");
  assert.ok(!record.line.includes("gate"), record.line);
});

test("a death by signal is the signal, not a shell's arithmetic", () => {
  // A signal death is reported as what happened (`exit -9`), not as the number a shell
  // would have made of it (137). The runner does arithmetic on a fate it did not cause,
  // and it does not cause this one either — only a timeout erases the code.
  const { record } = rec("kill -9 $$");
  assert.equal(record.exit, -9);
  assert.equal(record.timed_out, false);
  assert.match(record.line, /-> exit -9/);
  assert.ok(!record.line.includes("137"), record.line);
});

// ---------------------------------------------------------------------- bounds

// A sleep nobody else on this box is running. `pgrep -f "sleep 30"` fails this suite for
// an unrelated `sleep 30` in a terminal, so every kill case draws its duration at run time
// and matches only that one. The range starts at 40 minutes because
// `conductor-prune` shards sleep 120 in its own cases and runs in PARALLEL with this
// file under `npm test` (one process per test file): a draw of 120 makes `gone(120)` match
// the sibling suite's sleep and fail a runner that killed its own group correctly.
const sleeper = () => 2400 + Math.floor(Math.random() * 600);
// The runner's `group_gone` check is the first witness that the group is empty, but it
// gives up when its grace expires rather than waiting on an unkillable process forever;
// this is the second witness, and the one that cannot be talked into silence.
const gone = (n) => assert.equal(spawnSync("pgrep", ["-f", `sleep ${n}`]).status, 1,
  `sleep ${n} is still resident — the kill missed it`);

// The runner's own documented tail: two TERM_GRACE waits inside kill_group, the WAIT_GRACE
// reap, and a second kill_group if that reap is what expired — 9 s past the deadline. An
// assertion tighter than the thing the code promises fails a correct runner on a frozen
// box, which is a worse test than a loose one.
const TAIL_S = 9;

test("a hang is stopped at its timeout, and no exit code is invented for it", () => {
  const n = sleeper();
  const { record } = rec(`sleep ${n}`, ["--timeout", "0.4"]);
  assert.equal(record.exit, null, "a killed command has no exit code to report");
  assert.equal(record.timed_out, true);
  assert.match(record.line, /-> timeout after 0\.4s`/);
  assert.ok(record.wall >= 0.4, `the deadline was not waited out: ${record.wall}`);
  assert.ok(record.wall < 0.4 + TAIL_S,
    `the runner ran past its own documented tail: ${record.wall}`);
  gone(n);
});

test("a background child dies with the leg: the GROUP is killed, not the leader", () => {
  // `sleep N & sleep N` — killing the shell leaves the children alive AND holding the
  // pipe's write end, so the runner's own read never sees EOF: the timed-out leg hangs.
  const n = sleeper();
  const { record } = rec(`sleep ${n} & sleep ${n}`, ["--timeout", "0.4"]);
  assert.equal(record.timed_out, true);
  gone(n);
});

test("a leader that exits 0 with its work still holding the pipe has not answered", () => {
  // The leader prints and exits 0; the backgrounded child keeps the pipe's write end open
  // and prints nothing. A gate that has not finished producing output has not answered, so
  // the record says `timeout` rather than quoting the leader's 0 under an exit code a
  // reader would trust — and the child that held the pipe is not left resident.
  const n = sleeper();
  const { record } = rec(`echo started; sleep ${n} & exit 0`, ["--timeout", "0.5"]);
  assert.equal(record.timed_out, true);
  assert.equal(record.exit, null, "the leader's 0 is not an answer while the output is open");
  assert.match(record.line, /-> timeout after 0\.5s: started`/,
    "what it printed before the cut is still quoted");
  gone(n);
});

test("1 MB of output is bounded to the cap, and the cut is said OUTSIDE the quote", () => {
  const { record } = rec("python3 -c 'print(chr(120) * 1500000)'");
  assert.equal(record.bytes, 1500001);
  assert.equal(record.out.length, 1024 * 1024, "the default cap bounds the bytes kept");
  assert.equal(record.truncated, true);
  assert.match(record.line, /\(output capped at 1048576 of 1500001 bytes\)$/);
  assert.ok(record.line.length < 1024 * 1024 + 200, "the line carries the cap, not the output");
  assert.match(record.line, LINE);
});

test("a small cap bounds the same way, with the quote byte-exact up to the cut", () => {
  const { record } = rec("python3 -c 'print(chr(120) * 300000)'", ["--cap", "1000"]);
  assert.equal(record.out.length, 1000);
  assert.equal(record.bytes, 300001);
  assert.match(record.line, /: x{1000}` at /);
  assert.match(record.line, /\(output capped at 1000 of 300001 bytes\)$/);
});

test("a cut that lands inside a character is a replacement mark, not a crash", () => {
  // The cap counts BYTES and the quote is TEXT: 5 bytes of `é` is two characters and half
  // of a third. The record says what was kept; it does not invent the missing half.
  const { record } = rec("python3 -c 'print(chr(233) * 20)'", ["--cap", "5"]);
  assert.equal(record.bytes, 41);
  assert.ok(record.out.length <= 5, JSON.stringify(record.out));
  assert.match(record.line, /output capped at 5 of 41 bytes/);
});

test("the runner keeps draining past the cap, or the exit code never arrives", () => {
  // A reader that stops at the cap leaves the child blocked on a full pipe, and the
  // record would then read `timeout` about a command that ran to completion and exited 7.
  const { record } = rec(
    "python3 -c 'import sys; sys.stdout.write(chr(121) * 2000000); sys.exit(7)'",
    ["--cap", "1000", "--timeout", "30"],
  );
  assert.equal(record.exit, 7);
  assert.equal(record.timed_out, false);
  assert.equal(record.bytes, 2000000);
});

// ---------------------------------------------------------------- the engine guard

const VERBS = [
  ["splash-ctl stop 8100", "engine control"],
  ["strata-ctl up 8080", "engine control"],
  ["splash-up", "engine control"],
  // Declared families are refused by name — `omlx` is in the fixture's engines.json
  // and in no literal list — and a `*-ctl` of an UNDECLARED family is refused by
  // shape, so a declaration that lags the box cannot open the guard.
  ["omlx-ctl stop 8000", "engine control"],
  ["acme-ctl up 9000", "engine control"],
  ["~/tools/some-box/bin/box-up", "engine launcher"],
  ["launchctl list", "service control"],
  ["env FOO=1 launchctl kickstart -k gui/x", "service control"],
  ["pibar restore", "conductor verb"],
  ["pibar run r-2026-11-27-101112", "conductor verb"],
  ["pibar stop-jobs", "conductor verb"],
  // The shapes a word-0 check misses, which is why the test is on the whole string.
  ["echo hi && /bin/sh -c 'launchctl stop x'", "service control"],
  ["echo $(splash-ctl key --show 8100)", "engine control"],
  ["eval 'strata-ctl restart 8080'", "engine control"],
];

test("an engine verb is refused BEFORE exec, in every shape it hides in", () => {
  VERBS.forEach(([command, kind], i) => {
    const sentinel = join(root, `ran-${i}`);
    const r = run(`touch ${sentinel}; ${command}`);
    assert.equal(r.status, 1, `expected a refusal for ${command}, got ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`names ${kind}`));
    assert.ok(!existsSync(sentinel), `${command} reached exec — the guard checked too late`);
  });
});

test("asking is not swapping: the guard is on the mutating verbs, not on the name", () => {
  // The guard sees a string, so this is a string test: a runner that refused the word
  // `pibar` could not measure `pibar status`, which is a legitimate reading. It pins the
  // matcher, not a live `pibar status` — that would read this box's engine state into a
  // case that is about the guard.
  const { record } = rec("echo 'pibar status' | grep -c status");
  assert.equal(record.exit, 0);
  assert.match(record.line, LINE);
});

test("a command that only NAMES an engine verb is refused too, and that is the accepted cost", () => {
  // Over-refusal is the cheap side: the runner cannot know what the shell will run, so a
  // grep for `splash-ctl` is refused and costs one grep typed by hand. Pinned so the day
  // somebody wants a word-0 check, the cost being given up is written down somewhere.
  const r = run("grep -c splash-ctl README.md");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refused before exec/);
});

// ------------------------------------------------------- the line and the frozen linter

test("a quote the linter would refuse is DROPPED, not edited", () => {
  // The pointer sits in the OUTPUT only (an env var keeps it out of the command), so the
  // one thing the line can lose is the quote — and it must lose the WHOLE quote, never a
  // colon swapped out to slip past the checker.
  const fix = join(root, "fix");
  mkdirSync(join(fix, "notes"), { recursive: true });
  writeFileSync(join(fix, "notes/plan.md"),
    Array.from({ length: 120 }, (_, i) => `line ${i}`).join("\n"));

  const kept = rec('echo "$PTR"', ["--repo", fix], { env: { PTR: "notes/plan.md:99" } });
  assert.equal(kept.status, 0, kept.stderr);
  assert.equal(kept.record.quoted, true, "the same output is a quote where the file is");

  const dropped = rec('echo "$PTR"', ["--repo", REPO], { env: { PTR: "notes/plan.md:99" } });
  assert.equal(dropped.status, 0, "the line is still pasteable");
  assert.equal(dropped.record.quoted, false);
  assert.match(dropped.record.dropped, /notes\/plan\.md:99/);
  assert.match(dropped.record.line, /`echo "\$PTR" -> exit 0` at /);
  assert.equal(dropped.record.out, "notes/plan.md:99\n", "the output is still in the record");
  assert.match(dropped.stderr, /dropped the output quote/);
  // The reason is the linter's, but the linter numbered a PROBE nobody can open: a refusal
  // that cites line 27 of a file that does not exist sends the reader looking for it.
  assert.doesNotMatch(dropped.stderr, /line \d+:/);
  assert.match(dropped.record.dropped, /names a file that is not in/);
});

test("a diary marker in the output costs the quote, not the measurement", () => {
  const { record, status } = rec('echo "$SAY"', [], { env: { SAY: "I think the gate is fine" } });
  assert.equal(status, 0);
  assert.equal(record.quoted, false);
  assert.match(record.dropped, /diary marker/);
  assert.match(record.line, /-> exit 0`/);
});

test("a command the linter refuses is reported unsafe (exit 4), not handed over quietly", () => {
  // Nothing can be dropped here: the pointer is in the COMMAND, which is the one part of
  // the line the record cannot lose. Exit 4 says "recorded, do not paste".
  const r = rec("echo ok # notes/nope.py:99");
  assert.equal(r.status, 4, `expected 4, got ${r.status}: ${r.stderr}`);
  assert.equal(r.record.lint, "unsafe");
  assert.match(r.stderr, /would be refused, do not paste it/);
  assert.doesNotMatch(r.stderr, /line \d+:/, "no probe line number in a caller's reason");
  assert.match(r.record.lint_reasons.join(" "), /notes\/nope\.py:99/);
  // The objection is the command, so the quote is not lost for it: the invariant on every
  // branch is that `quoted` is true exactly when the line carries the quote, and a line
  // nobody can paste is no reason to throw a reading away.
  assert.equal(r.record.quoted, true, "the quote is not the objection, so it is not lost");
  assert.match(r.record.line, /: ok` at /, "the line still carries the reading");
  assert.equal(r.record.dropped, "", "nothing was dropped, so nothing is said about one");
});

test("every reason a quote was refused is carried, not just the first", () => {
  // A quote refused for a diary marker AND an unresolvable pointer is two things the
  // writer has to fix; reporting one and losing the other sends them back a second time.
  const { record } = rec('echo "$SAY"', [],
    { env: { SAY: "I think notes/nowhere.py:9 is the cause" } });
  assert.equal(record.quoted, false);
  assert.match(record.dropped, /diary marker/);
  assert.match(record.dropped, /notes\/nowhere\.py:9/);
});

test("--no-lint hands the quote over unchecked, and says it was not checked", () => {
  const r = rec('echo "$PTR"', ["--no-lint"], { env: { PTR: "notes/nowhere.py:9" } });
  assert.equal(r.status, 0);
  assert.equal(r.record.lint, "unchecked");
  assert.equal(r.record.quoted, true, "nothing was decided, so nothing was dropped");
  assert.match(r.stderr, /not to ask/);
});

test("a runner with no linter beside it says NOTHING WAS CHECKED, and keeps the quote", () => {
  // `lint_line` imports handoff.py from its own directory, so copying measure.py out on its
  // own makes the import fail — the branch that decides whether a broken install is a
  // silent pass. The honest answer is `unchecked` with the quote KEPT: a runner that reads
  // its own absence as a verdict passes whatever it likes whenever the import breaks, and
  // one that dropped the quote there would hide a reading for a checker that never ran.
  const lone = join(root, "lone");
  mkdirSync(lone, { recursive: true });
  copyFileSync(MEASURE, join(lone, "measure.py"));
  const r = spawnSync(PY, [join(lone, "measure.py"), "run", "--json", "--", 'echo "$PTR"'], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    cwd: REPO, env: { ...process.env, PTR: "notes/nowhere.py:9" },
  });
  assert.equal(r.status, 0, r.stderr);
  const record = JSON.parse(r.stdout);
  assert.equal(record.lint, "unchecked");
  assert.equal(record.quoted, true, "nothing was decided, so nothing was dropped");
  assert.match(r.stderr, /could not be imported/);
});

test("the lines the runner writes pass the §4 they are written for", () => {
  // The interop pin the task names: these lines, pasted into the handoff EXAMPLE's §4,
  // must survive the FROZEN linter — including the capped line and the timed-out one.
  const lines = [
    rec("printf 'gate-ok\\n'").record.line,
    rec("printf 'a\\nb\\n'; exit 3").record.line,
    rec("python3 -c 'print(chr(122) * 5000)'", ["--cap", "300"]).record.line,
    rec("sleep 9", ["--timeout", "0.3"]).record.line,
  ];
  const r = lint(intoExample(lines));
  assert.equal(r.status, 0, `the linter refused a runner line:\n${r.stderr}`);
});

test("the example the runner shows is a §4 the linter accepts", () => {
  const ex = spawnSync(PY, [MEASURE, "example"], { encoding: "utf8" });
  assert.equal(ex.status, 0, ex.stderr);
  const lines = ex.stdout.trimEnd().split("\n");
  assert.equal(lines.length, 3, "a pass, a timeout, and a capped output");
  for (const line of lines) assert.match(line, LINE);
  const r = lint(intoExample(lines));
  assert.equal(r.status, 0, `the runner's own example is refused:\n${r.stderr}`);
});

// ------------------------------------------------------------------------ usage

test("a measurement that cannot be taken is exit 2, and says what is missing", () => {
  const cases = [
    [["--", ""], /empty/],
    [["--", "echo a\necho b"], /one line/],
    [["--cap", "0", "--", "true"], /cap/],
    [["--timeout", "0", "--", "true"], /timeout/],
    [["--cwd", join(root, "no-such-dir"), "--", "true"], /no such directory to measure in/],
    [["--repo", join(root, "no-such-dir"), "--", "true"], /no such directory to lint/],
  ];
  for (const [args, own] of cases) {
    const r = spawnSync(PY, [MEASURE, "run", ...args], { encoding: "utf8" });
    assert.equal(r.status, 2, `expected 2 for ${JSON.stringify(args)}: ${r.status} ${r.stderr}`);
    assert.match(r.stderr, own);
  }
});

test("--cwd is where the command runs, and the record names the directory", () => {
  const dir = mkdtempSync(join(root, "cwd-"));
  writeFileSync(join(dir, "marker"), "x");
  const { record } = rec("ls", ["--cwd", dir]);
  assert.equal(record.out.trim(), "marker");
  assert.equal(realpathSync(record.cwd), realpathSync(dir));
});

test("a directory the command cannot enter is a measurement that cannot be taken, not a crash", () => {
  // The `--cwd` check passes and the EXEC refuses: the ground moved, or the mode says no.
  // That is exit 2 (cannot measure) and never exit 3 (the runner broke), because nothing
  // was started and there is no half-written record to explain. On a box that runs the
  // suite as root a 000 directory is walked through, so what is always asserted is that
  // the answer is not a crash; where the mode is enforced, the refusal is named.
  const dir = mkdtempSync(join(root, "noexec-"));
  chmodSync(dir, 0o000);
  try {
    const r = run("true", ["--cwd", dir]);
    assert.notEqual(r.status, 3, `the runner crashed: ${r.stderr}`);
    if (r.status === 2) assert.match(r.stderr, /could not be started/);
  } finally {
    chmodSync(dir, 0o700);
  }
});
