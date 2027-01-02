/**
 * The SD leg's policy source, pinned at its own home.
 *
 * profiles/sd.json is the conductor's own policy and the ONE role source: this suite
 * used to pin a duplication between this file and a second per-box profile surface,
 * and the duplication is retired — the second surface is gone. What stays load-bearing
 * is pinned here, against this repo's file and the
 * box's guard maps (pibar's config home — $PIBAR_HOME/config, else
 * ~/Library/Application Support/pibar/config, a DELEGATE_*_CONFIG seam winning
 * over both — the resolution `bin/pibar` injects into every leg; pi's agent
 * dir is the retired home, not a fallback).
 *
 * What is pinned, and why each piece is load-bearing:
 *
 *  - the reviewer surface carries no model, provider, base url, or sampling key. A
 *    profile that names a model puts the leg there silently (the leg's provider
 *    resolves off the port), and a sampling key is dead config: sampling is a
 *    catalogue field (models.json's samplingParams), and no reader takes it from a
 *    profile.
 *  - deadlineMs: an unbounded run is stopped only by a human noticing. The floor is
 *    the measured clean maximum of the legacy route's reviewer runs — 74 m over 143
 *    terminal results; a deadline inside that range kills work instead of disasters,
 *    and the deaths sit at 5.8–79 m, INSIDE the honest range, so no wall-clock number
 *    separates them. The ceiling (3x) is where a bound stops being a bound (the 4 h 20 m
 *    run that started this was 3.5x the maximum). Rule: 2 x the clean maximum,
 *    rounded up — "hope we never hit it". A new maximum raises the floor HERE and in
 *    the profile; a deadline at or under a maximum is a guillotine on work that succeeds.
 *  - the prompt file: exists (profile.py refuses the ask without it) and carries the
 *    contract — output contract, effort budget, stop rules, the thinking-only failure
 *    signature, the four tiers named in order (a tier list out of order is a ranking
 *    nobody follows), and EVERY finding rather than a top N (the finding a cap drops is
 *    the one the next round pays to rediscover). The no-count-cap scan over the files
 *    that ASK for findings lives in pi-home's suite — those texts are that suite's.
 *  - the extensions: a role with a guard-map line must name the shim by path (the
 *    path is how a child knows its role), the shim must exist, and the file at that path
 *    must bind THIS role — a same-basename copy elsewhere passes a path check and serves
 *    every leg at the wrong number. The guards live IN this repo (`extensions/`), so the
 *    pins cannot skip: a missing dependency once turned this gate green vacuously.
 *  - no shipped profile names an absolute path: profile paths are relative to the
 *    profile file's dir and resolved by `profile.py`; a baked checkout path names a box
 *    and breaks the next checkout.
 *  - the box's repeat guard: a reviewer with no line loops to its deadline unguarded —
 *    the file exists to catch that, so its absence is a failure, not a skip. warn/stop
 *    are integers above the measured ceiling on legitimate repetition (3 in a row, once,
 *    in 239 recorded sessions) and below the point where a "stop" is documentation.
 *    The temperature map is provider-first: absent is the default, a row must be a
 *    number in [0, 2], and every non-underscore key must name a role (a stale or typo'd
 *    key is a number nobody reads; `_`-prefixed keys are prose).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const SD = join(REPO, "profiles", "sd.json");
// The guard maps are pibar's declarations, not pi's: resolve them the way
// `bin/pibar` injects them into a leg — the file seam verbatim when non-empty
// (`${DELEGATE_*_CONFIG:-…}`: an empty seam falls back, it is not used), else
// `$PIBAR_HOME/config`, else `~/Library/Application Support/pibar/config`.
// `PIBAR_HOME` is verbatim too (`${PIBAR_HOME:-…}`): no trim — a surrounding
// space is part of the name `bin/pibar` injects, and trimming here would read
// a different map from the one a leg gets. No agent-dir fallback: the
// declarations moved to the config home, and a pin reading the retired home
// fails on a healthy box and passes on a broken one.
const pibarHome = (env = process.env) =>
  env.PIBAR_HOME || join(homedir(), "Library", "Application Support", "pibar");
const pibarConfigDir = (env = process.env) => join(pibarHome(env), "config");
const repeatPath = (env = process.env) =>
  env.DELEGATE_REPEAT_CONFIG || join(pibarConfigDir(env), "delegate-repeat.json");
const temperaturePath = (env = process.env) =>
  env.DELEGATE_ROLE_TEMPERATURE_CONFIG || join(pibarConfigDir(env), "delegate-temperature.json");
const SD_DIR = join(REPO, "profiles");
// Relative profile paths resolve against the profile file's directory — the rule
// `profile.py` resolves them by at launch.
const sdPath = (p) => (p.startsWith("/") ? p : join(SD_DIR, p));

const sd = JSON.parse(readFileSync(SD, "utf8"));
const reviewer = sd?.profiles?.reviewer;
const roles = Object.keys(sd?.profiles ?? {}).filter((n) => sd.profiles[n]);

// Longest CLEAN run per role, snapshot of the legacy route's terminal results: CLEAN =
// not an error, exit 0, not truncated, real output. n grows with every run — the maxima
// do not, unless a run beats one.
const CLEAN_MAX_MIN = { reviewer: 74 };
const CAP_CEILING = 3;

test("the config-home resolution is bin/pibar's, verbatim: no trim, empty falls back", () => {
  // A trimmed PIBAR_HOME reads a map the injected leg never sees; an empty
  // seam is `:-` fallback, not a verbatim (empty) path.
  const fallback = join(homedir(), "Library", "Application Support", "pibar", "config");
  assert.equal(pibarHome({ PIBAR_HOME: " /spaced " }), " /spaced ");
  assert.equal(pibarHome({ PIBAR_HOME: "" }), join(homedir(), "Library", "Application Support", "pibar"));
  assert.equal(pibarHome({}), join(homedir(), "Library", "Application Support", "pibar"));
  assert.equal(pibarConfigDir({ PIBAR_HOME: " /spaced " }), join(" /spaced ", "config"));
  assert.equal(repeatPath({ DELEGATE_REPEAT_CONFIG: "", PIBAR_HOME: "" }), join(fallback, "delegate-repeat.json"));
  assert.equal(repeatPath({ DELEGATE_REPEAT_CONFIG: "/seam/repeat.json" }), "/seam/repeat.json");
});

test("sd.json declares a reviewer — `ask` defaults to that role", () => {
  assert.ok(reviewer, `${SD} declares no reviewer profile`);
});

test("the reviewer surface carries no model, provider, base url, or sampling key", () => {
  for (const banned of ["model", "provider", "baseUrl", "apiBase", "base_url",
                        "sampling", "samplingParams"]) {
    assert.ok(reviewer && !(banned in reviewer),
      `sd.json's reviewer names "${banned}" — the leg's provider resolves off the port and ` +
      "sampling is the catalogue's field; a profile that names one is silence or dead config");
  }
});

test("the reviewer declares a deadlineMs above the measured clean maximum and below 3x it", () => {
  const ms = reviewer?.deadlineMs;
  assert.equal(typeof ms, "number",
    "sd.json's reviewer declares no deadlineMs — an unbounded run is stopped only by a human noticing");
  assert.ok(ms > 0, `deadlineMs ${ms} is not a bound`);
  const floor = CLEAN_MAX_MIN.reviewer;
  assert.ok(ms > floor * 60_000,
    `deadlineMs ${Math.round(ms / 60_000)} m sits at or under the measured clean maximum ` +
    `(${floor} m) — inside that range it kills work instead of disasters`);
  assert.ok(ms <= floor * CAP_CEILING * 60_000,
    `deadlineMs ${Math.round(ms / 60_000)} m is more than ${CAP_CEILING}x the clean maximum — ` +
    "past that a cap is a number, not a bound");
});

test("no shipped profile names an absolute path", () => {
  // The profile ships inside the checkout; a baked checkout path names a box, and the
  // box that pulls this repo would have to edit the file to restore its own.
  for (const [role, prof] of Object.entries(sd?.profiles ?? {})) {
    if (!prof) continue;
    const named = ["prompt", "shape", ...(prof.extensions ?? []).map(() => "extensions")];
    for (const key of named) {
      for (const v of key === "extensions" ? prof.extensions : [prof[key]]) {
        if (v === undefined) continue;
        assert.ok(!String(v).startsWith("/"),
          `${SD}: ${role}.${key} names an absolute path (${v}) — a shipped profile names ` +
          "its siblings relative to the profile file, not by a checkout path");
      }
    }
  }
});

test("the prompt file exists and carries the contract", () => {
  const file = sdPath(reviewer?.prompt);
  assert.ok(file, "sd.json's reviewer declares no prompt file");
  assert.ok(existsSync(file), `the prompt file is gone: ${file} — profile.py refuses the ask without it`);
  const text = readFileSync(file, "utf8");
  const REQUIRED = [
    ["output contract", /## Output contract/, "tells the run what shape counts as an answer"],
    ["effort budget", /## Effort budget/, "bounds turns; wall clock is mostly turn count"],
    ["stop rules", /## Stop rules/, "names the boundary to report instead of running on"],
    // The death signature: a completion that is all reasoning, so the run ends with exit 0
    // and no answer.
    ["thinking-only is a failure", /internal thinking/, "the missing_terminal_answer signature"],
    ["shape, not only claims", /discriminate shape, not only claims/i, "the reviewer discriminates shape, not only claims"],
  ];
  for (const [label, re, why] of REQUIRED) {
    assert.ok(re.test(text), `the prompt lacks its ${label} — ${why} (${file})`);
  }
  const TIERS = ["blocker", "major", "minor", "trivial"];
  const at = TIERS.map((t) => text.indexOf(`\`${t}\``));
  assert.ok(at.every((i) => i >= 0), `the prompt names no tier list (${file})`);
  assert.ok(at.every((k, i) => i === 0 || k > at[i - 1]),
    "the prompt's tier list is out of order — a ranking nobody follows");
  assert.ok(/every\*\*\s+finding/i.test(text),
    "the prompt does not ask for EVERY finding — the finding a cap drops is the one the " +
    "next round pays to rediscover");
  // The file's own banner cap (≤ 8 KB), not a taste number: a prompt that grows past it
  // gets MOVE'd, never compressed.
  assert.ok(text.length < 8192, `the prompt is bloated: ${text.length} B`);
});

test("the reviewer's guard shims exist and bind it", () => {
  const exts = reviewer?.extensions ?? [];
  const repeatMap = existsSync(repeatPath())
    ? JSON.parse(readFileSync(repeatPath(), "utf8")) : null;
  for (const family of ["role-temperature", "delegate-repeat-guard"]) {
    const named = exts.find((p) => p.endsWith(`/${family}-reviewer.ts`));
    if (family === "delegate-repeat-guard" && repeatMap?.reviewer) {
      // The shim demand rides the LINE: a role with a repeat-guard line must name it.
      // (Whether the line exists at all is the map test's failure, not this one's.)
      assert.ok(named,
        "the reviewer has a repeat-guard line but its profile names no shim for it — " +
        "the path is how a child knows its role");
    }
    if (!named) continue;
    const namedPath = sdPath(named);
    assert.ok(existsSync(namedPath), `the named shim is gone: ${namedPath}`);
    const bound = readFileSync(namedPath, "utf8");
    const fn = family === "role-temperature" ? "roleTemperature" : "delegateRepeatGuard";
    assert.ok(new RegExp(`${fn}\\(\\s*"reviewer"\\s*\\)`).test(bound),
      `the file at ${namedPath} binds another role — a swapped shim is invisible to a path check`);
  }
});

test("the box's repeat guard has a reviewer row, in bounds", () => {
  const path = repeatPath();
  assert.ok(existsSync(path),
    `no repeat map at ${path} — a role with no line loops to its deadline unguarded, ` +
    "which is what this file exists to catch");
  const map = JSON.parse(readFileSync(path, "utf8"));
  for (const key of Object.keys(map)) {
    if (key.startsWith("_")) continue;
    assert.ok(roles.includes(key),
      `repeat map key "${key}" names no sd.json role — a stale key guards nobody`);
  }
  const entry = map.reviewer;
  const usable = entry && Number.isInteger(entry.warn) && Number.isInteger(entry.stop);
  assert.ok(usable, `the reviewer's repeat row is not integer warn/stop: ${JSON.stringify(entry)}`);
  assert.ok(entry.warn >= 3,
    `warn ${entry.warn} is below 3 — sessions legitimately repeated once, and a nag on a ` +
    "retry trains the model to ignore the guard");
  assert.ok(entry.stop > 3,
    `stop ${entry.stop} is at or under the longest identical run a real session made — ` +
    "at or under it the guard kills work, not loops");
  assert.ok(entry.stop <= 12,
    `stop ${entry.stop} is past 12 — a loop that needs more identical calls than that is ` +
    "never stopped, only counted");
  assert.ok(entry.stop > entry.warn, "stop <= warn — a pair that refuses before it warns is a typo, not a ladder");
});

test("the temperature map is provider-first: absent or valid deltas, keys naming roles", () => {
  const path = temperaturePath();
  if (!existsSync(path)) return; // provider-first is the default, not a gap
  const map = JSON.parse(readFileSync(path, "utf8"));
  assert.ok(map && typeof map === "object" && !Array.isArray(map), "the map is not a flat object");
  for (const [name, value] of Object.entries(map)) {
    if (name.startsWith("_")) continue;
    assert.ok(roles.includes(name),
      `map key "${name}" names no sd.json role — a number nobody reads`);
    assert.ok(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 2,
      `the map line for "${name}" is not a number in [0, 2] — a quoted number is a broken delta`);
  }
});
