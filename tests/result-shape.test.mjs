/**
 * The RESULT boundary: one shape rule, and the two hands that ask it.
 *
 * `lib/result.py` owns the shape; `extensions/pibar-finish.js` asks it IN TURN, while
 * the delegate engine is warm and a refused RESULT costs one turn to fix; `pibar run`
 * asks it again at the boundary, because a file a hand typed never passed through the
 * tool. The machine and its fork are pinned in the conductor shards — this file is about
 * the rule itself, and about the tool refusing in front of the model.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import pibarFinish, { checkShape, shapeDocs } from "../extensions/pibar-finish.js";

const REPO = resolve(import.meta.dirname, "..");
const CHECKER = join(REPO, "lib", "result.py");
const PY = process.env.PY || "python3";

let root;
let env;

before(() => {
  root = mkdtempSync(join(tmpdir(), "pibar-result-"));
  env = { ...process.env, PIBAR_RESULT_CHECK: CHECKER, PIBAR_PY: PY };
  // The registration-time read: finish asks the shape program for its describe and
  // example AT LOAD, so every load() in this suite runs against the declared checker.
  process.env.PIBAR_RESULT_CHECK = CHECKER;
  process.env.PIBAR_PY = PY;
});

after(() => rmSync(root, { recursive: true, force: true }));

const check = (text) => spawnSync(PY, [CHECKER, "check", "-"], { input: text, encoding: "utf8" });

/** Register the tool against a stub `pi` and hand back its definition. */
const load = () => {
  let tool;
  pibarFinish({ registerTool: (definition) => { tool = definition; } });
  assert.ok(tool, "the extension registered no tool");
  return tool;
};

