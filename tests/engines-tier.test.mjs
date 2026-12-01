/**
 * EM1.a — the tier instrumentation: fake engines per tier, a fake ctl per family,
 * and the fake declaration file.
 *
 * The design is docs/engines.md (the tiers) and roadmap §4 EM1.a (the gate): nothing
 * in the production code moves in this phase — the fixtures and the derivation tests are
 * the artifact. The gate is:
 *
 *   1. the existing transition/quirks suites pass over the tier fixtures (they mount the
 *      plain tier-2 fake and must not notice the new knobs);
 *   2. a tier-0 engine is pinned as doorless — the weights door answers `unknown`, and the
 *      pair derives `stop` (the derivation reads declarations and the seam, not tiers) —
 *      so the honest shape of tier 0 is exercised end to end;
 *   3. a provider absent from engines.json is detectable by name — the fixture is keyed by
 *      provider name and never wildcards a tier, and a leg fixture's provider must be
 *      declared there.
 *
 * Tier shapes (docs/engines.md):
 *   tier 0 readable  — models + /status, NO release door; no ctl verbs at all;
 *   tier 1 restart   — tier 0 + a sibling ctl with up/stop/restart; the release door is
 *                      still absent (it is tier 2);
 *   tier 2 unload    — tier 1 + the release door, the default shape (splash-like).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

import { startFakeEngine, FAKE_KEY } from "./fake-engine.mjs";

const REPO = resolve(import.meta.dirname, "..");
const LEG = join(REPO, "lib", "leg.py");
const ENGINE = join(REPO, "lib", "engine.py");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const FIXTURES = join(REPO, "tests", "fixtures");
const FIXTURE_MODELS = join(FIXTURES, "models.json");
const FIXTURE_ENGINES = join(FIXTURES, "engines.json");
const PY = process.env.PY || "python3";
const KEY_HEADER = { Authorization: `Bearer ${FAKE_KEY}` };

const root = mkdtempSync(join(tmpdir(), "pibar-engines-tier-"));
after(() => rmSync(root, { recursive: true, force: true }));

// The tier-0/1 shape (no release door): http.createServer serves models + /status and no
// release route — the tier knobs are the only thing that changes between tier 0 and tier 1,
// so one fake covers both; the tiers are distinguished by what the loop may do with the
// engine (per engines.md), and by the ctl twins the four providers own.
let tierNonce = 0;
const tierEngine = async (tier) => {
  tierNonce += 1;
  const stateDir = join(root, `engine-${tier}-${tierNonce}`);
  mkdirSync(stateDir);
  const server = startFakeEngine(stateDir, 0, { tier });
  await new Promise((done) => server.once("listening", done));
  const port = server.address().port;
  writeFileSync(join(stateDir, String(port)), "tier-fixture-model");
  return { server, stateDir, port };
};

const get = async (port, path) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: KEY_HEADER });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const post = async (port, path) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: KEY_HEADER });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

// Async spawn for the weights probe: the fake engine is IN-PROCESS, so a synchronous spawn in
// this file would block the event loop that answers it and every probe would time out.
const spawnAsync = (cmd, args, env = {}) => new Promise((done, fail) => {
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", (c) => { stdout += c; });
  child.stderr.on("data", (c) => { stderr += c; });
  child.on("error", fail);
  child.on("close", (status) => done({ status, stdout, stderr }));
});

// `k=v` lines parsed, mirroring the other suites' shape.
const fields = (out) => Object.fromEntries(out.trim().split("\n")
  .filter((line) => line.includes("="))
  .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));

const leg = (args, env = {}) => spawnSync(PY, [LEG, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

// ── tier 2 (the default shape): the release door answers ───────────────────────

test("tier 2 fake — the release door exists and answers", async () => {
  const { server, port } = await tierEngine(2);
  const status = await get(port, "/status");
  assert.equal(status.status, 200);
  assert.ok(status.body.weights, "tier 2 /status carries the weights block");
  const rel = await post(port, "/v1/memory/release");
  assert.equal(rel.status, 200);
  assert.equal(rel.body.released, true);
  server.close();
});

// ── tier 0: readable only, no door, no ctl verbs ────────────────────────────────

test("tier 0 fake — models and status answer; the release door does not exist", async () => {
  const { server, port } = await tierEngine(0);
  const models = await get(port, "/v1/models");
  assert.equal(models.status, 200);
  assert.equal(models.body.data[0].id, "tier-fixture-model");
  const status = await get(port, "/status");
  assert.equal(status.status, 200);
  assert.ok(!("weights" in status.body), "tier 0 /status carries no weights block — a doorless engine");
  const rel = await post(port, "/v1/memory/release");
  assert.equal(rel.status, 404, "tier 0 answers 404 on a route it has no — not a refusal, an absence");
  server.close();
});

test("tier 0 engine — the weights door answers `unknown`", async () => {
  const { server, port } = await tierEngine(0);
  // The shape of tier 0: no weights block — engine.py weights cannot read a state out of it,
  // so it says `unknown`. (The `weights`/`release` verbs are lib/engine.py's and ST1.b retires
  // them; the pin stays until then.)
  const weights = await spawnAsync(PY, [ENGINE, "weights", "--host", "127.0.0.1", "--port", String(port),
                                       "--key", FAKE_KEY, "--timeout", "5"]);
  assert.equal(weights.status, 3, `weights exits 3 for unknown (tier 0): ${weights.stdout} ${weights.stderr}`);
  assert.match(weights.stdout, /unknown/);

  // The derivation reads declarations and the seam only — it does not know tiers, so the
  // pair with a tier-0 EM is DERIVED, not refused. An EM pibar cannot drive is refused by
  // the box it declares on (leg.py's no-stop), not by a tier it never read.
  const stateDir = join(root, "engine-0-pair");
  mkdirSync(stateDir);
  const edServer = startFakeEngine(stateDir, 0, { tier: 0 });
  await new Promise((done) => edServer.once("listening", done));
  const edPort = edServer.address().port;
  writeFileSync(join(stateDir, String(edPort)), "tier-ed-model");

  const modelsFile = join(root, "pair-models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Splash: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show 8100",
        models: [{ id: "tier-fixture-model", reasoning: true, input: ["text"] }],
      },
      LocalED: {
        baseUrl: `http://127.0.0.1:${edPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [{ id: "tier-ed-model", reasoning: true, input: ["text"] }],
      },
    },
  }));

  const derived = leg(["transition", "--em-provider", "Splash", "--ed-provider", "LocalED",
                       "--file", modelsFile]);
  assert.equal(derived.status, 0, derived.stderr);
  assert.match(derived.stdout, /transition=stop/);

  server.close();
  edServer.close();
});

// ── tier 1: a sibling ctl with up/stop/restart, still no release door ────────────

test("tier 1 fake — the ctl twin answers key/up/stop/restart, and the engine carries no release door", async () => {
  const { server, stateDir, port } = await tierEngine(1);
  // The fake engines are in-process; the ctl twin only writes the served-id file — the
  // port it serves must be the SAME one the fake engine is, or the ctl verb and the served
  // id disagree. This case follows the same rule the suite documents.
  const stateFile = join(stateDir, String(port));
  assert.ok(existsSync(stateFile), "the tier-1 engine's served-id file exists");
  assert.equal(readFileSync(stateFile, "utf8").trim(), "tier-fixture-model");

  const calls = join(root, "tier-1-calls");
  const env = { PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`, FAKE_STATE: stateDir, FAKE_CALLS: calls, FAKE_DEFAULT_MODEL: "tier-fixture-model" };
  const ctl = (args) => spawnSync("strata-ctl", args, { encoding: "utf8", env });

  const status0 = ctl(["status", String(port)]);
  assert.equal(status0.status, 0);
  assert.match(status0.stdout, /READY/);
  const key = ctl(["key", "--show", String(port)]);
  assert.equal(key.status, 0);
  assert.equal(key.stdout.trim(), FAKE_KEY);
  ctl(["stop", String(port)]);
  assert.equal(readFileSync(stateFile, "utf8").trim(), "");
  const upAgain = ctl(["up", String(port)]);
  assert.equal(upAgain.status, 0);
  assert.equal(readFileSync(stateFile, "utf8").trim(), "tier-fixture-model");
  const restart = ctl(["restart", String(port)]);
  assert.equal(restart.status, 0);
  const text = readFileSync(calls, "utf8");
  assert.match(text, /^strata-ctl key /m, "argv recorded under its own prefix");
  assert.match(text, /^strata-ctl up /m);
  // The release door is tier 2's: the twin must REFUSE it, not silently no-op, and the
  // refusal is the shape the whole tier stands on. Recorded argv is the record, not the
  // verdict — the exit code is.
  const release = ctl(["release", String(port)]);
  assert.equal(release.status, 2, `a tier-1 twin must refuse a release verb: ${release.stdout} ${release.stderr}`);

  // The release route does not exist on the engine either — the door is tier 2's.
  const rel = await post(port, "/v1/memory/release");
  assert.equal(rel.status, 404);
  const status = await get(port, "/status");
  assert.ok(!("weights" in status.body));

  server.close();
});

// ── the fixture: every models.json provider is declared, keyed by name ────────────

test("the fixture engines.json — every provider in the models fixture has a family and a tier", () => {
  // The duplicate check scans the raw text: JSON.parse keeps the last of two keys, so an
  // Object.keys comparison can never see one — the scan can, and it is the only honest
  // way to pin "keyed by name".
  const raw = readFileSync(FIXTURE_ENGINES, "utf8");
  const blockStart = raw.indexOf('"engines"');
  const enginesBrace = raw.indexOf("{", blockStart);
  let depth = 1;
  let inString = false;
  let escaped = false;
  let name = "";
  const topLevel = [];
  for (let i = enginesBrace + 1; i < raw.length; i++) {
    const c = raw[i];
    if (escaped) { escaped = false; continue; }
    if (c === "\\") { escaped = true; continue; }
    if (c === '"') {
      if (!inString) { inString = true; name = ""; }
      else { inString = false; if (depth === 1 && name) topLevel.push(name); }
      continue;
    }
    if (inString) { name += c; continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) break; }
  }
  const engines = JSON.parse(raw).engines;
  const models = JSON.parse(readFileSync(FIXTURE_MODELS, "utf8")).providers;
  for (const provider of Object.keys(models)) {
    const row = engines[provider];
    assert.ok(row, `provider ${provider} is absent from engines.json — the ask would refuse it by name, never silently tier it`);
    assert.ok(row.family, `provider ${provider} declares no family`);
    assert.ok(Number.isInteger(row.tier) && row.tier >= 0 && row.tier <= 3, `provider ${provider} has no tier in 0..3`);
  }
  // The lookup is exact-key: nothing wildcards a tier, so an absent name is never
  // silently tiered — the absence is the refusal shape the ask walks.
  assert.equal(topLevel.length, new Set(topLevel).size, "duplicate provider row in the fixture");
  assert.ok(!engines["MTPLX"], "MTPLX stays out of the fixture — the :8000 split is EP1");
});
