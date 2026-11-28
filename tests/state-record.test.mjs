/**
 * The record's coercion rule: a value keeps its OWN TEXT.
 *
 * `state.py` coerces what parses so a phase timestamp stays a number in JSON and not a string
 * a later reader divides. Coercing whatever parses has a cost, and it is a silent one: a
 * TEXTUAL value that happens to parse comes back changed. A measure declared as `true` was
 * stored as the JSON boolean and read back as `True` — Python's text for it — so the pen
 * would have run a command nobody declared, and §4 would have stamped it as the reading's own
 * command. `007` became `7`, `1e5` became `100000.0`, `+5` became `5`.
 *
 * So the rule is a round trip: a value becomes a number only when its own text is what a
 * reader prints back. These are the two directions of that, plus the one value that is a
 * number in Python and NOT valid JSON at all (`inf`, `nan`): a record a reader cannot parse is
 * not a record, so those stay the text that was typed too.
 *
 * Nothing here starts an engine; `state.py` is a file writer.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const STATE = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";

let root;
let tick = 0;

before(() => {
  root = mkdtempSync(join(tmpdir(), "pibar-record-"));
});

after(() => rmSync(root, { recursive: true, force: true }));

/** Create a base record from `key=value` assignments and hand back its path. */
function newRecord(assignments) {
  tick += 1;
  const file = join(root, `r-${tick}.json`);
  const r = spawnSync(PY, [STATE, "new", file, ...assignments], {
    cwd: REPO, encoding: "utf8", env: process.env,
  });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  return file;
}

/** The stored JSON, read as any reader reads it: `JSON.parse` of the whole file. */
const stored = (file) => JSON.parse(readFileSync(file, "utf8"));

/** What `state.py get` PRINTS — the line-based read every shell reader of the record uses. */
function get(file, key) {
  const r = spawnSync(PY, [STATE, "get", file, key], {
    cwd: REPO, encoding: "utf8", env: process.env,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.replace(/\n$/, "");
}

const dig = (obj, key) => key.split(".").reduce((node, one) => node?.[one], obj);

test("a number stays a number: that is what the record's readers divide", () => {
  // The reason coercion exists at all, pinned on the shapes every field actually uses — each
  // one its own text, so each one still coerces.
  const file = newRecord([
    "request.deadline_s=3600", "request.attempts_max=3", "engine.em.port=8100",
    "timing.em_stop_s=21.7", "timing.ram_settle_s=0.0", "guard.neg=-5",
    "request.no_measure=1",
  ]);
  const rec = stored(file);
  // Compared against the TEXT that was typed, not against JavaScript's rendering of the
  // number: `String(0.0)` is "0" where Python prints "0.0", and the claim here is about what
  // the record prints, not about what a JS number looks like.
  for (const [key, typed] of Object.entries({
    "request.deadline_s": "3600", "request.attempts_max": "3", "engine.em.port": "8100",
    "timing.em_stop_s": "21.7", "timing.ram_settle_s": "0.0", "guard.neg": "-5",
    "request.no_measure": "1",
  })) {
    const value = dig(rec, key);
    assert.equal(typeof value, "number", `${key} is ${JSON.stringify(value)}, not a number`);
    assert.equal(get(file, key), typed, `${key} does not print back as it was typed`);
  }
  assert.equal(dig(rec, "request.deadline_s"), 3600);
  assert.equal(dig(rec, "request.no_measure"), 1,
               "the boundary's waiver is read as a number by the suite's own pins");
});

test("a value that does not print back as itself stays the text that was typed", () => {
  // Every one of these PARSES as a number and none of them is its own round trip, so the
  // record keeps the caller's bytes. The measure case is the one that paid for the rule
  // (`--measure 007` is a command name, not seven), and the rest are the same trap armed for
  // the next field somebody adds.
  const typed = ["007", "1e5", "+5", "1_0", "5.50", "0x10", " 5 ", "1.0e3", "١٢٣"];
  const file = newRecord(typed.map((value, i) => `request.measure.${i + 1}=${value}`));
  const rec = stored(file);
  typed.forEach((value, i) => {
    const key = `request.measure.${i + 1}`;
    const storedValue = dig(rec, key);
    assert.equal(typeof storedValue, "string", `${key}=${value} became ${storedValue}`);
    assert.equal(storedValue, value, `${key} is not the text that was typed`);
    assert.equal(get(file, key), value, `${key} does not read back as it was typed`);
  });
});

test("a boolean is never what a caller typed, so the record never stores one", () => {
  // `true` and `false` are the words; Python's text for the values is `True`/`False`, so the
  // round trip fails by construction and the branch is gone rather than kept dead.
  const file = newRecord(["request.flag=true", "request.off=false", "request.T=True"]);
  const rec = stored(file);
  assert.equal(rec.request.flag, "true");
  assert.equal(rec.request.off, "false");
  assert.equal(rec.request.T, "True");
  assert.equal(get(file, "request.flag"), "true", "a stored bool reads back capitalised");
});

test("a number that is not valid JSON stays text too", () => {
  // `float("inf")` and `float("nan")` parse, and Python prints them back as the same text —
  // but JSON has no Infinity and no NaN, so `json.dump` writes a token a reader cannot parse
  // and the WHOLE record becomes unreadable, not just the field. A value the record cannot be
  // read with is not a number for the record's purposes.
  for (const value of ["inf", "-inf", "nan", "Infinity"]) {
    const file = newRecord([`request.x=${value}`]);
    assert.equal(stored(file).request.x, value, `${value} was stored as a number`);
    assert.equal(get(file, "request.x"), value);
  }
});

test("a text value that merely STARTS with a digit is untouched", () => {
  // The shapes a record really holds: paths, ids, model names, a stamp. None of them parses,
  // so none of them is touched — and this is the pin that the rule did not turn the record
  // into strings, which is the other way this could have been got wrong.
  const file = newRecord([
    "handoff.path=/tmp/x.md", "engine.em.model=unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL",
    "handoff.stamped=2026-11-28T13:37:51Z", "sd.window=pibar-r-2026-11-28-133751",
    "handoff.bytes=4096",
  ]);
  const rec = stored(file);
  assert.equal(rec.handoff.path, "/tmp/x.md");
  assert.equal(rec.engine.em.model, "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL");
  assert.equal(rec.handoff.stamped, "2026-11-28T13:37:51Z");
  assert.equal(rec.sd.window, "pibar-r-2026-11-28-133751");
  assert.equal(rec.handoff.bytes, 4096, "a byte count is its own text and stays a number");
});
