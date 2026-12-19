/**
 * The tier instrumentation: the fake engine, a fake ctl per family,
 * and the fake declaration file.
 *
 * The design is docs/engines.md (the tiers): nothing
 * in the production code moves — the fixtures and the derivation tests are
 * the artifact. The gate is:
 *
 *   1. the existing transition/quirks suites pass over the tier fixtures (they mount the
 *      plain fake engine and must not notice the knobs);
 *   2. a tier-0 pair is pinned as doorless — the pair derives `stop` (the derivation
 *      reads declarations and the seam, not tiers) — so the honest shape of tier 0 is
 *      exercised end to end;
 *   3. a provider absent from engines.json is detectable by name — the fixture is keyed by
 *      provider name and never wildcards a tier, and a leg fixture's provider must be
 *      declared there.
 *
 * Tiers (docs/engines.md) — what warm prefill survives:
 *   tier 0 readable   — models + /status, no ctl verbs at all;
 *   tier 1 cold       — tier 0 + a sibling ctl with up/stop/restart; nothing warm survives;
 *   tier 1.3 / 2      — prefill survives unload-by-idle / weights unload-reload: declared
 *                       rungs, answered by the declarations, not by a route on this fake;
 *   tier 3 restart-proof — persistent-cache semantics (the cache makes the return warm).
 * The old release door stays retired: the fake engine answers no weights block and no
 * release route — the shape of every tier this fake serves. The tiers are distinguished by
 * what the declarations say (engines.json) and by the ctl twins the providers own.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

import { startFakeEngine, FAKE_KEY } from "./fake-engine.mjs";

const REPO = resolve(import.meta.dirname, "..");
const LEG = join(REPO, "lib", "leg.py");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const FIXTURES = join(REPO, "tests", "fixtures");
const FIXTURE_MODELS = join(FIXTURES, "models.json");
const FIXTURE_ENGINES = join(FIXTURES, "engines.json");
const PY = process.env.PY || "python3";
const KEY_HEADER = { Authorization: `Bearer ${FAKE_KEY}` };

const root = mkdtempSync(join(tmpdir(), "pibar-engines-tier-"));
after(() => rmSync(root, { recursive: true, force: true }));

let engineNonce = 0;
const engine = async () => {
  engineNonce += 1;
  const stateDir = join(root, `engine-${engineNonce}`);
  mkdirSync(stateDir);
  const server = startFakeEngine(stateDir, 0);
  await new Promise((done) => server.once("listening", done));
  const port = server.address().port;
  writeFileSync(join(stateDir, String(port)), "tier-fixture-model");
  return { server, stateDir, port };
};

const get = async (port, path) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: KEY_HEADER });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

// `k=v` lines parsed, mirroring the other suites' shape.
const leg = (args, env = {}) => spawnSync(PY, [LEG, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

// ── the fake engine: models and status answer ──────────────────────────────────

test("the fake engine — models and status answer", async () => {
  const { server, port } = await engine();
  const models = await get(port, "/v1/models");
  assert.equal(models.status, 200);
  assert.equal(models.body.data[0].id, "tier-fixture-model");
  const status = await get(port, "/status");
  assert.equal(status.status, 200);
  assert.ok(!("weights" in status.body), "/status carries no weights block — the door is retired");
  server.close();
});

// ── a tier-0 pair is derived, not refused — the derivation knows neither tier nor engine

test("the pair with a tier-0 EM derives `stop` — the derivation reads declarations and the seam, not tiers", async () => {
  const { server, port } = await engine();
  const stateDir = join(root, "engine-pair");
  mkdirSync(stateDir);
  const edServer = startFakeEngine(stateDir, 0);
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

// ── tier 1: a sibling ctl with up/stop/restart ────────────────────────────────

test("the tier-1 fake — the ctl twin answers key/up/stop/restart", async () => {
  const { server, stateDir, port } = await engine();
  // The fake engine and the ctl twin both write/serve the file <FAKE_STATE>/<port> — the
  // ctl verb and the served id can never disagree, the same rule the suite documents.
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

  // The release door is retired with the whole tier: it does not exist to refuse.
  const closed = await get(port, "/v1/memory/release").catch(() => null);
  assert.ok(closed === null || closed.status === 404, "the fake engine answers no release route");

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
    assert.ok([0, 1, 1.3, 2, 3].includes(row.tier), `provider ${provider} has no tier on the ladder`);
  }
  // The lookup is exact-key: nothing wildcards a tier, so an absent name is never
  // silently tiered — the absence is the refusal shape the ask walks.
  assert.equal(topLevel.length, new Set(topLevel).size, "duplicate provider row in the fixture");
  assert.ok(!engines["MTPLX"], "MTPLX stays out of the fixture — this box's spare engine, refused by name");
});
