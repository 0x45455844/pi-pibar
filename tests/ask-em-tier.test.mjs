/**
 * The EM tier gate reads the PAIR. The CACHE naming and the tier-0 refusal key on the
 * tier engines.json answers for the EM — and the tier is a fact about the pair, not the
 * provider (docs/engines.md; the fixture's Strata row carries the overrides). The ED side
 * and the chain gate have always taken the pair reading (conductor-legs--chain.test.mjs);
 * this pins the EM side to the same reading: a tier-1 provider's model_tiers:3 model is
 * named warm, a tier-2 pair is named at the pair's rung, and a model nobody moved answers
 * the provider's own tier — the shape that must not change.
 */
import { test } from "node:test";
import {
  assert, serve, pibar, requestId, readLog, ED,
} from "./conductor-harness.mjs";

const STRATA_T3 = "qwen3.8-flash-next-unsloth-ud-q4_k_xl"; // the fixture's model_tiers: 3
const STRATA_T2 = "qwen3.8-flash-next-ud-q4_k_xl-t2";      // the fixture's revived tier 2
const OMLX_MODEL = "Qwen3.8-27B-oQ6e-fp16-mtp";            // tier 1, no model_tiers

// The EM override drags ED along (the harness rule), so the cases name their own. The
// ED's leg-gate finds the port serving the EM's id — `id = other` is a stand-down, and
// the cold-start contract books it: the ask proceeds, which is the shape the naming
// assertions read.
const emAsk = (provider, model) =>
  pibar(["ask", "--ed-provider", "Splash", "--ed-model", ED],
        { env: { PI_PROVIDER: provider, PI_MODEL: model,
                 PIBAR_ED_PROVIDER: "Splash", PIBAR_ED_MODEL: ED } });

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

test("a model nobody moved answers the provider's own tier — the OMLX control is unchanged", async () => {
  serve(OMLX_MODEL);
  const r = await emAsk("OMLX", OMLX_MODEL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const log = readLog(requestId(r.stdout));
  assert.match(log, /CACHE  EM declares tier 1[\s\S]*the return is COLD/, log);
});
