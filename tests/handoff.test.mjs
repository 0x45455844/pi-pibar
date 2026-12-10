/**
 * The handoff boundary (T4a): the SHAPE of the file the leg reads.
 *
 * `lib/handoff.py` owns the rules; `pibar handoff` asks it before the file is written and
 * `pibar run` asks it again at the boundary, before the first engine verb. This file is
 * the fixtures: one per refusal class, each written so it fails for ITS OWN reason and
 * nothing else — a fixture that trips three rules proves the linter fires, not that it
 * distinguishes, and the distinction is what makes a refusal actionable.
 *
 * The classes are the protocol's (`notes/handoff-protocol.md`): a missing section, a bare
 * number where a command belongs, a §4 STATE line with no stamp, an unresolvable pointer,
 * a diary marker, and the RESULT that is present at send time — the tell of a handoff a
 * hand typed. Plus the two things the boundary is for: `run` refuses a hand-typed handoff
 * BEFORE it stops the engine, and a handoff that passes lets the whole swap run.
 *
 * Pointers resolve against a fixture repo built here (`git init`, three files, one
 * commit), so `file:line`, `§ heading` and sha resolution are exercised rather than
 * stubbed — and the example the tool itself prints is checked against THIS repo, the way
 * `result-shape.test.mjs` pins the RESULT example.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const LINTER = join(REPO, "lib", "handoff.py");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const PY = process.env.PY || "python3";

const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
const ED = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";

let root;
let fix;          // the fixture repo every pointer in every fixture resolves against
let sha;          // a short sha in it that the linter treats as a sha (letter AND digit)
let server;
let port;
let stateDir;
let home;
let calls;
let tick = 0;

const git = (args, cwd = fix) => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-handoff-"));

  // ---- the fixture repo: a file with lines, a file with no extension, a file with
  // headings, and one commit whose short sha the linter will treat as a sha.
  fix = join(root, "fix");
  mkdirSync(join(fix, "lib"), { recursive: true });
  mkdirSync(join(fix, "bin"), { recursive: true });
  mkdirSync(join(fix, "notes"), { recursive: true });
  writeFileSync(join(fix, "lib/thing.py"),
    "# one\n# two\nRULE = 1\n# four\n# five\n# six\n# seven\n# eight\n# nine\n");
  writeFileSync(join(fix, "bin/run"), "#!/bin/sh\nexec python3 lib/thing.py\n");
  writeFileSync(join(fix, "notes/plan.md"),
    "# The plan\n\n## The rules that make it survive\n\nRun the gate.\n\n## Gates\n\n`npm test`.\n");
  writeFileSync(join(fix, "README.md"), "# Fix\n\n## Gates\n\n`npm test`.\n");
  // The gate file a §4 line can inherit: the protocol's `§4 stamps inherited: <path>`.
  writeFileSync(join(fix, ".gate"), "#!/bin/sh\nnpm test -q\n");
  // R5: a gate whose NAME contains a bracket — legal on every filesystem we run on, and the
  // excluded-character class used to truncate it to `weird` and refuse the real file.
  writeFileSync(join(fix, "weird].gate"), "#!/bin/sh\nnpm test -q\n");
  git(["init", "-q"]);
  git(["config", "user.email", "tests@example.com"]);
  git(["config", "user.name", "pibar tests"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "the fixture repo"]);
  // A short sha of all digits or all letters is a sha the linter cannot tell from a byte
  // count or a word, so it skips it. Commit until the fixture's sha is one it will resolve,
  // or the sha test below would be pinning the filter instead of the resolution.
  for (let i = 0; i < 25; i += 1) {
    sha = git(["rev-parse", "--short", "HEAD"]);
    if (/[a-f]/.test(sha) && /\d/.test(sha)) break;
    git(["commit", "-q", "--allow-empty", "-m", `pin sha ${i}`]);
  }
  assert.match(sha, /^[0-9a-f]*[a-f][0-9a-f]*$/, "the fixture sha holds a letter");
  assert.match(sha, /\d/, "the fixture sha holds a digit");

  // ---- the fake engine, for the two cases that walk the real machine.
  stateDir = join(root, "engine");
  mkdirSync(stateDir);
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
  server = startFakeEngine(stateDir);
  // listen() is async: address() is null until the ephemeral port is bound, and that port
  // IS the engine's identity — so the wait happens ONCE, here. A `once("listening")` in a
  // later hook would never fire again and the suite would hang instead of failing.
  await new Promise((done) => server.once("listening", done));
  port = server.address().port;
});

after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------ the fixture

// The §2 bullet every fixture cuts, as it sits in the good handoff: the number is on the
// first physical line and the command that produces it on the second, which is how a
// wrapped bullet reads to a human and to the checker.
const CEILING = "- The ceiling is the deliverable: 12 tests green\n"
  + "  (`python3 -m pytest -q -> 12 passed`).";

// The handoff every refusal fixture is cut from: §0–§6 present, §7 absent, every number
// beside its command, every §4 line stamped, every pointer resolving in `fix`.
const GOOD = () => `---
id: r-2026-11-27-101112
role: reviewer
engine: ED/Splash:8100
parent_session: 4f0a1e6c-2f0e-4a53-9b3a-7c0d3e9a1b24
cwd: ${fix}
scope: [${sha}]
gate: "python3 -m pytest -q -> 12 passed"
sent_at_fill: 0.488
deadline_s: 900
---

## 1. TASK

Review the linter against the protocol. The scope is the commit named in the front matter,
and the gate ran before the send.

## 2. REASONING

- A rule with two implementations drifts: \`lib/thing.py:3\` is where the rule is written,
  and \`bin/run:2\` is the second hand that asks it.
${CEILING}

## 3. JOB

- Read \`lib/thing.py:3\` and answer the question in notes/plan.md § The rules.
- The gate already ran: \`python3 -m pytest -q -> 12 passed\`.
- The leg's surface is the profile's; see README.md § Gates.

## 4. STATE

- \`git rev-parse --short HEAD -> ${sha}\` at 2026-11-27T10:11:12Z
- \`python3 -m pytest -q -> 12 passed\` at 2026-11-27T10:12:03Z

## 5. RULINGS

- Do not re-open the count question: a round returns every finding at every tier.

## 6. NEXT

1. Fix every finding, then re-run \`python3 -m pytest -q\`.
2. Reserved to dykzei: reintegrating into main.
3. Read §7 when it lands — the conductor appends the RESULT there, verbatim.
`;

/** Cut one hole in the good handoff: replace `from` with `to`, or drop the block. */
const cut = (text, from, to = "") => {
  assert.ok(text.includes(from), `the fixture no longer contains: ${from}`);
  return text.replace(from, to);
};

