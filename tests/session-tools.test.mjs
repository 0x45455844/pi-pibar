/**
 * The facts about a pi session a leg owes its own return: the loadout it declared, and
 * the numbers that say whether a return — or a chained leg's first request — came back
 * warm.
 *
 * WHY THE RESUME LINE CARRIES NO LOADOUT FLAG. pi rebuilds the system prompt for every
 * request and the `<tools>` / `<rules>` sections follow the ACTIVE TOOL ORDER, so the head is a
 * function of that order — and the order a session records is a race across launches: this
 * box's two interactive sessions recorded `delegate>codemode` and `codemode>delegate`. A head
 * that misses the cache costs the FIRST return and only the first (measured: 4,160 tokens
 * reused of a 63,706-token return, TTFT 35.5 s against 0.7 s warm), because the transcript
 * adopts whatever order it resumed with. A `--tools` allowlist on the resume line was built to
 * pin that order and was MEASURED DEAD — a `-p` resume inherits the recorded order with or
 * without the flag, and the wire order follows the process's own registry/activation order,
 * not the order of a list — so it was reverted: the head is fixed in the PAYLOAD by the
 * pi-home extension `stable-prompt-head.ts`, and pibar types no flag. `tools` is a read-only
 * inspector with no launcher caller, and these cases are what keeps it honest about that.
 *
 * What that makes impossible, and is pinned here:
 *
 *   * `tools` reading the FIRST `<tools>` section: the head the cache was built under is the
 *     one the session runs with NOW, which is the last one — the section a resume appends;
 *   * a guessed loadout: no file, no system message, no tools section, no torn tail — an
 *     empty answer and exit 0. An answer invented from a default would name tools the session
 *     never had, and an inspector that lies about a session's loadout is worse than the empty
 *     answer it replaced;
 *   * `warm-return` shopping forward for a turn that did report tokens: the turn after the
 *     return line is the gate's request, and an aborted one is no evidence at all. Reading a
 *     later, warm turn as the return's own is the one false pass this gate could make;
 *   * `chain-warm` reading the FIRST brief line: the chained leg answers the LAST injected
 *     brief — an earlier round's brief is history, and gating it gates a request that is
 *     not this round's;
 *   * a verdict from a bad call: no file, no seam line, a non-numeric `--min-cached` are
 *     exit 2, never the exit-1 "cold" the row is about — the same shape as the measure
 *     resolver's codes, where 1 is the only verdict.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const SESSION_PY = join(REPO, "lib", "session.py");
const PY = process.env.PY || "python3";

const dir = () => mkdtempSync(join(tmpdir(), "pibar-session-"));

const run = (args) => spawnSync(PY, [SESSION_PY, ...args], { encoding: "utf8" });

// ---------------------------------------------------------------- the fixtures

const systemTools = (names) => JSON.stringify({
  type: "message",
  message: {
    role: "system",
    content: "",
    sections: { tools: `<tools>\n${names.map((n) => `- ${n}: does things`).join("\n")}\n\nAdditional tools may be available.\n</tools>` },
  },
});
const user = (text) => JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });
const assistant = (usage, stopReason = "toolUse") => JSON.stringify({
  type: "message", message: { role: "assistant", content: [], usage, stopReason },
});
const RETURN = "Read the delegate RESULT at /Users/dykzei/Library/Application Support/pibar/result/r-1.md and continue from it — it answers the task that was sent.";
const NO_RESULT = "The delegate leg left no RESULT (end=never_started state=none) — read the leg log and decide what to do next.";
// The conductor's one brief sentence on both rungs (sd_line's brief_msg); the handoff path
// between "Read" and the mark moves per request, the closing sentence does not.
const BRIEF = (n) => `Read /Users/dykzei/Library/Application Support/pibar/handoff/r-${n}.md and do the job it describes. Call finish with the RESULT when it is done.`;

const fixture = (name, lines) => {
  const path = join(dir(), name);
  writeFileSync(path, `${lines.join("\n")}\n`);
  return path;
};

// ------------------------------------------------------------------ tools

test("tools answers with the order the session runs with NOW — the LAST <tools> section", () => {
  // A session that has come back from a leg carries two system messages, and the second one
  // is the head its cached prefix was built under. Reading the first would report an order the
  // session had already moved away from, and a caller told that order would be hunting for a
  // warm return that never happened.
  const file = fixture("flipped.jsonl", [
    systemTools(["read", "bash", "agent_browser", "delegate", "codemode"]),
    user("hi"),
    assistant({ input: 10, cacheRead: 0 }),
    systemTools(["read", "bash", "agent_browser", "codemode", "delegate"]),
    user(RETURN),
  ]);
  assert.equal(run(["tools", file]).stdout.trim(), "read,bash,agent_browser,codemode,delegate");
});

test("tools names only tools: the wrapper, the prose line and a rules section are not names", () => {
  const file = fixture("one.jsonl", [systemTools(["read", "bash", "edit", "write", "codemode", "delegate"])]);
  assert.equal(run(["tools", file]).stdout.trim(), "read,bash,edit,write,codemode,delegate");
});

test("nothing to read is not a guess: empty answer, exit 0, so the resume line carries no pin", () => {
  const cases = {
    "no system message": fixture("no-system.jsonl", [user("hi"), assistant({ input: 1, cacheRead: 0 })]),
    "a system message with no tools section": fixture("no-tools.jsonl", [
      JSON.stringify({ type: "message", message: { role: "system", content: "", sections: { rules: "<rules>x</rules>" } } }),
    ]),
    "an empty tools section": fixture("empty-tools.jsonl", [systemTools([])]),
  };
  for (const [what, path] of Object.entries(cases)) {
    const r = run(["tools", path]);
    assert.equal(r.status, 0, `${what}: exit ${r.status} (${r.stderr.trim()}) — a missing fact is not an error`);
    assert.equal(r.stdout.trim(), "", `${what}: invented an answer`);
  }
});

test("a torn trailing line is skipped: a session file is being appended to while a leg reads it", () => {
  const path = join(dir(), "torn.jsonl");
  writeFileSync(path, `${systemTools(["read", "bash"])}\n{"type": "message", "message": {"ro`);
  const r = run(["tools", path]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "read,bash");
});

test("a bad call is exit 2, not an empty answer", () => {
  assert.equal(run(["tools"]).status, 2);
  // A session file that is not there is a bad call, not "this session declared no tools": the
  // caller named a file and it does not exist. `ask` guards with `-r` before it calls, so the
  // empty answer is reserved for a file that exists and genuinely says nothing.
  const absent = run(["tools", join(dir(), "absent.jsonl")]);
  assert.equal(absent.status, 2);
  assert.match(absent.stderr, /cannot read/);
});

// -------------------------------------------------------------- warm-return

test("the first return: the provider reported no cached tokens, so the verdict is cold", () => {
  // The shape of the measured cold return: the whole prompt re-prefilled.
  const file = fixture("cold.jsonl", [
    systemTools(["read", "bash", "delegate", "codemode"]),
    user("work"),
    assistant({ input: 145612, cacheRead: 143000 }),
    user(RETURN),
    assistant({ input: 145612, cacheRead: 0 }),
  ]);
  const r = run(["warm-return", file, "--min-cached", "9184"]);
  assert.equal(r.status, 1, `expected the cold verdict, got: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /input=145612 cached=0 verdict=cold/);
});

test("a later return of the same session: the head came back from the SSD cache, so it is warm", () => {
  // Round 2 of the same change unit: the transcript already holds the flipped order, so the
  // head matches and the provider bills only the new tokens as input.
  const file = fixture("warm.jsonl", [
    systemTools(["read", "bash", "delegate", "codemode"]),
    user(RETURN),
    assistant({ input: 145612, cacheRead: 0 }),
    user("more work"),
    assistant({ input: 1950, cacheRead: 145600 }),
    user(RETURN),
    assistant({ input: 87, cacheRead: 193600 }),
  ]);
  const r = run(["warm-return", file, "--min-cached", "9184"]);
  assert.equal(r.status, 0, `expected warm, got: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /input=87 cached=193600 verdict=warm/);
});

test("the LAST return line is the one gated — the leg that just ran, not round 1", () => {
  const file = fixture("two-legs.jsonl", [
    user(RETURN),
    assistant({ input: 1000, cacheRead: 0 }),        // round 1, cold
    user(RETURN),
    assistant({ input: 1000, cacheRead: 200000 }),   // round 2, warm
  ]);
  assert.match(run(["warm-return", file, "--min-cached", "9184"]).stdout, /verdict=warm/);
  // And the same session read with a threshold above what it reused says cold.
  assert.equal(run(["warm-return", file, "--min-cached", "300000"]).status, 1);
});

test("a leg that left no RESULT is still a return line: the session came back either way", () => {
  const file = fixture("no-result.jsonl", [user(NO_RESULT), assistant({ input: 64, cacheRead: 210240 })]);
  const r = run(["warm-return", file, "--min-cached", "9184"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /verdict=warm/);
});

test("an aborted turn after the return line is no evidence — and no later warm turn stands in for it", () => {
  // The false pass this guard exists to refuse: the resumed session's first turn was aborted
  // (input 0), and the turn AFTER it is warm. Shopping forward would print `verdict=warm` and
  // the row would close on a request that never happened.
  const file = fixture("aborted.jsonl", [
    user(RETURN),
    assistant({ input: 0, cacheRead: 0 }, "aborted"),
    assistant({ input: 500, cacheRead: 200000 }),
  ]);
  const r = run(["warm-return", file, "--min-cached", "9184"]);
  assert.equal(r.status, 2, `a verdict where there is no evidence: ${r.stdout}`);
  assert.match(r.stderr, /no input/);
  assert.equal(r.stdout, "", "it printed a verdict anyway");
});

test("no return line, no answered turn, a bad threshold: exit 2, and never the row's cold verdict", () => {
  const home = dir();
  const cases = [
    ["no return line", fixture("plain.jsonl", [user("hi"), assistant({ input: 10, cacheRead: 99999 })])],
    ["no assistant turn yet", fixture("unanswered.jsonl", [user(RETURN)])],
  ];
  for (const [what, path] of cases) {
    const r = run(["warm-return", path, "--min-cached", "9184"]);
    assert.equal(r.status, 2, `${what}: exit ${r.status} — a bad call is not the verdict`);
    assert.equal(r.stdout, "", `${what}: printed a verdict`);
  }
  const missing = run(["warm-return", join(home, "absent.jsonl")]);
  assert.equal(missing.status, 2, "an unreadable file is a bad call");
  assert.equal(run(["warm-return", cases[0][1], "--min-cached", "lots"]).status, 2);
  assert.equal(run(["warm-return", cases[0][1], "--min-cached"]).status, 2);
});

test("the numbers come from what the provider reported, not from a reading of the engine log", () => {
  // `usage` is per assistant message in the transcript, so the gate needs no clock
  // correlation with serve-<port>.log and no parsing of a `reuse ended:` clause. Pinned by
  // answering a fixture whose engine-log counterpart would be a different session's line.
  const file = fixture("usage.jsonl", [user(RETURN), assistant({ input: 63706, cacheRead: 61568 })]);
  const r = run(["warm-return", file]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^input=63706 cached=61568 verdict=warm\n$/);
});

// -------------------------------------------------------------- chain-warm

test("the chained leg's first request: the prior round's context came back, so it is warm", () => {
  // R2 resumes R1's session (--sd-session); the injected brief is the seam, and the first
  // request after it reuses the round boundary's prefix instead of re-prefilling it.
  const file = fixture("chain-warm.jsonl", [
    systemTools(["read", "bash", "delegate", "codemode"]),
    user(BRIEF(1)),
    assistant({ input: 200000, cacheRead: 0 }),
    user(BRIEF(2)),
    assistant({ input: 87, cacheRead: 199800 }),
  ]);
  const r = run(["chain-warm", file, "--min-cached", "9184"]);
  assert.equal(r.status, 0, `expected warm, got: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /input=87 cached=199800 verdict=warm/);
});

test("the LAST brief line is the one gated — this round's, not round 1's", () => {
  const file = fixture("chain-two-rounds.jsonl", [
    user(BRIEF(1)),
    assistant({ input: 200000, cacheRead: 0 }),        // R1, fresh: cold
    user(BRIEF(2)),
    assistant({ input: 87, cacheRead: 199800 }),       // R2, chained: warm
  ]);
  assert.match(run(["chain-warm", file, "--min-cached", "9184"]).stdout, /verdict=warm/);
  // And the same session read with a threshold above what it reused says cold.
  assert.equal(run(["chain-warm", file, "--min-cached", "300000"]).status, 1);
});

test("a chain that bought nothing: the first request re-prefilled, so the verdict is cold", () => {
  const file = fixture("chain-cold.jsonl", [
    user(BRIEF(1)),
    assistant({ input: 200000, cacheRead: 0 }),
    user(BRIEF(2)),
    assistant({ input: 200087, cacheRead: 0 }),
  ]);
  const r = run(["chain-warm", file, "--min-cached", "9184"]);
  assert.equal(r.status, 1, `expected the cold verdict, got: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /input=200087 cached=0 verdict=cold/);
});

test("an aborted turn after the brief is no evidence — and no later warm turn stands in", () => {
  const file = fixture("chain-aborted.jsonl", [
    user(BRIEF(2)),
    assistant({ input: 0, cacheRead: 0 }, "aborted"),
    assistant({ input: 500, cacheRead: 200000 }),
  ]);
  const r = run(["chain-warm", file, "--min-cached", "9184"]);
  assert.equal(r.status, 2, `a verdict where there is no evidence: ${r.stdout}`);
  assert.match(r.stderr, /no input/);
  assert.equal(r.stdout, "", "it printed a verdict anyway");
});

test("the seams do not overlap: each gate reads its own line, and refuses the other's file", () => {
  // A return line names the delegate's RESULT, a brief names the job — a parent session
  // carries the first, a chained leg's session the second, and neither gate guesses at
  // the other: the wrong file is an honest refusal, never a verdict.
  const parent = fixture("parent.jsonl", [user(RETURN), assistant({ input: 64, cacheRead: 210240 })]);
  const leg = fixture("leg.jsonl", [user(BRIEF(2)), assistant({ input: 87, cacheRead: 199800 })]);
  const noBrief = run(["chain-warm", parent, "--min-cached", "9184"]);
  assert.equal(noBrief.status, 2, "a parent session is not a chained leg's session");
  assert.match(noBrief.stderr, /holds no chained-leg brief line/);
  const noReturn = run(["warm-return", leg, "--min-cached", "9184"]);
  assert.equal(noReturn.status, 2, "a chained leg's session is not the parent's");
  assert.match(noReturn.stderr, /holds no pibar return line/);
});

test("chain-warm's bad calls are exit 2, never the verdict", () => {
  const home = dir();
  assert.equal(run(["chain-warm", join(home, "absent.jsonl")]).status, 2, "an unreadable file");
  assert.equal(run(["chain-warm"]).status, 2, "no file named");
  const unanswered = fixture("chain-unanswered.jsonl", [user(BRIEF(2))]);
  const r = run(["chain-warm", unanswered, "--min-cached", "9184"]);
  assert.equal(r.status, 2, "the resumed session has not answered yet");
  assert.equal(r.stdout, "", "it printed a verdict");
  const warm = fixture("chain-brief.jsonl", [user(BRIEF(2)), assistant({ input: 87, cacheRead: 199800 })]);
  assert.equal(run(["chain-warm", warm, "--min-cached", "lots"]).status, 2);
  assert.equal(run(["chain-warm", warm, "--min-cached"]).status, 2);
});
