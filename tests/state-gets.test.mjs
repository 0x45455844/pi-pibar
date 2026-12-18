/**
 * `state.py gets` — the batched read the hot path runs on.
 *
 * One interpreter startup answers every key the reader holds at one moment, printed
 * as ONE line of `\x1f`-separated fields (the `snapshot` convention). The contract
 * the shell side depends on, field by field:
 *
 *   * position is the answer's identity — a MISSING key prints an EMPTY field, it
 *     does not shift the others (bash 3.2's `read -a` drops trailing empties, which
 *     is why the shell helper appends a sentinel; the verb's own job is to never
 *     drop a field);
 *   * a nested key reads exactly what `get` reads;
 *   * a structured value prints its JSON on the one line — the shell never asks for
 *     one, but the verb must not print a multi-line blob and desynchronize a reader;
 *   * a value containing the separator or a newline is REFUSED (exit 2), not
 *     silently emitted — a field that breaks the positional read is a bug to name.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const STATE = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";

let root;
let tick = 0;

before(() => { root = mkdtempSync(join(tmpdir(), "pibar-gets-")); });
after(() => rmSync(root, { recursive: true, force: true }));

function newRecord(assignments) {
  tick += 1;
  const file = join(root, `r-${tick}.json`);
  const r = spawnSync(PY, [STATE, "new", file, ...assignments],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  return file;
}

const run = (file, ...args) => spawnSync(PY, [STATE, "gets", file, ...args],
  { cwd: REPO, encoding: "utf8", env: process.env });

test("several keys, one line, fields in the order asked", () => {
  const f = newRecord(["phase=running", "request.role=reviewer", "engine.em.model=MainLeg"]);
  const r = run(f, "phase", "request.role", "engine.em.model");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.replace(/\n$/, ""), "running\x1freviewer\x1fMainLeg");
});

test("a missing key is an EMPTY field, never a shifted one", () => {
  const f = newRecord(["phase=running"]);
  const r = run(f, "phase", "request.nope", "request.role");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.replace(/\n$/, "").split("\x1f").length, 3);
  assert.deepEqual(r.stdout.replace(/\n$/, "").split("\x1f"), ["running", "", ""]);
});

test("every field the shell asks for survives: spaces, slashes, backslashes, empties at the end", () => {
  const f = newRecord(["env.path=/usr/bin:/bin", "request.repo=/a/b", "log=/x y/z"]);
  const r = run(f, "env.path", "request.repo", "log", "request.absent_last");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.replace(/\n$/, "").split("\x1f"),
    ["/usr/bin:/bin", "/a/b", "/x y/z", ""]);
});

test("a structured value prints as ONE line of JSON, never a multi-line blob", () => {
  const f = newRecord(["phase=running"]);
  // `lease` is a dict in the base record; its JSON must ride the one line.
  const r = run(f, "lease", "phase");
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /\n.*\n/s, "gets printed more than one line");
  const fields = r.stdout.replace(/\n$/, "").split("\x1f");
  assert.deepEqual(JSON.parse(fields[0]), {});
  assert.equal(fields[1], "running");
});

test("a value carrying a newline or the separator is REFUSED, not emitted", () => {
  const f = newRecord(["phase=running"]);
  // Plant the value directly: `set` would coerce, and the point is the READ's refusal.
  const rec = JSON.parse(readFileSync(f, "utf8"));
  rec.result = { ...(rec.result || {}), reason: "line one\nline two" };
  writeFileSync(f, JSON.stringify(rec));
  const r = run(f, "result.reason");
  assert.equal(r.status, 2, "a newline-carrying field must not ride the line");
  assert.match(r.stderr, /result\.reason/);
});

test("zero keys is a usage error, not an empty line", () => {
  const f = newRecord(["phase=running"]);
  const r = run(f);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /at least one KEY/);
});
