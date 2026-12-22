/**
 * The EM tier gate reads the PAIR. The CACHE naming and the tier-0 refusal key on the
 * tier engines.json answers for the EM — and the tier is a fact about the pair, not the
 * provider (docs/engines.md; the fixture's Strata row carries the overrides). The ED side
 * and the chain gate have always taken the pair reading (conductor-legs--chain.test.mjs);
 * this pins the EM side to the same reading. The PINS are the first two cases: a tier-1
 * provider's model_tiers:3 model is named warm, and a tier-2 pair is named at the pair's
 * rung — each goes red when the reading degrades to the provider's own tier. The third
 * case is the FALLBACK CONTROL, not a pin: a model nobody moved answers the provider's
 * own tier, and on that input the pair reading and the provider reading agree by
 * construction — the control keeps the default path honest end to end (the override
 * leaks into no model, the naming fires at the provider's rung) and cannot discriminate
 * the two readings; the resolver-level fallback it mirrors is pinned in
 * engines-lookup.test.mjs.
 */
import { test, before, after } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import {
  assert, serve, pibar, requestId, readLog, ED,
  REPO, root, stateDir, readFileSync, writeFileSync, join,
} from "./conductor-harness.mjs";

const STRATA_T3 = "qwen3.8-flash-next-unsloth-ud-q4_k_xl"; // the fixture's model_tiers: 3
const STRATA_T2 = "qwen3.8-flash-next-ud-q4_k_xl-t2";      // the fixture's revived tier 2
const OMLX_MODEL = "Qwen3.8-27B-oQ6e-fp16-mtp";            // tier 1, no model_tiers

// ED's own engine, and the declaration file that points the fixture's `Splash` row at it.
// The transition gate asks ED's DECLARED triple before it records a leg, so the declared
// port has to be a port this suite answers — the fixture's row names the box's own :8100,
// and a suite may not probe a port it does not own (the rule leg-record.test.mjs states):
// :8100 is never free while an engine is resident, which is this box's normal state, and
// a resident engine answers the suite's credential with a 401 — a `refused` verdict no
// cold-start contract books. One row's baseUrl changes; the rest of the fixture is copied
// verbatim, ids and key commands included. The second engine serves the ED the call
// names: the leg gate asks for that id, and a port serving other weights is a stand-down.
let edServer;
let edPort;
let modelsFile;

before(async () => {
  edServer = startFakeEngine(stateDir);
  await new Promise((done) => edServer.once("listening", done));
  edPort = edServer.address().port;
  writeFileSync(join(stateDir, String(edPort)), ED);
  const fixture = JSON.parse(readFileSync(join(REPO, "tests", "fixtures", "models.json"), "utf8"));
  fixture.providers.Splash.baseUrl = `http://localhost:${edPort}/v1`;
  modelsFile = join(root, "em-tier-models.json");
  writeFileSync(modelsFile, JSON.stringify(fixture));
});

after(() => { edServer.close(); });

// The EM override drags ED along (the harness rule), so the cases name their own. The
// leg gate finds the ED on the suite's second engine above, proceeds, and the ask runs
// to the shape the naming assertions read.
const emAsk = (provider, model) =>
  pibar(["ask", "--ed-provider", "Splash", "--ed-model", ED],
        { env: { PI_PROVIDER: provider, PI_MODEL: model,
                 PIBAR_ED_PROVIDER: "Splash", PIBAR_ED_MODEL: ED,
                 PIBAR_MODELS_JSON: modelsFile } });

test("a tier-3 model_tiers pair on a tier-1 provider is named warm — the pair's tier, not the provider's", async () => {
  serve(STRATA_T3); // the fake answers the EM's id: the pre-flight's match=exact
  const r = await emAsk("Strata", STRATA_T3);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const log = readLog(requestId(r.stdout));
  assert.doesNotMatch(log, /EM declares tier/, log);
  assert.doesNotMatch(log, /the return is COLD/, log);
});

test("the revived rung: a tier-2 pair is named at the PAIR's tier, not the provider's 1", async () => {
  serve(STRATA_T2);
  const r = await emAsk("Strata", STRATA_T2);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const log = readLog(requestId(r.stdout));
  assert.match(log, /CACHE  EM declares tier 2[\s\S]*the return is COLD/, log);
});

// The fallback control, not a pin: OMLX carries no model_tiers override, so the pair's
// tier IS the provider's tier — the readings agree by construction on this input and the
// case cannot discriminate them. What it keeps is the default path end to end: the
// override leaks into no model, and the naming fires at the provider's rung.
test("a model nobody moved answers the provider's own tier — the OMLX control is unchanged", async () => {
  serve(OMLX_MODEL);
  const r = await emAsk("OMLX", OMLX_MODEL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const log = readLog(requestId(r.stdout));
  assert.match(log, /CACHE  EM declares tier 1[\s\S]*the return is COLD/, log);
});
