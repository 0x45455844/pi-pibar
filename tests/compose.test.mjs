/**
 * The composer (T4b.2): the heading list is the authorship boundary.
 *
 * A handoff has two authors and one file (`notes/handoff-protocol.md`). SM writes the
 * brief — §1 TASK, §2 REASONING, §3 JOB, §5 RULINGS, §6 NEXT — and the conductor writes
 * §0 front matter and §4 STATE, because §4 is a list of READINGS a program took
 * (`lib/measure.py`) and §0 is the record of who asked. `compose(record, measures, body)`
 * splices the two and returns the bytes plus the map from composed line to body line.
 *
 * Three classes of case, and the third is the one to try hardest to break:
 *
 *   * the composed bytes are the file the linter accepts — `check(compose(…))` exits 0,
 *     and §0 reads back through `parse_front_matter`, which makes compose the repo's
 *     first front-matter WRITER and not just a reader of one;
 *   * the collisions are refused BY NAME: a body that types §0 or §4 is refused, because
 *     compose writes those sections and a second copy of either is a handoff with two
 *     answers to one question;
 *   * the MAP is the other half of the product. A refusal from the linter names a line of
 *     the COMPOSED file and SM has to fix a line of the BODY, so every case that ends in a
 *     refusal also asserts where the refusal says the fault is.
 *
 * What compose deliberately does NOT own, pinned so nobody "fixes" it: §7 RESULT is the
 * linter's rule, so a §7 in the body composes and the linter refuses it, and the map
 * relocates the refusal to the body line that carried it. An empty §4 composes too —
 * compose writes no measurement it was not given, and the linter's empty-section rule is
 * the one that says so.
 *
 * And one case the first round of review found missing, now pinned twice over: the FENCE.
 * `handoff.py` does not lint a fenced line, so a §4 written at a heading that sits inside a
 * code fence is a §4 that passes the gate with nothing measured — `state=0` and a clean
 * exit. The suite pins both halves: that compose refuses such a seam, and that the file it
 * refused really does pass the frozen linter unread (a refusal is only worth what the
 * hazard behind it is worth).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const LIB = join(REPO, "lib");
const HANDOFF = join(LIB, "handoff.py");
const PY = process.env.PY || "python3";

// compose is a library, not a CLI (that is the task's pin), so the suite calls the
// functions directly and moves the values over stdin/stdout as JSON. Bytes go base64 so
// the golden compares as the bytes they are, not as a string that survived a decode.
const SCRIPT = `
import base64, json, sys
sys.path.insert(0, sys.argv[1])
import compose as C
p = json.load(sys.stdin)
call = p.pop("call")
try:
    if call == "compose":
        measures = []
        for one in p["measures"]:
            if isinstance(one, dict) and one.get("b64"):
                one = dict(one, line=base64.b64decode(one["line"]), b64=False)
            measures.append(one)
        data, mapping = C.compose(p["record"], measures, p["body"])
        print(json.dumps({"ok": True, "bytes": base64.b64encode(data).decode(),
                          "map": {str(k): v for k, v in mapping.items()}}))
    elif call == "relocate":
        moved = C.relocate({int(k): v for k, v in p["map"].items()}, p["reasons"])
        print(json.dumps({"ok": True, "reasons": moved}))
    elif call == "parse":
        fields, start = C.parse_front_matter(p["text"].splitlines())
        print(json.dumps({"ok": True, "fields": fields, "start": start}))
    else:
        raise SystemExit(9)
except C.ComposeError as exc:
    print(json.dumps({"ok": False, "reasons": exc.reasons}))
`;

const py = (call, payload = {}) => {
  const r = spawnSync(PY, ["-c", SCRIPT, LIB],
    { input: JSON.stringify({ call, ...payload }), encoding: "utf8" });
  assert.equal(r.status, 0, `compose.py failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const composeOf = (record, measures, body) => py("compose", { record, measures, body });
const textOf = (result) => Buffer.from(result.bytes, "base64").toString("utf8");
const linesOf = (result) => textOf(result).split("\n");

/** Ask the FROZEN linter about a whole handoff. -> {status, out, err, reasons}. */
const lint = (text) => {
  const r = spawnSync(PY, [HANDOFF, "check", "-", "--repo", REPO],
    { input: text, encoding: "utf8" });
  return { status: r.status, out: r.stdout, err: r.stderr,
    reasons: r.stderr.split("\n").filter((one) => one.trim()) };
};

