/**
 * The declaration: engines.json resolution, the one lookup the derivation reads.
 *
 * docs/engines.md puts the capabilities file in pibar's config home and fixes
 * the reading rule; the gate is: a fixture pair at known tiers,
 * the lookup answers each, and nothing is declared that the engine answers.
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
// family or a stray key in it without editing the shared fixture.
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

test("fixture pair at known tiers — Splash (tier 3) and Strata (tier 1) answer their own rows", () => {
  const splash = resolveLookup("Splash", { file: FIXTURE });
  assert.deepEqual([splash.provider, splash.family, splash.tier], ["Splash", "splash", "3"]);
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

test("the default path is $PIBAR_HOME/config/engines.json, else ~/Library/Application Support/pibar/config/engines.json", () => {
  const pibarHome = join(root, `pibar-home-${(n += 1)}`);
  mkdirSync(join(pibarHome, "config"), { recursive: true });
  writeFileSync(join(pibarHome, "config", "engines.json"), JSON.stringify({ engines: { PibarHome: { family: "pibarhome", tier: 3 } } }));
  const r = engines(["resolve", "--provider", "PibarHome"], { PIBAR_HOME: pibarHome });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parsed(r.stdout).family, "pibarhome");

  const fakeHome = join(root, `home-${(n += 1)}`);
  mkdirSync(join(fakeHome, "Library", "Application Support", "pibar", "config"), { recursive: true });
  writeFileSync(join(fakeHome, "Library", "Application Support", "pibar", "config", "engines.json"), JSON.stringify({ engines: { Home: { family: "home", tier: 0 } } }));
  const r2 = engines(["resolve", "--provider", "Home"], { HOME: fakeHome, PIBAR_HOME: "" });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(parsed(r2.stdout).family, "home");
});

test("no $PI_CODING_AGENT_DIR fallback: an engines.json in the agent dir is not read", () => {
  const agentDir = join(root, `agent-${(n += 1)}`);
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, "engines.json"), JSON.stringify({ engines: { AgentDir: { family: "agentdir", tier: 3 } } }));
  const emptyHome = join(root, `empty-pibar-${(n += 1)}`);
  mkdirSync(emptyHome, { recursive: true });
  const r = engines(["resolve", "--provider", "AgentDir"], { PI_CODING_AGENT_DIR: agentDir, PIBAR_HOME: emptyHome });
  assert.equal(r.status, NO_FILE, r.stderr);
  assert.match(r.stderr, /no engines\.json at /, r.stderr);
});

test("a leading ~ in the passed --file expands against the caller's HOME, once", () => {
  const fakeHome = join(root, `home-${(n += 1)}`);
  mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
  writeFileSync(join(fakeHome, ".pi", "agent", "engines.json"), JSON.stringify({ engines: { Tilde: { family: "tilde", tier: 3 } } }));
  const r = engines(["resolve", "--provider", "Tilde", "--file", "~/.pi/agent/engines.json"], { HOME: fakeHome });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parsed(r.stdout).family, "tilde");
});

test("a row declaring a key outside {family, tier, model_tiers} is refused, naming the key", () => {
  const file = declare({ Splashy: { family: "splash", tier: 1, cache: true } });
  const r = engines(["resolve", "--provider", "Splashy", "--file", file]);
  assert.equal(r.status, BAD_ROW);
  assert.match(r.stderr, /declares a key outside \{family, tier, model_tiers\}: cache/, r.stderr);
});

// ── pair tiers: tier is a fact about the PAIR, not the provider ───────

const resolvePair = (provider, model, { file } = {}) => {
  const args = ["resolve", "--provider", provider, "--model", model];
  if (file) args.push("--file", file);
  const r = engines(args);
  assert.equal(r.status, 0, `resolve ${provider}/${model} failed: exit ${r.status} ${r.stderr}`);
  return parsed(r.stdout);
};

test("a model_tiers override answers the pair's tier; the provider's own tier answers the rest", () => {
  const file = declare({
    Kapi: {
      family: "kapi", tier: 1,
      model_tiers: { "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL": 3 },
    },
  });
  // The overridden model is tier 3 ...
  assert.equal(resolvePair("Kapi", "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL", { file }).tier, "3");
  // ... a model nobody moved answers the provider's own tier ...
  assert.equal(resolvePair("Kapi", "nemotron-3.5-super-vl", { file }).tier, "1");
  // ... and resolve WITHOUT --model is unchanged: the provider-level question.
  assert.equal(resolveLookup("Kapi", { file }).tier, "1");
});

test("a row without model_tiers answers the provider's tier for every model", () => {
  const file = declare({ Splash: { family: "splash", tier: 3 } });
  assert.equal(resolvePair("Splash", "anything", { file }).tier, "3");
});

test("a malformed model_tiers is bad-row on EVERY resolve — the pair's or not", () => {
  for (const mt of ["nope", 42, { "": 3 }, { " ": 3 }, { m: 2.5 }, { m: true }, { m: "3" }, { m: 3.5 }]) {
    const file = declare({ Bad: { family: "splash", tier: 1, model_tiers: mt } });
    const withModel = engines(["resolve", "--provider", "Bad", "--model", "m", "--file", file]);
    assert.equal(withModel.status, BAD_ROW, `model_tiers=${JSON.stringify(mt)}: ${withModel.stderr}`);
    assert.match(withModel.stderr, /bad-row/);
    // Validated even when the question is the provider-level one: a row that is
    // malformed is malformed for every reader.
    const withoutModel = engines(["resolve", "--provider", "Bad", "--file", file]);
    assert.equal(withoutModel.status, BAD_ROW, `provider-level: ${withoutModel.stderr}`);
  }
});

test("the ladder accepts the revived rungs — 2 and 1.3 resolve and print their rung", () => {
  const file = declare({
    Warm: {
      family: "warmfam", tier: 2,
      model_tiers: { "cold-model": 1, "idle-model": 1.3 },
    },
  });
  assert.equal(resolveLookup("Warm", { file }).tier, "2");
  assert.equal(resolvePair("Warm", "cold-model", { file }).tier, "1");
  assert.equal(resolvePair("Warm", "idle-model", { file }).tier, "1.3");
});

test("an integer-valued float normalizes — 2.0 is tier 2, printed as 2", () => {
  const file = declare({ Norm: { family: "nf", tier: 2.0 } });
  assert.equal(resolveLookup("Norm", { file }).tier, "2");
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
  for (const tier of [undefined, "1.3", "2", true, 0.5, 1.5, 2.5, 3.5, 4, -1]) {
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
  const file = declare({ Splash: { family: "splash", tier: 3 }, Strata: { family: "strata", tier: 1 } });
  const r = engines(["resolve", "--provider", "Odo", "--file", file]);
  assert.equal(r.status, NO_PROVIDER);
  assert.match(r.stderr, /no-provider/);
  assert.match(r.stderr, /Splash/, r.stderr);
  assert.match(r.stderr, /Strata/, r.stderr);
});
