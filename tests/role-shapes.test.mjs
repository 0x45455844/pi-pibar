/**
 * The role grammars — what each role's RESULT must carry, and what a bad RESULT
 * looks like to THAT role's checker.
 *
 * The family rule (one verdict, last) and the loop (every declared role answers
 * describe + example, and its example passes its own checker) are pinned in
 * result-shape.test.mjs. This file is the per-role evidence grammar: the part
 * that makes a worker different from a scout, and (soon) a tester different from
 * an oracle. A grammar that accepts everything would pass the loop test — so
 * every grammar gets its refusals pinned here, and its accepts pinned beside.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const PY = process.env.PY || "python3";

const run = (program, text) =>
  spawnSync(PY, [join(REPO, "lib", program), "check", "-"], { input: text, encoding: "utf8" });

// -------------------------------------------------------------------- worker

test("the worker's shape: files and the gate, findings borrowed from the review grammar", () => {
  const clean = run("shape_worker.py",
    "file: lib/state.py\ngate: npm test -> 614 pass, 0 fail\n"
    + "minor | lib/state.py:44 | the stamp is written before the claim | take the claim first\n"
    + "VERDICT: complete");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout.trim().split("\x1f")[1], "1", "one tier-tagged finding");

  // Findings are OPTIONAL — a run with no findings is a clean run, never a cap.
  const noFindings = run("shape_worker.py", "file: lib/x.py\ngate: npm test -> ok\nVERDICT: complete");
  assert.equal(noFindings.status, 0, noFindings.stderr);
  assert.equal(noFindings.stdout.trim().split("\x1f")[1], "0");

  const noFile = run("shape_worker.py", "gate: npm test -> ok\nVERDICT: complete");
  assert.equal(noFile.status, 1);
  assert.match(noFile.stderr, /no `file:` line/);

  const noGate = run("shape_worker.py", "file: lib/x.py\nVERDICT: complete");
  assert.equal(noGate.status, 1);
  assert.match(noGate.stderr, /no `gate:` line/);

  // The tags without the content are the tag-only form of an empty report.
  const emptyTags = run("shape_worker.py", "file:\ngate:\nVERDICT: blocked");
  assert.equal(emptyTags.status, 1);
  assert.match(emptyTags.stderr, /names the file it touched/);
  assert.match(emptyTags.stderr, /command AND its result/);

  // A finding still names WHERE it breaks — the review grammar is borrowed whole.
  const homeless = run("shape_worker.py",
    "file: lib/x.py\ngate: npm test -> ok\nmajor | the fork is wrong | check it\nVERDICT: complete");
  assert.equal(homeless.status, 1);
  assert.match(homeless.stderr, /file:line/);

  // A run that touched none says so on the line — "none" is a path-shaped answer.
  const none = run("shape_worker.py", "file: none\ngate: not run — blocked first\nVERDICT: blocked — the lease is held");
  assert.equal(none.status, 0, none.stderr);
});

// -------------------------------------------------------------------- scout

test("the scout's shape: every claim a location, the gap its own line", () => {
  const clean = run("shape_scout.py",
    "## Where the verdict is read\nlib/result.py:96 the verdict regex\n"
    + "not found: no caller outside lib/ asks result.py\nVERDICT: the map is settled");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout.trim().split("\x1f")[1], "1", "one claim on the map");

  // A claim without its location is the wrong path this shape exists to refuse.
  const homeless = run("shape_scout.py",
    "lib/result.py:96 the verdict regex\nthe middleware runs first\nnot found: none\nVERDICT: x");
  assert.equal(homeless.status, 1);
  assert.match(homeless.stderr, /file:line/);

  // What was NOT found is a finding — even when the answer is "none".
  const noGap = run("shape_scout.py", "lib/result.py:96 the verdict regex\nVERDICT: x");
  assert.equal(noGap.status, 1);
  assert.match(noGap.stderr, /not found/);

  const emptyGap = run("shape_scout.py", "lib/result.py:96 a fact\nnot found:\nVERDICT: x");
  assert.equal(emptyGap.status, 1);
  assert.match(emptyGap.stderr, /names what was not found/);

  // "There is no such layer" IS the map: no claims, one honest gap, a verdict.
  const noLayer = run("shape_scout.py", "not found: there is no such layer\nVERDICT: the layer does not exist");
  assert.equal(noLayer.status, 0, noLayer.stderr);
  assert.equal(noLayer.stdout.trim().split("\x1f")[1], "0");

  // Headers group the map; they are not claims and carry no location.
  const headers = run("shape_scout.py",
    "## Group\nAuth:\nlib/auth.py:42 the middleware\nnot found: nothing else\nVERDICT: settled");
  assert.equal(headers.status, 0, headers.stderr);
});

// ------------------------------------------------------------------- tester

test("the tester's shape: scenarios observed, and the verdict is a word the parent branches on", () => {
  const clean = run("shape_tester.py",
    "scenario: the seam resolves the shape -> the launch line names lib/result.py\n"
    + "scenario: an old record -> the leg defaults, byte-identical\nVERDICT: pass — all three paths hold");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout.trim().split("\x1f")[1], "2", "two scenarios exercised");

  // The verdict word IS the interface: a reviewer's verdict on a tester leg is a
  // refusal, not a pass wearing another role's words.
  const wrongWord = run("shape_tester.py",
    "scenario: x -> y\nVERDICT: safe to reintegrate");
  assert.equal(wrongWord.status, 1);
  assert.match(wrongWord.stderr, /pass, fail, or blocked/);

  const blocked = run("shape_tester.py", "scenario: x -> y\nVERDICT: blocked — the environment cannot run it");
  assert.equal(blocked.status, 0, blocked.stderr);

  const noScenario = run("shape_tester.py", "the feature works, I checked\nVERDICT: pass");
  assert.equal(noScenario.status, 1);
  assert.match(noScenario.stderr, /no `scenario:` line/);

  const emptyTag = run("shape_tester.py", "scenario:\nVERDICT: pass");
  assert.equal(emptyTag.status, 1);
  assert.match(emptyTag.stderr, /exercised AND/);
});

// ------------------------------------------------------------------- oracle

test("the oracle's shape: a reason for the recommendation and a measurement that would flip it", () => {
  const clean = run("shape_oracle.py",
    "reason: the record is the artifact both hands read\n"
    + "flip: a shapeless role would fail at the boundary instead of at ask\n"
    + "VERDICT: ship the seam with the conductor's default");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout.trim().split("\x1f")[1], "1", "one reason");

  // An opinion no measurement could change is not advice — the flip is the grammar's
  // point, not a garnish.
  const noFlip = run("shape_oracle.py", "reason: x\nVERDICT: y");
  assert.equal(noFlip.status, 1);
  assert.match(noFlip.stderr, /no `flip:` line/);

  const noReason = run("shape_oracle.py", "flip: x\nVERDICT: y");
  assert.equal(noReason.status, 1);
  assert.match(noReason.stderr, /no `reason:` line/);

  const emptyTags = run("shape_oracle.py", "reason:\nflip:\nVERDICT: y");
  assert.equal(emptyTags.status, 1);
  assert.match(emptyTags.stderr, /carries the reason/);
  assert.match(emptyTags.stderr, /carries the measurement/);
});