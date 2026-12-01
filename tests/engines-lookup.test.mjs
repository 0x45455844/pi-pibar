/**
 * EM1.b — the declaration: engines.json resolution, the one lookup the derivation reads.
 *
 * docs/engines.md puts the capabilities file beside models.json and fixes the
 * reading rule; roadmap §4 EM1.b fixes the gate: a fixture pair at known tiers,
 * the lookup answers each, and the unload door stays probed, never declared.
 * lib/engines.py is the only reader — it resolves (family, tier) and nothing else:
 * no state, no probe, no engine verb, no key.
 *
 * The fixture is keyed by provider name and every provider in it answers its own
 * row; a provider absent from the file is refused by name, never silently tiered.
 * The box has no engines.json yet (the fixtures are the point of this phase), so
 * every case here brings its own file except the fixture itself.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const ENGINES = join(REPO, "lib", "engines.py");
const FIXTURE = join(REPO, "tests", "fixtures", "engines.json");
const PY = process.env.PY || "python3";
const HOME = process.env.HOME ?? "";

const NO_FILE = 3;
const NO_PROVIDER = 4;
const BAD_ROW = 5;

const root = mkdtempSync(join(tmpdir(), "pibar-engines-lookup-"));
after(() => rmSync(root, { recursive: true, force: true }));

// The verdicts, as codes, mirroring lib/engines.py's table. A verdict that changes
// code is a contract change and fails a case here by name, not by a number in a log.
const bare = (over = {}) => {
  const e = { ...process.env, PATH: `/bin:/usr/bin:/usr/sbin:/sbin`, HOME };
  delete e.PIBAR_ENGINES_JSON;
  delete e.PI_CODING_AGENT_DIR;
  return { ...e, ...over };
};

const engines = (args, env = {}) => spawnSync(PY, [ENGINES, ...args], { encoding: "utf8", env: bare(env) });

const parsed = (stdout) => Object.fromEntries(stdout.trim().split("\n")
  .filter(Boolean)
  .map((line) => {
    const i = line.indexOf("=");
    assert.ok(i > 0, `resolve printed a line that is not k=v: ${line}`);
    return [line.slice(0, i), line.slice(i + 1)];
  }));

// A declaration file of the caller's own, in a directory of its own. `engines` is
// the object engines.json holds, verbatim, so a case can declare a row with no
// family or a door in it without editing the shared fixture.
let n = 0;
const declare = (enginesObj) => {
  const dir = join(root, `f${(n += 1)}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "engines.json");
  writeFileSync(file, JSON.stringify({ engines: enginesObj }, null, 2));
  return file;
};

const resolveLookup = (provider, { file } = {}) => {
  const args = ["resolve", "--provider", provider];
  if (file) args.push("--file", file);
  const r = engines(args);
  assert.equal(r.status, 0, `resolve ${provider} failed: exit ${r.status} ${r.stderr}`);
  return parsed(r.stdout);
};

// ── the fixture: the tiers docs/engines.md names, keyed by name ─────────────────

test("fixture pair at known tiers — Splash (tier 2) and Strata (tier 1) answer their own rows", () => {
  const splash = resolveLookup("Splash", { file: FIXTURE });
  assert.deepEqual([splash.provider, splash.family, splash.tier], ["Splash", "splash", "2"]);
  const strata = resolveLookup("Strata", { file: FIXTURE });
  assert.deepEqual([strata.provider, strata.family, strata.tier], ["Strata", "strata", "1"]);
});

test("every provider in the fixture answers its own row, and providers lists them all", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")).engines;
  for (const [name, row] of Object.entries(fixture)) {
    const got = resolveLookup(name, { file: FIXTURE });
    assert.equal(got.family, row.family, `${name} family`);
    assert.equal(got.tier, String(row.tier), `${name} tier`);
  }
  const listed = engines(["providers", "--file", FIXTURE]);
  assert.equal(listed.status, 0);
  assert.deepEqual(listed.stdout.trim().split("\n"), Object.keys(fixture).sort());
});

// ── the reading rule: one file, one seam, one expansion ─────────────────────────

test("the seam is PIBAR_ENGINES_JSON — a passed seam value is read, not an invented default", () => {
  const file = declare({ Seamy: { family: "myfamily", tier: 1 } });
  const r = engines(["resolve", "--provider", "Seamy"], { PIBAR_ENGINES_JSON: file });
  const got = parsed(r.stdout);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(got.tier, "1");
});

test("the default path is $PI_CODING_AGENT_DIR/engines.json, else ~/.pi/agent/engines.json", () => {
  const agentDir = join(root, `agent-${(n += 1)}`);
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, "engines.json"), JSON.stringify({ engines: { AgentDir: { family: "agentdir", tier: 3 } } }));
  const r = engines(["resolve", "--provider", "AgentDir"], { PI_CODING_AGENT_DIR: agentDir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parsed(r.stdout).family, "agentdir");

  const fakeHome = join(root, `home-${(n += 1)}`);
  mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
  writeFileSync(join(fakeHome, ".pi", "agent", "engines.json"), JSON.stringify({ engines: { Home: { family: "home", tier: 0 } } }));
  const r2 = engines(["resolve", "--provider", "Home"], { HOME: fakeHome });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(parsed(r2.stdout).family, "home");
});

test("a leading ~ in the passed --file expands against the caller's HOME, once", () => {
  const fakeHome = join(root, `home-${(n += 1)}`);
  mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
  writeFileSync(join(fakeHome, ".pi", "agent", "engines.json"), JSON.stringify({ engines: { Tilde: { family: "tilde", tier: 2 } } }));
  const r = engines(["resolve", "--provider", "Tilde", "--file", "~/.pi/agent/engines.json"], { HOME: fakeHome });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parsed(r.stdout).family, "tilde");
});

// ── the door is probed, never declared ──────────────────────────────────────────

test("a row that declares the door is refused, naming the key and the reason", () => {
  for (const key of ["door", "unload", "release", "release_door", "weights"]) {
    const file = declare({ Splashy: { family: "splash", tier: 2, [key]: true } });
    const r = engines(["resolve", "--provider", "Splashy", "--file", file]);
    assert.equal(r.status, BAD_ROW, `${key}: ${r.stdout} ${r.stderr}`);
    assert.match(r.stderr, /bad-row/);
    assert.match(r.stderr, new RegExp(`declares ${key}`), r.stderr);
    assert.match(r.stderr, /probed, never declared/, r.stderr);
  }
});

test("a row declaring a key outside {family, tier} is refused, naming the key", () => {
  const file = declare({ Splashy: { family: "splash", tier: 2, cache: true } });
  const r = engines(["resolve", "--provider", "Splashy", "--file", file]);
  assert.equal(r.status, BAD_ROW);
  assert.match(r.stderr, /declares a key outside \{family, tier\}: cache/, r.stderr);
});

// ── bad rows, one refusal per shape ─────────────────────────────────────────────

test("a row with a missing or unusable family is refused", () => {
  for (const row of [{ tier: 1 }, { family: "", tier: 1 }, { family: "  ", tier: 1 }, { family: 7, tier: 1 }]) {
    const file = declare({ Bad: row });
    const r = engines(["resolve", "--provider", "Bad", "--file", file]);
    assert.equal(r.status, BAD_ROW, JSON.stringify(row));
    assert.match(r.stderr, /bad-row/);
  }
});

test("a row with a missing, unusable or out-of-range tier is refused", () => {
  for (const tier of [undefined, "2", true, 4, -1, 2.5]) {
    const file = declare({ Bad: { family: "splash", ...(tier === undefined ? {} : { tier }) } });
    const r = engines(["resolve", "--provider", "Bad", "--file", file]);
    assert.equal(r.status, BAD_ROW, `tier=${tier}: ${r.stdout} ${r.stderr}`);
  }
});

// ── no file, no provider ────────────────────────────────────────────────────────

test("no engines.json there, or not JSON, or no engines object: no-file", () => {
  const missing = join(root, "nope", "engines.json");
  assert.equal(engines(["resolve", "--provider", "X", "--file", missing]).status, NO_FILE);

  const notJson = join(root, "not-json.json");
  writeFileSync(notJson, "{ not json");
  assert.equal(engines(["resolve", "--provider", "X", "--file", notJson]).status, NO_FILE);

  const noEngines = join(root, "no-engines.json");
  writeFileSync(noEngines, JSON.stringify({ providers: {} }));
  assert.equal(engines(["resolve", "--provider", "X", "--file", noEngines]).status, NO_FILE);
});

test("a non-object row is refused as no-provider, not bad-row", () => {
  const file = declare({ Bad: 42 });
  const r = engines(["resolve", "--provider", "Bad", "--file", file]);
  assert.equal(r.status, NO_PROVIDER, r.stdout + r.stderr);
  assert.match(r.stderr, /no-provider/);
});

test("a provider absent from the file is refused by name, with the declared names", () => {
  const file = declare({ Splash: { family: "splash", tier: 2 }, Strata: { family: "strata", tier: 1 } });
  const r = engines(["resolve", "--provider", "Odo", "--file", file]);
  assert.equal(r.status, NO_PROVIDER);
  assert.match(r.stderr, /no-provider/);
  assert.match(r.stderr, /Splash/, r.stderr);
  assert.match(r.stderr, /Strata/, r.stderr);
});