const check = (text, repo = fix) =>
  spawnSync(PY, [LINTER, "check", "-", "--repo", repo], { input: text, encoding: "utf8" });

/**
 * Refuse for exactly ONE reason, and that reason is the class under test. The count is the
 * pin: a fixture that trips three rules says nothing about whether the linter can tell
 * them apart, and a refusal the writer cannot act on is not a refusal.
 */
const refuses = (text, own, repo = fix) => {
  const r = check(text, repo);
  const reasons = r.stderr.trim().split("\n").filter(Boolean);
  assert.equal(r.status, 1, `expected a refusal, got exit ${r.status} of:\n${r.stderr}`);
  assert.equal(reasons.length, 1, `expected one reason, got ${reasons.length}:\n${r.stderr}`);
  assert.match(reasons[0], own);
  return reasons[0];
};

const accepts = (text, repo = fix) => {
  const r = check(text, repo);
  assert.equal(r.status, 0, `expected a pass, refused:\n${r.stderr}`);
  return r.stdout.trim().split("\x1f");
};

// ------------------------------------------------- the pibar machine (run boundary)

const engineFile = () => join(stateDir, String(port));
const serve = (id) => writeFileSync(engineFile(), id);
const served = () => (existsSync(engineFile()) ? readFileSync(engineFile(), "utf8").trim() : "");
const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
const verbs = () => [...callsText().matchAll(/cmd=(\w+)/g)].map((m) => m[1]);
const requestId = (text) => {
  const m = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(m, `no request id in:\n${text}`);
  return m[0];
};
const readState = (id) => {
  const r = spawnSync(PY, [join(REPO, "lib", "state.py"), "view", join(home, "state", `${id}.json`)],
    { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};
const readLog = (id) => readFileSync(join(home, "log", `${id}.log`), "utf8");

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_PY: PY,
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
    PIBAR_SD_START_S: "0",
    PIBAR_DELEGATOR: join(root, "profiles.json"),
    PI_SESSION_ID: "sess-parent-1",
    TMUX: "/tmp/fake-tmux,1,0",
    TMUX_PANE: "%1",
    FAKE_STATE: stateDir,
    FAKE_CALLS: calls,
    FAKE_EM_MODEL: EM,
    FAKE_DEFAULT_MODEL: ED,
    FAKE_PI_PIDS: "4242",
    FAKE_PANE_SEQ: join(stateDir, "pane-seq"),
    FAKE_PANE_LINE: join(stateDir, "pane-line"),
    ...over,
  };
}