const withEnv = async (values, fn) => {
  const saved = {};
  for (const [key, value] of Object.entries(values)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

// ------------------------------------------------------------------ the shape

test("the RESULT shape: one verdict line, a `file:line` on every finding, never a count", () => {
  const clean = "noted: nothing is wrong here\nVERDICT: safe to reintegrate";
  const ok = check(clean);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(ok.stdout.trim().split("\x1f"), ["VERDICT: safe to reintegrate", "0"],
    "a review with no findings is a CLEAN review, not a refused one — a minimum count is a cap");

  const noVerdict = check("blocker | bin/pibar:1 | it does not run | make it run");
  assert.equal(noVerdict.status, 1);
  assert.match(noVerdict.stderr, /no verdict line/);

  const twoVerdicts = check("VERDICT: safe\nVERDICT: not safe");
  assert.equal(twoVerdicts.status, 1);
  assert.match(twoVerdicts.stderr, /2 verdict lines/);

  // The message said CLOSE WITH while the checker only asked for SOMEWHERE — a rule with
  // two implementations inside one file, where the delegate is told one shape and accepted
  // on another. The position is the rule: the reader is a session opening a file it did
  // not write, and text under the verdict reads as a discussion past its own answer.
  const midVerdict = check("blocker | a.py:1 | breaks | fix it\nVERDICT: safe to reintegrate\n"
    + "minor | b.py:2 | also breaks | fix it");
  assert.equal(midVerdict.status, 1, "a verdict in the middle of the file is not the answer");
  assert.match(midVerdict.stderr, /not the last line/);
  // Trailing blanks are not text: the rule is about the last LINE, not the last byte.
  assert.equal(check("noted: fine\nVERDICT: safe to reintegrate\n\n").status, 0);

  const homeless = check("major | the fork is wrong | fix it\nVERDICT: no");
  assert.equal(homeless.status, 1);
  assert.match(homeless.stderr, /line 1: a finding names the `file:line`/);

  assert.equal(check("").status, 1, "an empty RESULT is not a result");
  assert.equal(check("   \n\n").status, 1);
});

test("the shape is read on the tier tag, not on the decoration around it", () => {
  for (const line of [
    "blocker | lib/state.py:84 | breaks | fix it",
    "**blocker**: lib/state.py:84 — breaks, fix it",
    "- `major` bin/pibar:12 | breaks | fix it",
    "| minor | README.md:3 | it lies | fix it |",
    "1. trivial lib/state.py:9 | a word | change the word",
  ]) {
    const r = check(`${line}\nVERDICT: safe`);
    assert.equal(r.status, 0, `${line} -> ${r.stderr}`);
    assert.equal(r.stdout.trim().split("\x1f")[1], "1", `one finding in: ${line}`);
  }
  // A tier word in the middle of a sentence is prose, not a finding.
  const prose = check("the blocker in the notes paragraph is stale\nVERDICT: safe");
  assert.equal(prose.status, 0);
  assert.equal(prose.stdout.trim().split("\x1f")[1], "0");
});

// ------------------------------------------------- one rule, two hands asking it

test("the example the tool shows the delegate is a RESULT the conductor accepts", () => {
  // The sample the shape program documents, run back through that same program: a
  // sample the checker would reject is a tool that refuses the shape it tells the
  // model to write, and the delegate spends its warm turns discovering that.
  const docs = shapeDocs();
  assert.ok(docs.ok, docs.reasons.join("; "));
  const r = check(docs.example);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split("\x1f")[1], "4", "four finding lines in the sample");
});

// -------------------------------------------------------------- the finish tool

test("finish is a tool the delegate can call, and it is on the launch surface", () => {
  const tool = load();
  assert.equal(tool.name, "finish");
  assert.match(tool.description, /VERDICT:/, "the shape is in the text the model reads");
  assert.deepEqual(Object.keys(tool.parameters.properties), ["result"]);
  assert.deepEqual(tool.parameters.required, ["result"]);
});

test("finish refuses a verdict-less RESULT and writes nothing — while ED is warm", async () => {
  const target = join(root, "result-verdictless.md");
  const tool = load();
  let shutdowns = 0;
  await withEnv({ ...env, PIBAR_RESULT: target }, async () => {
    const result = await tool.execute("t1", {
      result: "major | bin/pibar:640 | the fork stamps what nobody validated | check the shape before the record\n",
    }, undefined, undefined, { shutdown: () => { shutdowns += 1; } });

    assert.equal(result.isError, true, "a RESULT with no verdict is refused, not written");
    assert.match(result.content[0].text, /no verdict line/);
    assert.equal(existsSync(target), false, "nothing landed on disk — the leg is still open");
    assert.equal(shutdowns, 0, "a refused finish does not close the session");
  });
});

test("finish writes the RESULT the shape holds, then closes the session", async () => {
  const target = join(root, "result-good", "r-1.md");
  const docs = shapeDocs();
  assert.ok(docs.ok, docs.reasons.join("; "));
  const tool = load();
  let shutdowns = 0;
  await withEnv({ ...env, PIBAR_RESULT: target }, async () => {
    const result = await tool.execute("t1", { result: docs.example }, undefined, undefined,
      { shutdown: () => { shutdowns += 1; } });
    assert.ok(!result.isError, result.content[0].text);
    assert.equal(result.details.findings, 4);
    assert.match(result.details.verdict, /^VERDICT:/);
    assert.equal(readFileSync(target, "utf8").trim(), docs.example);
    assert.equal(shutdowns, 1, "the leg ends when the RESULT lands — the pane goes back to a shell");
    assert.equal(existsSync(`${target}.writing-${process.pid}`), false, "the temp file was renamed, not left");
  });
});

test("finish refuses a second RESULT, and refuses to guess where to write", async () => {
  const target = join(root, "result-once.md");
  const docs = shapeDocs();
  assert.ok(docs.ok, docs.reasons.join("; "));
  const tool = load();
  await withEnv({ ...env, PIBAR_RESULT: target }, async () => {
    const first = await tool.execute("t1", { result: docs.example }, undefined, undefined, { shutdown() {} });
    assert.ok(!first.isError);
    const second = await tool.execute("t2", { result: docs.example }, undefined, undefined, { shutdown() {} });
    assert.equal(second.isError, true, "one RESULT per leg — a re-run is a new request, not an overwrite");
    assert.match(second.content[0].text, /already exists/);
  });

  await withEnv({ ...env, PIBAR_RESULT: undefined }, async () => {
    const stray = await tool.execute("t3", { result: docs.example }, undefined, undefined, { shutdown() {} });
    assert.equal(stray.isError, true, "a session not launched as a leg has nowhere to finish into");
    assert.match(stray.content[0].text, /PIBAR_RESULT is unset/);
  });
});

test("finish fails CLOSED: no checker path means no RESULT", async () => {
  const target = join(root, "result-nochecker.md");
  const docs = shapeDocs();
  assert.ok(docs.ok, docs.reasons.join("; "));
  const tool = load();
  await withEnv({ PIBAR_RESULT: target, PIBAR_RESULT_CHECK: undefined, PIBAR_PY: env.PIBAR_PY }, async () => {
    const result = await tool.execute("t1", { result: docs.example }, undefined, undefined, { shutdown() {} });
    assert.equal(result.isError, true);
    assert.equal(existsSync(target), false,
      "a shape nobody checked is never stamped valid on the record, whatever the text looks like");
  });
  assert.equal(checkShape("VERDICT: x", {}).ok, false, "checkShape names the missing checker");
});

// ------------------------------------------------------------------- the seam

test("the extension carries no shape of its own — no hardcoded sample, no hardcoded description", () => {
  // The two-implementation drift this seam kills: a VERDICT sample or a shape
  // description baked into the extension is a second copy of the rule, and the day
  // the two disagree the delegate is shown one shape and accepted on another.
  const src = readFileSync(join(REPO, "extensions", "pibar-finish.js"), "utf8");
  assert.ok(!/VERDICT:\s+safe to reintegrate/.test(src),
    "a VERDICT sample is hardcoded in the extension — the shape program owns the example");
  assert.ok(!/export const EXAMPLE/.test(src),
    "the EXAMPLE const is back — the documented texts come from the shape program");
  assert.ok(!/blocker \| lib\/state\.py/.test(src),
    "a finding sample is hardcoded in the extension — the shape program owns the example");
});

test("the reviewer's shape is declared in the profile, and the home does not move", () => {
  const r = spawnSync(PY, [join(REPO, "lib", "profile.py"), "shape",
                           "--file", join(REPO, "profiles", "sd.json"), "--role", "reviewer"],
                      { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(realpathSync(r.stdout.trim()), realpathSync(CHECKER),
    "the reviewer's declared shape is not lib/result.py — the program that has always owned the review contract");
});

test("every declared role names a shape program that answers describe, example and check", () => {
  // The seam pin, role by role: a role is declared by naming a program, and that
  // program owns its own documentation — its example must pass its own checker, and
  // both documented texts must exist. All five roles join this same loop — a new
  // profile inherits the pin the day it is declared.
  const sd = join(REPO, "profiles", "sd.json");
  const profilePy = join(REPO, "lib", "profile.py");
  const roles = spawnSync(PY, [profilePy, "roles", "--file", sd], { encoding: "utf8" });
  assert.equal(roles.status, 0, roles.stderr);
  const names = roles.stdout.trim().split("\n").filter(Boolean);
  assert.ok(names.length > 0, "sd.json declares no roles");
  for (const role of names) {
    const shape = spawnSync(PY, [profilePy, "shape", "--file", sd, "--role", role], { encoding: "utf8" });
    assert.equal(shape.status, 0, `${role}: ${shape.stderr}`);
    const program = shape.stdout.trim();
    assert.ok(program, `${role} declares no shape program`);
    const docs = shapeDocs({ PIBAR_RESULT_CHECK: program, PIBAR_PY: PY });
    assert.ok(docs.ok, `${role}: ${docs.reasons.join("; ")}`);
    const r = spawnSync(PY, [program, "check", "-"], { input: docs.example, encoding: "utf8" });
    assert.equal(r.status, 0, `${role}: its own example fails its own checker — ${r.stderr}`);
  }
});

test("handoff-protocol.md's table names every sd.json role — and no other", () => {
  // The table is the doc's map of the shapes; sd.json is the machine's. A role the
  // doc never wrote is a shape nobody reads about; a doc row for no declared role
  // guards nobody — the same stale-key rule the repeat map's own test applies.
  const doc = readFileSync(join(REPO, "docs", "handoff-protocol.md"), "utf8");
  const section = (doc.split("## Per-role RESULT shape")[1] ?? "").split("\n## ")[0];
  assert.ok(section, "handoff-protocol.md has no per-role RESULT shape section");
  const table = [...section.matchAll(/^\|\s*([a-z]+)\s*\|/gm)]
    .map((m) => m[1]).filter((r) => r !== "role");
  const sd = JSON.parse(readFileSync(join(REPO, "profiles", "sd.json"), "utf8"));
  const declared = Object.keys(sd.profiles).filter((n) => sd.profiles[n]);
  assert.deepEqual([...table].sort(), [...declared].sort(),
    "the table and sd.json name different role sets");
});
