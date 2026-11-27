/**
 * The §4 runner (T4b.1): run it, stamp it, never read it.
 *
 * `lib/measure.py` writes the one line §4 STATE accepts, and the line's authority is that
 * a PROGRAM took the reading — §4 is the section the model does not write
 * (`notes/handoff-protocol.md`). The classes the task names are all here: exit 0, exit 1,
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
 *     said, never edited: a quote edited to please a checker is evidence edited.
 *
 * The kill cases pin the process GROUP, not the leader: `sleep 30 & sleep 30` survives a
 * kill of the shell and keeps the pipe's write end open, which is exactly how a leg that
 * was timed out goes on hanging.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, chmodSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
    cwd: over.cwd ?? REPO, env: { ...process.env, ...(over.env ?? {}) } },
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

// ---------------------------------------------------------------------- bounds

test("a hang is stopped at its timeout, and no exit code is invented for it", () => {
  const { record } = rec("sleep 30", ["--timeout", "0.4"]);
  assert.equal(record.exit, null, "a killed command has no exit code to report");
  assert.equal(record.timed_out, true);
  assert.match(record.line, /-> timeout after 0\.4s`/);
  assert.ok(record.wall < 5, `the runner kept waiting on a command it had timed out: ${record.wall}`);
  assert.equal(spawnSync("pgrep", ["-f", "sleep 30"]).status, 1, "the sleep is still running");
});

test("a background child dies with the leg: the GROUP is killed, not the leader", () => {
  // `sleep 29 & sleep 29` — killing the shell leaves the children alive AND holding the
  // pipe's write end, so the runner's own read never sees EOF: the timed-out leg hangs.
  const { record } = rec("sleep 29 & sleep 29", ["--timeout", "0.4"]);
  assert.equal(record.timed_out, true);
  assert.equal(spawnSync("pgrep", ["-f", "sleep 29"]).status, 1, "a child survived the kill");
});

test("a leader that exits 0 with its work still holding the pipe has not answered", () => {
  // The leader prints and exits 0; the backgrounded child keeps the pipe's write end open
  // and prints nothing. A gate that has not finished producing output has not answered, so
  // the record says `timeout` rather than quoting the leader's 0 under an exit code a
  // reader would trust — and the child that held the pipe is not left resident.
  const { record } = rec("echo started; sleep 28 & exit 0", ["--timeout", "0.5"]);
  assert.equal(record.timed_out, true);
  assert.equal(record.exit, null, "the leader's 0 is not an answer while the output is open");
  assert.match(record.line, /-> timeout after 0\.5s: started`/, "what it printed before the cut is still quoted");
  assert.equal(spawnSync("pgrep", ["-f", "sleep 28"]).status, 1, "the pipe-holder survived");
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

test("asking is not swapping: a read-only verb measures fine", () => {
  // The guard is on the verbs that reach the port, not on the word `pibar` — a runner that
  // refused the name could not measure `pibar status`, which is a legitimate reading.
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
});

test("--no-lint hands the quote over unchecked, and says it was not checked", () => {
  const r = rec('echo "$PTR"', ["--no-lint"], { env: { PTR: "notes/nowhere.py:9" } });
  assert.equal(r.status, 0);
  assert.equal(r.record.lint, "unchecked");
  assert.equal(r.record.quoted, true, "nothing was decided, so nothing was dropped");
  assert.match(r.stderr, /not to ask/);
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
