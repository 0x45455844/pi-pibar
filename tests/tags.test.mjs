/**
 * The tag gate — spike/row ids are commit-message receipts, never comment text
 * (AGENTS.md's citation rule): code and docs cite the repo's vocabulary home,
 * `docs/glossary.md`, and a nameless concept earns its name there before it
 * earns a cite. A dead-row tag dangles for a reader: the SU/PM/ST/SF/R family
 * was evicted by a prior ruling and the C family by the sweep that followed,
 * each repointed to the concept that carried it; this file pins both, so the
 * next dead row cannot leave its cites behind.
 *
 * The keep-list is the whole exception, and every entry is DATA or a
 * self-defined shorthand, never a pointer into a dead row:
 *   - the chain tests' R1/R2 — self-defined round shorthand (R2 resumes R1's
 *     session), never a row cite;
 *   - the census harness's SU6a — the run's own id, a results.tsv data value;
 *   - census.test's SU6a assertions — results.tsv data values, not pointers;
 *   - engines.md's pointer into results.tsv's phases — the log's index, and
 *     results.tsv itself is exempt: an append-only log where the tag IS the
 *     fact.
 *
 * What this gate does NOT cover: the task-tag thicket other closed spikes
 * left (EM1.*, PB*, HP1, SW1, CS1, N3, PL1, RP1, Q3, T4*, D1, CH99.2) — a
 * follow-up's census, not this file's silent expansion.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");

// The families C29 and C45 swept. A letter run + digits, with an optional
// letter or dotted suffix (PM3.e, SU6a, C14T2's C14).
const TAG = /\b(?:C|SU|PM|ST|SF|R)[0-9]+(?:\.[a-z]+|[a-z])?\b/g;

// Exempt files: the append-only log where the tag is the record, and this
// gate itself — it names the families it forbids.
const EXEMPT = new Set(["docs/results.tsv", "tests/tags.test.mjs"]);

// keep-list: file -> regex of the tags allowed THERE, and nothing else.
const KEEP = [
  ["tests/conductor-legs.test.mjs", /\bR[12]\b/],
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