/** Compose, then ask the linter, then put the reasons in the body's numbering. */
const told = (result) => {
  const checked = lint(textOf(result));
  return { ...checked,
    moved: py("relocate", { map: result.map, reasons: checked.reasons }).reasons };
};

const RECORD = {
  id: "r-2026-11-27-201415",
  role: "reviewer",
  engine: "ED/Splash:8100",
  parent_session: "4f0a1e6c-2f0e-4a53-9b3a-7c0d3e9a1b24",
  cwd: "~/.pi-pkgs/pibar",
  // HEAD and HEAD~1, not two literal shas: the linter resolves a sha with `git cat-file`,
  // and a suite that pinned a sha would die on the next rebase of the branch it runs on.
  scope: ["HEAD", "HEAD~1"],
  gate: "npm test -> 153 pass, 0 fail",
  sent_at_fill: "0.488",
  deadline_s: 9000,
};

const MEASURES = [
  { label: "branch", lint: "checked",
    line: "- `git rev-parse --abbrev-ref HEAD -> exit 0: main` at 2026-11-27T20:14:15Z (wall 0.04s)" },
  { label: "gate", lint: "checked",
    line: "- `npm test -> exit 0: 153 pass, 0 fail` at 2026-11-27T20:15:02Z (wall 241.18s)" },
];

/** SM's side of the file: the five sections, and nothing else. */
const BODY = `## 1. TASK

Review the composer: it splices §0 and §4 around the brief and returns the map that
translates a refusal back to this file. The gate ran before the send.

## 2. REASONING

- One implementation per rule: \`lib/handoff.py\` is frozen, so the composer imports the
  shape instead of typing a second copy of it.
- The map is the product, not a footnote: a refusal naming a line of a file nobody can
  open is a refusal the writer cannot act on.

## 3. JOB

- Read \`lib/compose.py\` against the task, then the fixtures in \`tests/compose.test.mjs\`.
- The gate already ran: \`npm test -> 153 pass, 0 fail\`.
- §4 holds the measurements; every number in this brief sits beside its command.

## 5. RULINGS

- Do not soften the stamp rule to let a hand-typed §4 through.

## 6. NEXT

1. Fix every finding, commit the addressing, re-run \`npm test\`.
2. Reserved to dykzei: reintegrating into main.
`;