// Async because the fake engine is an IN-PROCESS server: spawnSync blocks the event loop
// that answers it, and the conductor's ready probe times out on an engine that is up.
function pibar(args, over = {}) {
  const { env: extra, ...rest } = over;
  return new Promise((resolvePromise, reject) => {
    const child = spawn(PIBAR, args, {
      stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

beforeEach(async () => {
  tick += 1;
  home = join(root, `home-${tick}`);
  mkdirSync(join(home, "state"), { recursive: true });
  mkdirSync(join(home, "log"), { recursive: true });
  calls = join(root, `calls-${tick}`);
  for (const junk of ["busy", `dies-${port}`, "pane-seq", "pane-line"]) {
    rmSync(join(stateDir, junk), { force: true });
  }
  port = server.address().port;
  serve(EM);
});

// ---------------------------------------------------------------- the shape holds

test("the good handoff passes, and the summary names what the checker counted", () => {
  const [head, sections, state, pointers] = accepts(GOOD());
  assert.equal(head, "ok");
  assert.equal(sections, "sections=6", "§0–§6 present, §7 absent at send time");
  assert.equal(state, "state=2", "two STATE lines, each with a command and a stamp");
  assert.ok(Number(pointers.split("=")[1]) >= 4, `pointers counted: ${pointers}`);
});

test("the example the tool prints is a handoff the checker accepts, in this repo", () => {
  // The same pin `result-shape.test.mjs` puts on the RESULT example: the sample a writer
  // is told to match must pass the checker that will refuse it, or the writer spends its
  // warm turns discovering that the tool and its own example disagree.
  const example = spawnSync(PY, [LINTER, "example"], { encoding: "utf8" });
  assert.equal(example.status, 0, example.stderr);
  const r = check(example.stdout, REPO);
  assert.equal(r.status, 0, `the tool's own example is refused:\n${r.stderr}`);
});

test("a provider, a port and an address are not pointers", () => {
  // `ED/Splash:8100` is a leg and a port. Resolving it as `file:8100` would refuse every
  // handoff that names the engine it ran on, and a rule that cries wolf gets switched off.
  const text = GOOD().replace("- The gate already ran:",
    "- The leg ran on ED/Splash:8100, and the box answered 127.0.0.1:8100.\n- The gate already ran:");
  accepts(text);
});

test("a single digit is prose; a measurement is a number that needs its command", () => {
  // The dead numbers were `459` and `144 247`, not "two boxes": the rule is aimed at
  // measurements, and prose about counts of things is not a measurement.
  accepts(GOOD().replace("- Do not re-open the count question",
    "- Two boxes, 4 engines, §4, Q6_K_XL and v1.2.3 are all prose here.\n- Do not re-open the count question"));
});

// ------------------------------------------------------- one fixture per refusal

test("a missing section is refused by name", () => {
  refuses(cut(GOOD(), "## 5. RULINGS\n\n- Do not re-open the count question: a round "
    + "returns every finding at every tier.\n\n"),
  /§5 RULINGS is missing/);
});

test("a section that is present and empty is refused too", () => {
  refuses(cut(GOOD(), "- Do not re-open the count question: a round returns every finding "
    + "at every tier.\n", "\n"),
  /§5 RULINGS \(line \d+\) is empty/);
});

test("a §7 RESULT at send time is the tell of a handoff a hand typed", () => {
  // The conductor appends the RESULT when the leg ends. One that arrives already written
  // did not come from a leg — and forwarding a fresh SM onto it is the failure the fork
  // exists for, so the ABSENCE of §7 is part of the shape.
  refuses(GOOD() + "\n## 7. RESULT\n\nVERDICT: safe to reintegrate\n",
    /§7 RESULT is present at send time/);
});

test("a wrapped bullet is one claim: the command on its second line attends the number",
  () => {
    // Judging physical lines instead would refuse every handoff written in this house's
    // wrapped prose, and a rule that refuses correct input is a rule that gets switched
    // off. The good handoff is itself the pin; this one says which rule it is pinning.
    accepts(GOOD().replace(CEILING,
      "- The wall clock is 48 minutes\n  (`python3 -m pytest -q -> 12 passed`)."));
    refuses(GOOD().replace(CEILING, "- The wall clock is 48 minutes\n  and it is too long."),
      /\(§2 REASONING\): 48 is a number with no command beside it/);
  });

test("a bare number in §2 is refused: the command that produces it is not on the line", () => {
  // The highest-value rule in the protocol: `SESSION_G.md` carried two dead numbers and
  // both cost the next session real turns to discover by hand.
  const reason = refuses(cut(GOOD(), CEILING,
    "- The ceiling is 144247 bytes and it is too low."),
  /\(§2 REASONING\): 144247 is a number with no command beside it/);
  assert.match(reason, /drop the number/, "the refusal says what to do about it");
});

test("a decimal measurement is a number too", () => {
  refuses(cut(GOOD(), CEILING, "- The swap is 5.6x faster than the old box."),
  /\(§2 REASONING\): 5\.6x is a number with no command beside it/);
});

test("a tilde means approximately, not not measured", () => {
  // P3-1: `~` sat in the lookbehind class, so the shape this house writes its measured
  // prose IN (`~176 tok/s`, `~1800 s`) was invisible to the rule the protocol calls the
  // highest-value one — a §2 of tilde-numbers walked through it clean.
  for (const line of ["- The ceiling is ~176 tok/s", "- The wait is ~20% longer",
    "- The swap is ~5.6x faster"]) {
    refuses(cut(GOOD(), CEILING, line), /is a number with no command beside it/);
  }
  // And the tilde that starts a home-relative PATH is still not a number: a path puts `/`
  // after the tilde, and a `file:line` is scrubbed before numbers are looked for.
  accepts(cut(GOOD(), CEILING,
    "- The ceiling is 12 tests (`python3 -m pytest -q -> 12 passed`), see ~/.pi-pkgs/pibar"));
});

test("a §4 STATE line with no stamp is refused — a hand-typed §4 is impossible", () => {
  refuses(cut(GOOD(),
    "- `python3 -m pytest -q -> 12 passed` at 2026-11-27T10:12:03Z",
    "- `python3 -m pytest -q -> 12 passed`"),
  /\(§4 STATE\): no stamp/);
});

test("a §4 STATE line with no command is refused", () => {
  // Stamped but not measured: a timestamp on a claim is still a claim. §4 is the tool's
  // section, so prose in it means somebody typed it.
  refuses(cut(GOOD(),
    `- \`git rev-parse --short HEAD -> ${sha}\` at 2026-11-27T10:11:12Z`,
    "- the tree is clean and the gate is green at 2026-11-27T10:11:12Z"),
  /\(§4 STATE\): .* states a fact with no command/);
});

test("a §4 that is a paste is refused: every line carries its own command and stamp", () => {
  // A fenced block would otherwise dodge the per-line rule, and the lines inside it are
  // output nobody measured — which is the hole this closes.
  refuses(cut(GOOD(),
    `- \`git rev-parse --short HEAD -> ${sha}\` at 2026-11-27T10:11:12Z
- \`python3 -m pytest -q -> 12 passed\` at 2026-11-27T10:12:03Z`,
    "```\n12 passed in 3.21s\n```"),
  /§4 STATE is a paste, not a list/);
});

test("a fence that never closes is refused: it would hide the rest of the file", () => {
  // Verbatim output is not linted, so an unclosed fence is a way to stop the checker
  // reading anything below it — a bypass of every rule in the file, and a validator with
  // a bypass is not a gate. R1-F8: found as a `noted` line and fixed, not rejected.
  refuses(GOOD() + "\n```\n- the sky is green and the gate is red\n",
    /a code fence opens here and never closes/);
});

test("a §4 `inherited: <path>` line is the protocol's own shape, and its own stamp", () => {
  // The protocol: "§4 stamps `inherited: <path>`" — the marker IS the stamp, and the
  // command lives in the file it names. R1-F1: the first implementation refused every
  // shape of it (the bullet was still on the line when `startswith` was tested, and the
  // timestamp rule fired on a line the protocol says needs no timestamp).
  const gate = "- `git rev-parse --short HEAD -> " + sha + "` at 2026-11-27T10:11:12Z";
  for (const shape of [
    "- inherited: .gate",                      // bulleted, the house shape
    "inherited: .gate",                         // unbulleted
    "- `npm test -q -> 12 passed` (inherited: .gate)",  // with a command beside it
    "- (inherited: .gate)",                     // a parenthetical of its own
    '- inherited: ".gate,"',                    // R3-F1: punctuation inside the quotes
    "- inherited: .gate.",                      // the sentence's own full stop
    "- inherited: weird].gate",                 // R5: `]` is a legal character in a name
  ]) {
    accepts(cut(GOOD(), gate, `${shape}\n${gate}`));
  }
  // And the one thing that DOES apply to it: the gate the line inherits has to exist, or
  // the leg is sent to run something that is not there.
  refuses(cut(GOOD(), gate, "- inherited: .no-such-gate\n" + gate),
    /inherited: \.no-such-gate is not a file the leg can run/);

  // D1 (round 2): the waiver must not be "the marker appears somewhere on the line". A
  // line that MENTIONS a gate it inherits is prose about a gate — and a §4 that passes on
  // prose is the hand-typed §4 the stamp rule exists to make impossible, surviving BOTH
  // boundaries because both callers run this same check.
  const dodge = /states a fact with no command/;
  const reason1 = refuses(cut(GOOD(), gate, "- The gate passed (inherited: .gate)\n" + gate),
    dodge);
  assert.match(reason1, /stamps a line; it does not measure one/,
    "the refusal names the marker as the dodge it is");
  // R3-D1: the shape that still got through the "anywhere on the line" waiver — the marker
  // hidden inside a code span, where the span itself satisfies the command rule and the
  // marker waived the stamp. A marker counts in STAMP POSITION (leading the line, or a
  // parenthetical of its own) and nowhere else.
  refuses(cut(GOOD(), gate, "- `the gate is inherited: .gate and it passed`\n" + gate),
    /no stamp — .*LEADS it or stands in a parenthetical/s);
  // Prose that mentions the marker mid-sentence waives NOTHING, so both rules fire — and
  // that is the right answer, not a doubled message: the line has neither command nor stamp.
  const neither = check(cut(GOOD(), gate, "- I inherited: .gate from the old run\n" + gate));
  assert.equal(neither.status, 1, neither.stdout + neither.stderr);
  const both = neither.stderr.trim().split("\n");
  assert.equal(both.length, 2, `expected both rules to fire, got:\n${neither.stderr}`);
  assert.match(both.join(" "), /states a fact with no command/);
  assert.match(both.join(" "), /no stamp —/);
  // A marker plus a real command is still fine: the command is the measurement, the
  // marker is where the command came from.
  accepts(cut(GOOD(), gate,
    "- `python3 -m pytest -q -> 12 passed` (inherited: .gate)\n" + gate));

  // R4-F1: the command waiver belongs to a stamp that SURVIVED, not to text that looks like
  // one. These four reached the `continue` on shape alone and passed §4 with nothing
  // measured and no gate verified — a hand can type any of them, and each was refused at
  // 5cee94c, so this is a bypass my own position fix opened.
  for (const shape of [
    "- inherited: .",              // the path strips to nothing: no gate was named
    "- (inherited: .",             // unclosed bracket AND an empty gate
    "- (inherited: .no-such",      // unclosed bracket: no stamp, so no existence check
    "- [inherited: .no-such",      // the same with a square bracket
    "- (inherited: .gate]",        // R4-F2: the closer must match the opener
    "- [inherited: .gate)",        // ... and a real gate does not excuse a mismatch
  ]) {
    const r = check(cut(GOOD(), gate, `${shape}\n` + gate));
    assert.equal(r.status, 1, `${shape}: expected a refusal, got exit ${r.status}`);
    assert.match(r.stderr, /no stamp|states a fact with no command/,
      `${shape}: refused, but not for the §4 rules:\n${r.stderr}`);
  }

  // An absolute gate is not looked for inside the repo, and the message must not say it was.
  refuses(cut(GOOD(), gate, "- inherited: /definitely/not/here/.gate\n" + gate),
    /is not a file the leg can run .*looked for as written/);
});

test("a long number list does not hang the checker", () => {
  // R1-F2, and D2 on top of it: the first fix guarded MULT per LINE, so one `1x` anywhere
  // on the line re-armed the quadratic path for the whole rest of it (measured: the bare
  // 200 KB list 0.017 s, the same list after a `1x ` 79.4 s). The pattern is now linear by
  // construction — the run is matched, its tail is tested in code — so BOTH shapes have to
  // finish. The timeout is the pin: a case that passes slowly proves nothing.
  const run = "1000,".repeat(50000);   // ~200 KB on one line
  for (const [name, line] of [["no multiplier on the line", `- The pids are ${run}`],
    ["a multiplier earlier on the line", `- The swap is 1x faster; the pids are ${run}`]]) {
    const r = spawnSync(PY, [LINTER, "check", "-", "--repo", fix], {
      input: cut(GOOD(), CEILING, line), encoding: "utf8", timeout: 20000,
    });
    assert.notEqual(r.status, null, `${name}: the checker did not finish in 20 s (${r.signal})`);
    assert.equal(r.status, 1, `${name}: it still refuses the unattended numbers`);
    assert.match(r.stderr, /is a number with no command beside it/);
    assert.doesNotMatch(r.stderr, /1000,1000,1000,1000,1000,1000,1000,1000/,
      "a refusal about a 200 KB paste must not paste it back into the log");
  }
});

test("absurd input is refused, not crashed on", () => {
  // `int()` of a >4300-digit string raises in Python 3.11+, and a linter that crashes on
  // absurd input cannot be told apart from one that reached a verdict.
  const r = check(cut(GOOD(), CEILING, `- See §${"9".repeat(5000)} for the detail.`));
  assert.equal(r.status, 1, `expected a refusal, got exit ${r.status}: ${r.stderr.slice(0, 200)}`);
  assert.match(r.stderr, /names a section this handoff does not have/);
});

test("a file that is not UTF-8 is a cannot-check (2), and an internal error is (3)", () => {
  // Three verdicts, three codes: 1 is "the handoff is wrong", 2 is "nothing was read", 3
  // is "nothing was decided". A caller that reads 2 or 3 as a refusal sends the writer to
  // fix a file that was never the problem.
  const binary = join(root, "not-text.md");
  writeFileSync(binary, Buffer.from([0xff, 0xfe, 0x00, 0x41, 0xff]));
  const unreadable = spawnSync(PY, [LINTER, "check", binary, "--repo", fix], { encoding: "utf8" });
  assert.equal(unreadable.status, 2, unreadable.stderr);
  assert.match(unreadable.stderr, /not UTF-8/);

  // The internal-error path, forced in-process: a checker that raises must exit 3 and
  // print nothing on stdout, or `run` would log a crash as a shape failure.
  const crash = spawnSync(PY, ["-c", [
    "import sys",
    `sys.path.insert(0, ${JSON.stringify(join(REPO, "lib"))})`,
    "import handoff",
    "def boom(*a, **k): raise RuntimeError('boom')",
    "handoff.check = boom",
    `sys.argv = ['handoff.py', 'check', '-', '--repo', ${JSON.stringify(fix)}]`,
    "raise SystemExit(handoff.main(sys.argv))",
  ].join("\n")], { input: GOOD(), encoding: "utf8" });
  assert.equal(crash.status, 3, `${crash.stdout}${crash.stderr}`);
  assert.match(crash.stderr, /internal error, nothing was decided/);
  assert.equal(crash.stdout, "", "a crash leaves stdout empty for the caller that parses it");
});

test("a refusal names the line the number is on, not one that contains it", () => {
  // R1-F4: `locate` substring-searched the token, so `48` was found inside `480` on the
  // line above and the writer was sent to the wrong line. The offset maps back now.
  const text = GOOD().replace(CEILING, "- The count is 480\n  and the other is 48");
  const r = check(text);
  assert.equal(r.status, 1, r.stderr);
  const named = (token) => {
    const m = new RegExp(`line (\\d+) \\(§2 REASONING\\): ${token} is`).exec(r.stderr);
    assert.ok(m, `no refusal for ${token}:\n${r.stderr}`);
    return Number(m[1]);
  };
  const lineOf = (needle) => text.split("\n").findIndex((one) => one.includes(needle)) + 1;
  assert.equal(named("480"), lineOf("- The count is 480"));
  assert.equal(named("48"), lineOf("and the other is 48"),
    "`48` is inside `480`: the offset maps it to its own line");
});

test("a pointer to a file that is not in the repo is refused", () => {
  refuses(cut(GOOD(), "`lib/thing.py:3` is where the rule is written",
    "`lib/gone.py:3` is where the rule is written"),
  /the pointer lib\/gone\.py:3 names a file that is not in/);
});

test("a pointer past the end of the file is refused", () => {
  refuses(cut(GOOD(), "`lib/thing.py:3` is where the rule is written",
    "`lib/thing.py:999` is where the rule is written"),
  /lib\/thing\.py has fewer than 999 lines/);
});

test("a sha that is not an object in the repo is refused", () => {
  refuses(cut(GOOD(), `scope: [${sha}]`, `scope: [${sha}, deadbeef1]`),
  /sha deadbeef1 is not an object in/);
});

test("a § reference names a heading that exists, or it is refused", () => {
  refuses(cut(GOOD(), "notes/plan.md § The rules", "notes/plan.md § The loose ends"),
  /§The loose ends names no heading/);
});

test("a § reference into a file that is not here is refused", () => {
  refuses(cut(GOOD(), "notes/plan.md § The rules", "notes/gone.md § The rules"),
  /notes\/gone\.md is not in .* names a heading in a file that is not here/);
});

test("a diary marker is refused: a handoff is not a transcript", () => {
  const reason = refuses(cut(GOOD(), CEILING,
    "- We decided the ceiling is the deliverable and it is fine."),
  /is a diary marker/);
  assert.match(reason, /not a transcript/);
  // The possessive contraction, and the recap a writer reaches for at the end of a §2.
  refuses(cut(GOOD(), CEILING, "- Let's keep the ceiling where it is."), /diary marker/);
  refuses(cut(GOOD(), CEILING, "- Recap: the ceiling is the deliverable."), /diary marker/);
  // "this lets the reader" is prose; only the imperative "let's" is the diary voice.
  accepts(GOOD().replace(CEILING,
    "- The ceiling is the deliverable: 12 tests green, and this lets the reader stop here\n"
    + "  (`python3 -m pytest -q -> 12 passed`)."));
});

test("front matter missing a key is refused by name", () => {
  refuses(cut(GOOD(), 'gate: "python3 -m pytest -q -> 12 passed"\n', ""),
  /front matter has no gate/);
});

test("front matter with an empty value is refused", () => {
  refuses(cut(GOOD(), `cwd: ${fix}`, "cwd:"), /front matter cwd: is empty/);
});

test("deadline_s wants whole seconds", () => {
  refuses(cut(GOOD(), "deadline_s: 900", "deadline_s: 15 minutes"),
  /deadline_s wants whole seconds/);
});

test("a handoff with no front matter is refused", () => {
  refuses(GOOD().replace(/^---[\s\S]*?---\n/, ""), /no front matter/);
});

test("a section that appears twice is refused: the reader takes the first", () => {
  refuses(GOOD() + "\n## 2. REASONING\n\n- One more point, added later.\n",
  /§2 appears twice/);
});

// ------------------------------------------------------------------- the CLI shape

test("check reports a refusal on stderr and its summary on stdout, never the reverse", () => {
  const target = join(root, "handoff-bad.md");
  writeFileSync(target, cut(GOOD(), "## 5. RULINGS\n\n- Do not re-open the count question: a "
    + "round returns every finding at every tier.\n\n", ""));
  const r = spawnSync(PY, [LINTER, "check", target, "--repo", fix], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "", "a refusal leaves stdout empty for the caller that parses it");
  assert.match(r.stderr, /§5 RULINGS is missing/);

  const good = join(root, "handoff-good.md");
  writeFileSync(good, GOOD());
  const ok = spawnSync(PY, [LINTER, "check", good, "--repo", fix], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^ok\x1fsections=6\x1fstate=2\x1fpointers=\d+\n$/);
  assert.equal(ok.stderr, "");
});

test("a file that is not there is an error (2), not a handoff that is wrong (1)", () => {
  // The distinction is the one `result.py` draws too: a caller that cannot read the file
  // has no verdict, and exit 1 would be read as "the writer wrote a bad handoff".
  const r = spawnSync(PY, [LINTER, "check", join(root, "nope.md"), "--repo", fix],
    { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read/);
  assert.equal(spawnSync(PY, [LINTER, "check"], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(PY, [LINTER, "nope"], { encoding: "utf8" }).status, 2);
});

test("pibar handoff is the same program: same exit code, same reasons, repo defaults to cwd", async () => {
  const good = join(root, "cli-good.md");
  writeFileSync(good, GOOD());
  const bad = join(root, "cli-bad.md");
  writeFileSync(bad, cut(GOOD(), "## 5. RULINGS\n\n- Do not re-open the count question: a "
    + "round returns every finding at every tier.\n\n", ""));

  const ok = await pibar(["handoff", good], { cwd: fix });
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.match(ok.stdout, /^ok\x1fsections=6/, "stdout is the checker's, unchanged");

  const refused = await pibar(["handoff", bad], { cwd: fix });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /§5 RULINGS is missing/);

  // `--repo` is the only thing the wrapper adds, and it is the thing that makes pointers
  // mean anything: the same file passes in the repo its pointers name and fails outside it.
  const elsewhere = await pibar(["handoff", good], { cwd: root });
  assert.equal(elsewhere.status, 1, "the fixture's pointers do not resolve outside it");
  assert.match(elsewhere.stderr, /names a file that is not in/);
  assert.equal((await pibar(["handoff", good, "--repo", fix], { cwd: root })).status, 0);

  const nothing = await pibar(["handoff"]);
  assert.equal(nothing.status, 2);
  assert.match(nothing.stderr, /wants FILE/);

  // R1-F5: a file whose name starts with a dash is a file, and `--` is the only way to
  // say so. `handoff.py check -dash.md` always allowed one; the wrapper ate it. The name
  // has to be RELATIVE for the dash to be the first character the wrapper sees.
  const dashed = join(root, "-dash.md");
  writeFileSync(dashed, cut(GOOD(), "## 5. RULINGS\n\n- Do not re-open the count question: a "
    + "round returns every finding at every tier.\n\n", ""));
  const dash = await pibar(["handoff", "--repo", fix, "--", "-dash.md"], { cwd: root });
  assert.equal(dash.status, 1, `${dash.stdout}${dash.stderr}`);
  assert.match(dash.stderr, /§5 RULINGS is missing/, "it was checked, not rejected as a flag");
  const eaten = await pibar(["handoff", "-dash.md", "--repo", fix], { cwd: root });
  assert.equal(eaten.status, 2, "without the -- it is still an unknown argument");
  assert.match(eaten.stderr, /goes after --/, "and it says what to do instead");

  // R1-F7: two files is a guess about which one the caller meant.
  const two = await pibar(["handoff", good, bad], { cwd: fix });
  assert.equal(two.status, 2);
  assert.match(two.stderr, /one handoff per call/);

  const example = await pibar(["handoff", "example"]);
  assert.equal(example.status, 0);
  assert.match(example.stdout, /^---\nid: r-/);
});

// ------------------------------------------------- the boundary, on the real machine

test("run refuses a hand-typed handoff BEFORE its first engine verb", async () => {
  // The file a hand typed: a §4 with no stamps and no commands, and no §7 to show for it.
  // It never passed through the writer's ask, so the boundary asks the same program again
  // — and it asks BEFORE `stop EM`, because a refusal after the stop costs a whole swap.
  const typed = join(root, "hand-typed.md");
  writeFileSync(typed, `---
id: r-typed
role: reviewer
engine: ED/Splash:8100
parent_session: 4f0a1e6c-2f0e-4a53-9b3a-7c0d3e9a1b24
cwd: ${fix}
scope: [${sha}]
gate: "python3 -m pytest -q -> 12 passed"
deadline_s: 900
---

## 1. TASK

Review the linter.

## 2. REASONING

- The ceiling is the deliverable.

## 3. JOB

- Read the code and say what is wrong.

## 4. STATE

- the tree is clean and the gate was green
- python tests passed

## 5. RULINGS

- None.

## 6. NEXT

- Come back and read the answer.
`);

  const asked = await pibar(["ask", "--handoff", typed, "--repo", fix]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).request.handoff_file, typed, "the record names the brief");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "the refusal lands BEFORE the first engine verb — the box is still standing");
  const log = readLog(id);
  assert.match(log, /REFUSED  the handoff fails the shape check/);
  assert.match(log, /§4 STATE.*no stamp/, "the refusal says which line and why");
  assert.equal(readState(id).phase, "failed", "the request is closed out, not left stalled");
  assert.match(readState(id).result.exit, /handoff refused/);
  assert.equal(served(), EM, "Decided 9: the box still has its engine, untouched");
  assert.match(log, /RESUME  pi --session sess-parent-1/, "and the resume line still prints");
});

test("a handoff that passes the shape check lets the whole swap run", async () => {
  const file = join(root, "good.md");
  writeFileSync(file, GOOD());
  const asked = await pibar(["ask", "--handoff", file, "--repo", fix]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const log = readLog(id);
  assert.match(log, /HANDOFF  ok sections=6 state=2 pointers=\d+/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)),
    ["stop", "up", "stop", "up"], "the boundary is a gate, not a wall: EM down, ED up, back");
  assert.equal(readState(id).phase, "done");
  assert.equal(served(), EM);
});

test("ask refuses a handoff it cannot read, and submits nothing", async () => {
  const r = await pibar(["ask", "--handoff", join(root, "not-written-yet.md"), "--repo", fix]);
  assert.equal(r.status, 8, r.stdout + r.stderr);
  assert.match(r.stdout, /the handoff is not readable/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
});

test("run tells a handoff that cannot be CHECKED apart from one that is refused", async () => {
  // R1-F3: the boundary used to read any nonzero exit as a shape failure, so a handoff
  // deleted between `ask` and `run` was logged as a malformed brief. The checker's own
  // contract (exit 2 = cannot check, never "the writer wrote a bad handoff") has to
  // survive its second caller too, or the next reader hunts for a defect that is not there.
  const file = join(root, "deleted.md");
  writeFileSync(file, GOOD());
  const id = requestId((await pibar(["ask", "--handoff", file, "--repo", fix])).stdout);
  rmSync(file);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  const log = readLog(id);
  assert.match(log, /could not be CHECKED \(exit 2, not a shape failure\)/);
  assert.match(log, /cannot read/);
  assert.doesNotMatch(log, /fails the shape check/,
    "the log must not claim a shape failure for a file that was never there");
  assert.match(readState(id).result.exit, /handoff could not be checked/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
  assert.equal(served(), EM, "and the box still has its engine");
});

// The case that used to close this file pinned the OLD PATH: a request with no handoff
// running the leg on the task file, and logging "the old path" while it did. `ask` composes a
// handoff for every request it records now, so the branch is gone rather than unreachable,
// and `run` refuses an empty `request.handoff_file` before its first engine verb — with EM
// standing, the phase closed out, and the resume line printed, all of which is pinned in
// `ask-handoff.test.mjs`, where a record that names no handoff is the subject of the case.
