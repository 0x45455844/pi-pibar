/**
 * SU8's seam: $PIBAR_HOME/tune.local — the box's own standing values, read at run time
 * by every verb, launchd one-shots included.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 * The suite's PIBAR_HOME is a scratch dir with no tune file, so no case can read a box's
 * values by accident; each case plants its own file in its own scratch home and reads what
 * the verb says. The seam INVITES values and never refuses (the politeness ruling): every
 * bad shape below is reported and skipped, and the verb still runs.
 */
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assert, pibar, requestId, paneSeq, sdEnv, LABEL_PREFIX,
} from "./conductor-harness.mjs";

// A scratch home per case: one case's file never leaks into the next, and the suite's own
// `home` stays tune-free for the cases in every other shard.
function scratchHome(file = null) {
  const h = mkdtempSync(join(tmpdir(), "pibar-tune-"));
  if (file !== null) writeFileSync(join(h, "tune.local"), file);
  return h;
}

test("help names the file and the knobs it may set", async () => {
  const h = scratchHome();
  try {
    const r = await pibar(["help"], { env: { PIBAR_HOME: h } });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /tune file: .*tune\.local — this box's standing values/);
    assert.match(r.stdout, /RAM_FLOOR_GB/, "the knob list names the floor");
    assert.match(r.stdout, /LABEL_PREFIX/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("a file value reaches the box: the label prefix names the job spec", async () => {
  // The plist's name is the label, and the label is LABEL_PREFIX — a value that only ever
  // showed up in a log line would not be a value in effect. The suite env pins the prefix
  // through the same seam; an EMPTY export is "the seam says nothing", so the file's value
  // is the one that answers (env > file > default, and env-empty is not env).
  const h = scratchHome("LABEL_PREFIX=tune.test.pibar\n");
  try {
    const r = await pibar(["ask"], {
      env: { PIBAR_HOME: h, PIBAR_SUBMIT: "plist", PIBAR_LABEL_PREFIX: "" },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const id = requestId(r.stdout);
    assert.ok(existsSync(join(h, "launchd", `tune.test.pibar.${id}.plist`)),
      "the file's LABEL_PREFIX named the job spec");
    // The seam's notes ride stderr — stdout carries the call's answer, not the file's
    // commentary.
    assert.match(r.stderr, /contributes: LABEL_PREFIX='tune\.test\.pibar'/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("the env carries the knob too: the export wins, and the line says so", async () => {
  const h = scratchHome("RAM_FLOOR_GB=64\n");
  try {
    const r = await pibar(["status"], { env: { PIBAR_HOME: h, PIBAR_RAM_FLOOR_GB: "4096" } });
    assert.equal(r.status, 0);
    assert.match(r.stderr, /PIBAR_RAM_FLOOR_GB is exported; the file's RAM_FLOOR_GB='64' does not apply \(env > file\)/);
    assert.match(r.stderr, /1 value\(s\) not applied — an exported env wins over the file/);
    assert.doesNotMatch(r.stdout, /tune file/, "the commentary never reaches stdout");
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("a malformed line is reported and skipped, and the verb still runs", async () => {
  const h = scratchHome([
    "notaknob",          // no '='
    "RAM_FLOOR_GB",      // no '='
    "RAM_FLOOR_GB=",     // empty value
    "BAD KNOB=1",        // name with a space
    "FOO=1",             // not a knob
    "WEDGE_S=45",        // the one good line — a knob the suite env does not export
  ].join("\n") + "\n");
  try {
    const r = await pibar(["status"], { env: { PIBAR_HOME: h } });
    assert.equal(r.status, 0, "the seam never refuses");
    assert.match(r.stderr, /:1: 'notaknob' is not NAME=value; ignored/);
    assert.match(r.stderr, /:3: RAM_FLOOR_GB= is empty; ignored — every knob has a code default to fall to/);
    assert.match(r.stderr, /:4: 'BAD KNOB' is not a knob name; ignored/);
    assert.match(r.stderr, /:5: 'FOO' is not a tuning knob \(the wiring seams are env-only\); ignored/);
    assert.match(r.stderr, /contributes: WEDGE_S='45'/, "the good line still applies");
    assert.doesNotMatch(r.stdout, /tune file/, "the commentary never reaches stdout");
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("a missing file is silent — the normal state", async () => {
  const h = scratchHome();
  try {
    const r = await pibar(["status"], { env: { PIBAR_HOME: h } });
    assert.equal(r.status, 0);
    assert.doesNotMatch(r.stdout + r.stderr, /tune file/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("an unreadable file says so, and the defaults stand", async () => {
  const h = scratchHome();
  try {
    mkdirSync(join(h, "tune.local")); // a directory where a file should be
    const r = await pibar(["status"], { env: { PIBAR_HOME: h } });
    assert.equal(r.status, 0);
    assert.match(r.stderr, /exists but cannot be read.*its values are NOT in effect; the defaults stand/);
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});

test("the deadline declaration is a budget like every other field (SU14's residual)", async () => {
  const r = await pibar(["status"], { env: { PIBAR_DEADLINE_S: "999999999999999999999" } });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /DEADLINE_S='999999999999999999999' is not a budget \(wider than MAX_BUDGET_S=172800s, or not a number\) — falling back to the declared default 3600s/);
});

test("the floor reads from the file: a file-planted floor warns and proceeds", async () => {
  // The gate's core: the floor the leg runs against came from the tune file, not from an
  // export. The shape is conductor-legs' floor case — a floor above any box is how a case
  // plants a low settle without a second fake `vm_stat` — with the value planted where a
  // box plants it. Ruling 20 stands: below the floor the swap warns and PROCEEDS.
  const h = scratchHome("RAM_FLOOR_GB=4096\n");
  try {
    paneSeq("pi", "zsh");
    const id = requestId((await pibar(["ask"], { env: { PIBAR_HOME: h } })).stdout);
    const ran = await pibar(["run", id], { env: { PIBAR_HOME: h, ...sdEnv() } });
    assert.equal(ran.status, 0, "a file-planted floor warns; it does not refuse a leg that would run");
    const log = readFileSync(join(h, "log", `${id}.log`), "utf8");
    assert.match(log, /RAM settled at .* GB reclaimable/);
    assert.match(log, /RAM floor: .* below the 4096 GB floor — proceeding/);
    assert.match(log, /ACCEPT  leg=ED .*pid=\d+/,
      "the floor warned but did not refuse — ED loaded and the leg ran");
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
});