/** The same brief with a section cut out, by heading. */
const without = (body, heading) => {
  const keep = [];
  let skip = false;
  for (const line of body.split("\n")) {
    if (/^#{1,6}\s/.test(line)) skip = line.includes(heading);
    if (!skip) keep.push(line);
  }
  return keep.join("\n");
};

// ---------------------------------------------------------------- the composed file

test("the golden: composed bytes, byte for byte", () => {
  const result = composeOf(RECORD, MEASURES, BODY);
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  assert.equal(textOf(result), `---
id: r-2026-11-27-201415
role: reviewer
engine: ED/Splash:8100
parent_session: 4f0a1e6c-2f0e-4a53-9b3a-7c0d3e9a1b24
cwd: ~/.pi-pkgs/pibar
scope: [HEAD, HEAD~1]
gate: npm test -> 153 pass, 0 fail
deadline_s: 9000
sent_at_fill: 0.488
---

## 1. TASK

Review the composer: it splices §0 and §4 around the brief and returns the map that
translates a refusal back to this file. The gate ran before the send.

## 2. REASONING

- One implementation per rule: \`lib/handoff.py\` is frozen, so the composer imports the
  shape instead of typing a second copy of it.
- The map is the product, not a footnote: a refusal naming a line of a file nobody can
  open is a refusal the writer cannot act on.

## 3. JOB

- Read \`lib/compose.py\` against the task, then the fixtures in \`tests/compose.test.mjs\`.
- The gate already ran: \`npm test -> 153 pass, 0 fail\`.
- §4 holds the measurements; every number in this brief sits beside its command.

## 4. STATE

- \`git rev-parse --abbrev-ref HEAD -> exit 0: main\` at 2026-11-27T20:14:15Z (wall 0.04s)
- \`npm test -> exit 0: 153 pass, 0 fail\` at 2026-11-27T20:15:02Z (wall 241.18s)

## 5. RULINGS

- Do not soften the stamp rule to let a hand-typed §4 through.

## 6. NEXT

1. Fix every finding, commit the addressing, re-run \`npm test\`.
2. Reserved to dykzei: reintegrating into main.
`);
});

test("§0 reads back through parse_front_matter — the record, key for key", () => {
  const result = composeOf(RECORD, MEASURES, BODY);
  const { fields, start } = py("parse", { text: textOf(result) });
  const read = Object.fromEntries(fields.map(([, key, value]) => [key, value]));
  // compose is the repo's first front-matter WRITER, so the round trip is the contract:
  // what the record held is what the frozen parser reads back, and the fence is closed
  // where the parser says it closes.
  assert.equal(read.id, RECORD.id);
  assert.equal(read.role, "reviewer");
  assert.equal(read.engine, "ED/Splash:8100");
  assert.equal(read.parent_session, RECORD.parent_session);
  assert.equal(read.cwd, "~/.pi-pkgs/pibar");
  assert.equal(read.scope, "[HEAD, HEAD~1]");
  assert.equal(read.gate, "npm test -> 153 pass, 0 fail");
  assert.equal(read.deadline_s, "9000");
  assert.equal(read.sent_at_fill, "0.488");
  assert.equal(fields.length, Object.keys(RECORD).length, "no key invented, none dropped");
  assert.equal(start, 11, "the block ends at the closing fence and the body starts after");
});

test("the map is total: every composed line, and a body line maps to itself", () => {
  const result = composeOf(RECORD, MEASURES, BODY);
  const lines = linesOf(result).slice(0, -1); // the trailing "" after the last \n
  assert.equal(Object.keys(result.map).length, lines.length, "one map entry per line");
  const bodyLines = BODY.split("\n");
  for (const [key, value] of Object.entries(result.map)) {
    if (value === null) continue;
    assert.equal(bodyLines[value - 1], lines[Number(key) - 1],
      `composed line ${key} claims to be body line ${value} and is not`);
  }
  // §0 and §4 are compose's, so they have no body line — and that answer is the one SM
  // needs: a refusal landing there is about a measurement or the record, not the prose.
  const written = Object.entries(result.map).filter(([, v]) => v === null).map(([k]) => +k);
  assert.deepEqual(written.slice(0, 2), [1, 2], "the front matter is compose's own");
  assert.ok(written.includes(lines.indexOf("## 4. STATE") + 1));
});

test("§4 lands at the seam: after §3 JOB, before §5 RULINGS", () => {
  const lines = linesOf(composeOf(RECORD, MEASURES, BODY));
  const at = (heading) => lines.indexOf(heading) + 1;
  assert.ok(at("## 3. JOB") < at("## 4. STATE"), "STATE does not precede the brief");
  assert.ok(at("## 4. STATE") < at("## 5. RULINGS"), "STATE does not follow the rulings");
  assert.equal(lines[at("## 4. STATE") - 2], "", "one blank line above the section");
  assert.equal(lines[at("## 5. RULINGS") - 2], "", "and one below it");
  assert.ok(!textOf(composeOf(RECORD, MEASURES, BODY)).includes("\n\n\n"),
    "compose never leaves a double blank behind");
});

test("check(compose(…)) exits 0 — a composed handoff is a sendable one", () => {
  const result = composeOf(RECORD, MEASURES, BODY);
  const checked = lint(textOf(result));
  assert.equal(checked.status, 0, checked.err);
  assert.match(checked.out, /sections=6/, "§0–§6 all present to the frozen linter");
  assert.match(checked.out, /state=2/, "and both measurements are read as STATE");
});

// --------------------------------------------------------------- what compose refuses

test("a typed §4 refuses by name, and names its line", () => {
  const body = BODY.replace("## 5. RULINGS",
    "## 4. STATE\n\n- `npm test -> exit 0` at 2026-11-27T20:14:15Z (wall 1.00s)\n\n## 5. RULINGS");
  const refused = composeOf(RECORD, MEASURES, body);
  assert.equal(refused.ok, false, "a hand-typed §4 is a collision, not a second opinion");
  assert.match(refused.reasons.join("\n"), /§4 STATE/);
  assert.match(refused.reasons.join("\n"), /body line 19/);
  assert.match(refused.reasons.join("\n"), /composed from the measurements/);
});

test("a §4 spelled by name only is still §4 — the linter's own section_of decides", () => {
  const body = BODY.replace("## 5. RULINGS",
    "## STATE\n\n- `npm test -> exit 0` at 2026-11-27T20:14:15Z (wall 1.00s)\n\n## 5. RULINGS");
  const refused = composeOf(RECORD, MEASURES, body);
  assert.equal(refused.ok, false);
  assert.match(refused.reasons.join("\n"), /§4 STATE/);
});

test("a §5 inside a code fence is not a seam — §4 there would be QUOTED, not read", () => {
  // R1-F1. The linter does not lint a fenced line, so a §4 written at a fenced heading is
  // a §4 that passes the gate with NOTHING measured — `state=0` and a clean exit. The
  // refusal is cheap; the silent handoff is not.
  const fenced = BODY.replace("## 5. RULINGS\n\n"
    + "- Do not soften the stamp rule to let a hand-typed §4 through.\n",
    "```\n## 5. RULINGS\n\n- Do not soften the stamp rule.\n```\n");
  assert.notEqual(fenced, BODY, "the fixture must really fence the heading");
  const refused = composeOf(RECORD, MEASURES, fenced);
  assert.equal(refused.ok, false, JSON.stringify(refused.reasons));
  assert.match(refused.reasons.join("\n"),
    new RegExp(`body line ${fenced.split("\n").indexOf("## 5. RULINGS") + 1}: ` +
      "§5 RULINGS sits inside a code fence"));
  assert.match(refused.reasons.join("\n"), /no rule ever checks/);

  // And the hazard is real, not theoretical: this is the file compose would have written,
  // §4 and all, sitting inside the fence. The frozen linter accepts it and reads no STATE.
  const fm = textOf(composeOf(RECORD, MEASURES, BODY)).split("\n## 1. TASK")[0];
  const naive = `${fm}\n${fenced.replace("```\n",
    `\`\`\`\n## 4. STATE\n\n${MEASURES[1].line}\n\n`, 1)}`;
  const checked = lint(naive);
  assert.equal(checked.status, 0, `the linter should be blind inside a fence: ${checked.err}`);
  assert.match(checked.out, /state=0/, "and it counts no measurement at all");
});

test("a fenced §5 example BEFORE the real §5: the seam is the unfenced heading", () => {
  // A brief that QUOTES the handoff shape is the ordinary case, and compose must not
  // refuse it: the seam is the §5 the reader will use, and the duplicate is the linter's
  // business — its reason relocates to the body line that carried it.
  const dup = BODY.replace("- The gate already ran: \`npm test -> 153 pass, 0 fail\`.\n",
    "- The gate already ran: \`npm test -> 153 pass, 0 fail\`.\n\n"
    + "The shape, for reference:\n\n```\n## 5. RULINGS\n\n- an example.\n```\n");
  const result = composeOf(RECORD, MEASURES, dup);
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  const lines = linesOf(result);
  assert.ok(lines.indexOf("## 4. STATE") > lines.lastIndexOf("```"),
    "§4 landed after the closing fence — where the linter will actually read it");
  const toldB = told(result);
  const refusal = toldB.reasons.find((one) => one.includes("§5 appears twice"));
  assert.ok(refusal, `the duplicate is the linter's to refuse: ${toldB.err}`);
  assert.match(toldB.moved.join("\n"), /of the body \(line \d+ of the composed handoff\)/);
});

