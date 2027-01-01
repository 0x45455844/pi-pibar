/**
 * The tag gate — spike/row ids are commit-message receipts, never comment text
 * (AGENTS.md's citation rule): code and docs cite the repo's vocabulary home,
 * `docs/glossary.md`, and a nameless concept earns its name there before it
 * earns a cite. A dead-row tag dangles for a reader: the SU/PM/ST/SF/R family
 * was evicted by a prior ruling and the C family by the sweep that followed,
 * each repointed to the concept that carried it; the task-tag thicket the other
 * closed spikes left (the EM, PB, T4, CS, HP, PL, RP, SW, CH families and the
 * single-token N3, Q3, D1, PK1) was evicted the same way. This file pins both
 * passes, so the next dead row cannot leave its cites behind.
 *
 * Multi-letter families are pinned wholesale; T4 in its letter-suffixed shape
 * (T4a, T4b.3c2b-ii); the single-letter tokens only as the exact literals the
 * census found, because a bare letter+digit collides with data — the port
 * fixtures' Q4/Q6 are quant notations inside model names, not tags.
 *
 * The keep-list is the whole exception, and every entry is DATA or a
 * self-defined shorthand, never a pointer into a dead row:
 *   - the chain tests' R1/R2 — self-defined round shorthand (R2 resumes R1's
 *     session), never a row cite;
 *   - the delegate-loop skill's R1/R2/R3 (and R1-F1..F3 finding ids, plus
 *     R10 as the R1–R10 range end) — the loop's own round shorthand,
 *     self-defined in the skill, never a row cite;
 *   - the census harness's SU6a — the run's own id, a results.tsv data value;
 *   - census.test's SU6a assertions — results.tsv data values, not pointers;
 *   - engines.md's pointer into results.tsv's phases — the log's index, and
 *     results.tsv itself is exempt: an append-only log where the tag IS the
 *     fact.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");

// The families the sweeps evicted: the multi-letter ones wholesale, T4 in its
// letter-suffixed shape, and the single-token receipts as exact literals.
// The optional `-F<n>` suffix is captured with the token, so a finding id
// is validated whole against the keep-list — matching only its `R<n>`
// prefix would exempt an arbitrary suffix (R1-F4 is not R1-F1..F3).
const TAG = /\b(?:C|SU|PM|ST|SF|R|EM|PB|CS|HP|PL|RP|SW|CH)[0-9]+(?:\.[a-z]+|[a-z])?(?:-F[0-9]+)?\b|\bT4[a-z](?:\.[0-9a-z-]+)?\b|\b(?:N3|Q3|D1|PK1)\b/g;

// Exempt files: the append-only log where the tag is the record, and this
// gate itself — it names the families it forbids.
const EXEMPT = new Set(["docs/results.tsv", "tests/tags.test.mjs"]);

// keep-list: file -> regex of the tags allowed THERE, and nothing else.
const KEEP = [
  // Anchored: the scan tests the whole captured token, so an unanchored
  // pattern would match the R1 prefix of R1-F4 and exempt it.
  ["skills/delegate-loop/SKILL.md", /^(?:R[123](?:-F[123])?|R10)$/],
  ["tests/conductor-legs--chain.test.mjs", /\bR[12]\b/],
  ["tests/session-tools.test.mjs", /\bR[12]\b/],
  ["tests/census.test.mjs", /\bSU6a\b/],
  ["tests/live/census.sh", /\bSU6a\b/],
  ["docs/engines.md", /\bSU(?:6a|11|12)\b/],
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (name === ".git" || name === "node_modules" || name === "__pycache__") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

test("no dead-row tags ride the tree — the keep-list is the whole exception", () => {
  const violations = [];
  for (const abs of walk(REPO)) {
    const rel = relative(REPO, abs);
    if (EXEMPT.has(rel)) continue;
    const text = readFileSync(abs, "utf8");
    if (text.includes("\0")) continue; // binary
    const allowed = KEEP.filter(([f]) => f === rel).map(([, re]) => re);
    for (const m of text.matchAll(TAG)) {
      if (allowed.some((re) => re.test(m[0]))) continue;
      const line = text.slice(0, m.index).split("\n").length;
      violations.push(`${rel}:${line}: ${m[0]}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    "dead-row tags dangle for a reader — evict to the concept name the glossary "
      + "owns (docs/glossary.md), or a keep-list entry when the tag is data:\n"
      + violations.join("\n"),
  );
});

test("the delegate-loop keep-list admits only R1/R2/R3 with optional F1..F3, and R10", () => {
  const [, keep] = KEEP.find(([f]) => f === "skills/delegate-loop/SKILL.md");
  // TAG captures a finding id whole; the keep-list then judges the
  // whole token. Planting R1-F4 must not ride on R1's exemption.
  assert.deepEqual([..."R1-F4".matchAll(TAG)].map((m) => m[0]), ["R1-F4"]);
  for (const ok of ["R1", "R2", "R3", "R1-F1", "R1-F2", "R1-F3", "R2-F1", "R10"]) {
    assert.ok(keep.test(ok), `the keep-list rejects a used form: ${ok}`);
  }
  for (const bad of ["R1-F4", "R1-F10", "R4", "R11"]) {
    assert.ok(!keep.test(bad), `the keep-list admits an unused form: ${bad}`);
  }
});