test("a fenced `## 4. STATE` is a collision too, and the message says it is quoted", () => {
  const quoted = BODY.replace("## 5. RULINGS",
    "```\n## 4. STATE\n\n- an example\n```\n\n## 5. RULINGS");
  const refused = composeOf(RECORD, MEASURES, quoted);
  assert.equal(refused.ok, false, "parse_sections is fence-blind, so a quoted §4 collides");
  assert.match(refused.reasons.join("\n"),
    new RegExp(`body line ${quoted.split("\n").indexOf("## 4. STATE") + 1}: ` +
      "the body carries §4 STATE"));
  assert.match(refused.reasons.join("\n"), /inside a code fence — a quoted §4 collides just/);
  assert.match(refused.reasons.join("\n"), /delete the quote, or make it not a heading/);
  assert.ok(!/pass the measures in/.test(refused.reasons.join("\n")),
    "'pass the measures in' is advice for a typed section, not for a code sample (R2-F2)");
});

test("a §5 under a fence that never closes: the refusal blames the fence, not the heading", () => {
  // R2-F1. The closed-fence refusal says the gate would pass the file unread and tells the
  // writer to move the heading — both false when the fence has no far end: the linter
  // refuses an unclosed fence itself, and there is nowhere to move a heading out of.
  const unclosed = BODY.replace("## 5. RULINGS\n", "```\n## 5. RULINGS\n");
  const refused = composeOf(RECORD, MEASURES, unclosed);
  assert.equal(refused.ok, false, JSON.stringify(refused.reasons));
  const reason = refused.reasons.join("\n");
  assert.match(reason, /sits inside a fence that OPENS AT BODY LINE (\d+) AND NEVER CLOSES/);
  assert.match(reason, new RegExp(`OPENS AT BODY LINE ${unclosed.split("\n").indexOf("```") + 1}`));
  assert.match(reason, /Close the fence: it is the fence that is wrong here/);
  assert.ok(!/the gate passes it with nothing measured/.test(reason),
    "that claim is true of a CLOSED fence and false of this one");
  assert.ok(!/Move the heading out of the fence/.test(reason),
    "and a heading cannot move out of a fence that has no far end");

  // The claim the message change rests on: the frozen linter really does refuse an unclosed
  // fence, so compose is not the only party that can see this one.
  const fm = textOf(composeOf(RECORD, MEASURES, BODY)).split("\n## 1. TASK")[0];
  assert.match(lint(`${fm}\n\n${unclosed}`).err, /a code fence opens here and never closes/);
});

test("a typed §0 refuses by name — and the linter would have shipped it unread", () => {
  const body = `---\ngate: typed by hand\n---\n\n${BODY}`;
  const refused = composeOf(RECORD, MEASURES, body);
  assert.equal(refused.ok, false);
  assert.match(refused.reasons.join("\n"), /§0 front matter/);
  assert.match(refused.reasons.join("\n"), /body line 2: 'gate: typed by hand'/);

  // The reason this rule is compose's and not the linter's: compose's own §0 is read
  // first, so the typed lines land in the preamble, above §1, where parse_sections gives
  // them to no section. Linted as a file, the typed gate is INVISIBLE and the handoff is
  // accepted with a gate in it that no record ever claimed.
  const joined = textOf(composeOf(RECORD, MEASURES, BODY)).replace("\n## 1. TASK",
    "\n---\ngate: typed by hand\n---\n\n## 1. TASK");
  const checked = lint(joined);
  assert.equal(checked.status, 0, `the linter should be blind here, and says: ${checked.err}`);
  assert.ok(!checked.err.includes("typed by hand"), "it never mentions the typed gate");
});

test("a # title is allowed above §1; prose is not", () => {
  const titled = composeOf(RECORD, MEASURES, `# Handoff: the composer\n\n${BODY}`);
  assert.equal(titled.ok, true, JSON.stringify(titled.reasons));
  const lines = linesOf(titled);
  assert.equal(titled.map[lines.indexOf("# Handoff: the composer") + 1], 1,
    "the title is body line 1 and stays where SM put it");

  const prose = composeOf(RECORD, MEASURES, `A word before the brief.\n\n${BODY}`);
  assert.equal(prose.ok, false);
  assert.match(prose.reasons.join("\n"), /body line 1: 'A word before the brief.'/);
  assert.match(prose.reasons.join("\n"), /read by no rule/);
});

test("a missing section is named: §2 REASONING and §6 NEXT", () => {
  const body = without(without(BODY, "REASONING"), "NEXT");
  const refused = composeOf(RECORD, MEASURES, body);
  assert.equal(refused.ok, false);
  const reasons = refused.reasons.join("\n");
  assert.match(reasons, /no §2 REASONING heading/);
  assert.match(reasons, /no §6 NEXT heading/);
  assert.ok(!/no §1 TASK/.test(reasons), "a section that IS there is not complained about");
  assert.match(reasons, /§1, §2, §3, §5 and §6 are the brief/, "and says whose they are");
});

test("§5 before §3 has no seam, and the refusal names both", () => {
  const body = `## 5. RULINGS\n\n- Rulings first, by mistake.\n\n${without(BODY, "RULINGS")}`;
  const refused = composeOf(RECORD, MEASURES, body);
  assert.equal(refused.ok, false, "there is no seam to write §4 at");
  assert.match(refused.reasons.join("\n"), /§5 RULINGS comes before §3 JOB/);
});

test("a §5 that appears twice still gets its seam after §3", () => {
  // compose does not refuse a duplicate — the linter owns that, and its reason relocates
  // to the body line that carried it. Refusing here would be compose arguing with the
  // frozen file about who owns the rule.
  const body = `## 5. RULINGS\n\n- early.\n\n${BODY}\n## 5. RULINGS\n\n- late.\n`;
  const result = composeOf(RECORD, MEASURES, body);
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  const lines = linesOf(result);
  assert.ok(lines.indexOf("## 4. STATE") > lines.lastIndexOf("## 3. JOB"),
    "the seam is the §5 that follows the brief, not the stray one before it");
});

test("an unsafe measure refuses by name: the runner said do not paste", () => {
  const measures = [{ ...MEASURES[0], label: "gate", lint: "unsafe",
    lint_reasons: ["no stamp — §4 is what was MEASURED"] }];
  const refused = composeOf(RECORD, measures, BODY);
  assert.equal(refused.ok, false);
  const reasons = refused.reasons.join("\n");
  assert.match(reasons, /gate: the runner said its own §4 line would be refused/);
  assert.match(reasons, /do not paste/);
  assert.match(reasons, /no stamp/, "and the runner's reason is carried, not paraphrased");
});

test("a measure record with no line refuses; a bare §4 line composes", () => {
  const empty = composeOf(RECORD, [{ label: "gate", lint: "checked" }], BODY);
  assert.equal(empty.ok, false);
  assert.match(empty.reasons.join("\n"), /gate has no line/);

  const bare = composeOf(RECORD, [MEASURES[0].line], BODY);
  assert.equal(bare.ok, true, JSON.stringify(bare.reasons));
  assert.ok(textOf(bare).includes(MEASURES[0].line), "the line lands in §4 verbatim");

  const paste = composeOf(RECORD, ["- `a -> b` at x\n- `c -> d` at y"], BODY);
  assert.equal(paste.ok, false, "one reading is one line, and a paste is refused");

  // A `line` that arrives as BYTES is the same reading, and refusing it while saying the
  // record "carries nothing it took" is a message that lies (R1-F3): decode it, and refuse
  // only what will not decode.
  const asBytes = composeOf(RECORD,
    [{ label: "gate", lint: "checked", b64: true, line: btoa(MEASURES[1].line) }], BODY);
  assert.equal(asBytes.ok, true, JSON.stringify(asBytes.reasons));
  assert.ok(textOf(asBytes).includes(MEASURES[1].line), "and it lands in §4 intact");

  const notText = composeOf(RECORD,
    [{ label: "gate", lint: "checked", b64: true, line: Buffer.from([0xff, 0xfe, 0x00]).toString("base64") }],
    BODY);
  assert.equal(notText.ok, false);
  assert.match(notText.reasons.join("\n"), /gate has a line that is not UTF-8/);
});

test("a record value that is two lines refuses; an empty value composes and the linter refuses it", () => {
  const two = composeOf({ ...RECORD, gate: "npm test -> 1 pass\nnpm test -> 0 fail" },
    MEASURES, BODY);
  assert.equal(two.ok, false, "a front-matter line that is two lines is a §0 that breaks");
  assert.match(two.reasons.join("\n"), /record gate: is more than one line/);

  const key = composeOf({ ...RECORD, "a b": "x" }, MEASURES, BODY);
  assert.equal(key.ok, false, "a key the parser cannot read back is not a key");
  assert.match(key.reasons.join("\n"), /not a front-matter key/);

  // WELL-FORMED but wrong belongs to the linter: `gate:` with nothing after it is a legal
  // line and an empty value, and the reason that says so is the linter's.
  const blank = composeOf({ ...RECORD, gate: "" }, MEASURES, BODY);
  assert.equal(blank.ok, true, JSON.stringify(blank.reasons));
  assert.match(lint(textOf(blank)).err, /front matter gate: is empty/);
});

// ------------------------------------------------------------------- the map at work

test("§7 is the linter's rule: compose writes it, the linter refuses, the map says whose line", () => {
  const body = `${BODY}\n## 7. RESULT\n\n- The leg answered, and that is the fault.\n`;
  const result = composeOf(RECORD, MEASURES, body);
  assert.equal(result.ok, true, "compose does not re-implement RESULT ABSENT");

  const told7 = told(result);
  assert.equal(told7.status, 1, "the linter is the one that refuses it");
  const refusal = told7.reasons.find((one) => one.includes("§7 RESULT is present"));
  assert.ok(refusal, `no RESULT refusal in ${told7.err}`);
  const moved = told7.moved.find((one) => one.includes("§7 RESULT is present"));
  const bodyLine = body.split("\n").indexOf("## 7. RESULT") + 1;
  assert.match(moved, new RegExp(`^line ${bodyLine} of the body \\(line \\d+ of the ` +
    "composed handoff\\): §7 RESULT is present at send time"),
    `the refusal must name both numberings, and says: ${moved}`);
});

test("a refusal on a line compose wrote says so — a measurement, not SM's prose", () => {
  // `unchecked` is the runner saying nothing was decided (its linter was unavailable), so
  // the line reaches the composed file with a pointer that resolves nowhere. The send's
  // self-lint is the one that catches it, and the answer SM needs is: this is not your line.
  const measures = [{ label: "gate", lint: "unchecked",
    line: "- `npm test -> exit 0: FAIL lib/nope.py:99` at 2026-11-27T20:15:02Z (wall 1.00s)" }];
  const result = composeOf(RECORD, measures, BODY);
  assert.equal(result.ok, true, "unchecked is not a refusal, and compose does not invent one");

  const told11 = told(result);
  assert.equal(told11.status, 1);
  assert.ok(told11.reasons.some((one) => one.includes("lib/nope.py:99")),
    `the linter should name the pointer: ${told11.err}`);
  const moved = told11.moved.join("\n");
  assert.match(moved, /of the composed handoff, which compose wrote and the body has no line for/);
  assert.ok(!/of the body \(line/.test(moved), "there is no body line to send SM to");
});

test("no measures: compose writes an empty §4 and the linter owns the refusal", () => {
  const result = composeOf(RECORD, [], BODY);
  assert.equal(result.ok, true, "compose writes no measurement it was not given");
  const lines = linesOf(result);
  assert.equal(lines[lines.indexOf("## 4. STATE") + 1], "", "and writes no bullet either");

  const told14 = told(result);
  assert.equal(told14.status, 1);
  const refusal = told14.reasons.find((one) => one.includes("is empty"));
  assert.ok(refusal && refusal.includes("§4 STATE"), `the linter's own words: ${told14.err}`);
  // The `(line N)` form of a section-level reason relocates too, not just the `line N:` prefix.
  assert.match(told14.moved.join("\n"),
    /§4 STATE \(line \d+ of the composed handoff, which compose wrote/);
});

test("blank padding is not carried: one blank line at each seam", () => {
  const result = composeOf(RECORD, MEASURES, `\n\n\n${BODY}\n\n\n`);
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  const text = textOf(result);
  assert.ok(!text.includes("\n\n\n"), "no run of blank lines anywhere in the file");
  assert.ok(text.startsWith("---\nid: r-2026-11-27-201415"), "§0 still opens the file");
  assert.ok(text.endsWith("reintegrating into main.\n"), "and the body still closes it");
  assert.equal(lint(text).status, 0, "and it sends");
});

test("CRLF: the composed file is LF and the map still names the right body line", () => {
  const crlf = BODY.replace(/\n/g, "\r\n");
  const result = composeOf(RECORD, MEASURES, crlf);
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  assert.ok(!textOf(result).includes("\r"), "the composed bytes are LF");
  const bodyLines = crlf.split("\n"); // the \r stays on each line; the COUNT is splitlines'
  const lines = linesOf(result);
  assert.equal(result.map[lines.indexOf("## 5. RULINGS") + 1],
    bodyLines.indexOf("## 5. RULINGS\r") + 1, "the body line is the body's own numbering");
  assert.equal(lint(textOf(result)).status, 0, "and a CRLF brief still sends");
});

for (const [name, sep] of [["U+2028", "\u2028"], ["U+2029", "\u2029"], ["NEL U+0085", "\u0085"],
  ["vertical tab", "\v"], ["form feed", "\f"]]) {
  test(`a ${name} separator splits a line in two, and the map survives it`, () => {
    // `handoff.check` counts lines with splitlines(), which cuts on these as well as \n.
    // A map built on a naive \n split would drift by one for every line after the split
    // and send SM to the wrong place — so the split goes into the brief and the §7
    // refusal, which lands far below it, is what proves nothing drifted.
    const body = BODY.replace("- One implementation per rule:",
      `- One implementation${sep}per rule:`);
    assert.notEqual(body, BODY, "the fixture must really contain the separator");
    const full = `${body}\n## 7. RESULT\n\n- answered\n`;
    const result = composeOf(RECORD, MEASURES, full);
    assert.equal(result.ok, true, JSON.stringify(result.reasons));
    const toldU = told(result);
    const moved = toldU.moved.find((one) => one.includes("§7 RESULT is present"));
    const editor = full.split("\n").indexOf("## 7. RESULT") + 1; // what an editor numbers it
    const expected = editor + 1; // the split line is TWO lines to the parser, so everything
    // below it sits one further down — and nothing below it drifts any further than that.
    assert.match(moved, new RegExp(`^line ${expected} of the body \\(line \\d+ of the composed`),
      `no drift past the split, and says: ${moved}`);
  });
}

test("relocate translates the reference a reason is ABOUT, and never edits a quote", () => {
  // R1-F2. A §4 reason quotes the line it refused, and that quote is command output which
  // may well contain the words `line 5`. Translating it would rewrite evidence — the rule
  // `lib/measure.py` holds for its own quotes — so only the first reference moves.
  const { reasons } = py("relocate", { map: { 12: 3, 15: null }, reasons: [
    "line 12 (§4 STATE): '- the gate said line 5 failed' states a fact with no command",
    "§4 STATE (line 15) is empty — a heading nobody filled in",
    "line 99: a number neither file has"] });
  assert.equal(reasons[0], "line 3 of the body (line 12 of the composed handoff) (§4 STATE): "
    + "'- the gate said line 5 failed' states a fact with no command");
  assert.match(reasons[1], /^§4 STATE \(line 15 of the composed handoff, which compose wrote/);
  assert.equal(reasons[2], "line 99: a number neither file has");
});

test("compose copies the body: an unnumbered subheading survives verbatim", () => {
  const body = BODY.replace("- The map is the product",
    "### Why the map is the product\n\n- The map is the product");
  const result = composeOf(RECORD, MEASURES, body);
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  const lines = linesOf(result);
  const at = lines.indexOf("### Why the map is the product") + 1;
  assert.ok(at > 1, "the subheading is in the file");
  assert.equal(body.split("\n")[result.map[at] - 1], "### Why the map is the product");
  assert.ok(!textOf(result).includes("## 2. REASONING\n\n\n"), "and nothing was inserted");
});

// --------------------------------------------------------- one implementation per rule

test("the shape is imported, never re-typed: no heading regex, no subprocess, no CLI", () => {
  const src = readFileSync(join(LIB, "compose.py"), "utf8");
  const imported = src.match(/from handoff import (\([^)]*\)|[^\n]*)/);
  assert.ok(imported, "compose.py must import its shape from the frozen file");
  for (const name of ["FM_KEYS", "FM_LINE", "HEADING", "SECTIONS", "fence_state",
    "parse_front_matter", "section_of"]) {
    assert.match(imported[1], new RegExp(`\\b${name}\\b`),
      `${name} must come from the frozen file, not be typed again here`);
  }
  // One regex in the whole module, and it is the one that finds a line number in a
  // refusal — a shape of a MESSAGE, not of the file. `measure.PROBE_AT` deletes the same
  // prefix because a probe's number names no file; here there is a body to translate to.
  assert.equal((src.match(/re\.compile/g) ?? []).length, 1,
    "a second regex for the shape is the drift this task exists to prevent");
  assert.ok(!/re\.compile\([^)]*#/.test(src), "no heading pattern is typed here");
  assert.ok(!/^\s*import (subprocess|argparse)\b/m.test(src), "pure: no subprocess, no CLI");
  assert.ok(!/^def main\(/m.test(src), "the verb is T4b.3's to write");
});
