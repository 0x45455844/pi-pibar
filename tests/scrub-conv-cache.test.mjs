/**
 * The CONV_CACHE_* scrub: a stray `export CONV_CACHE_MIB` in the conductor's
 * shell must not reach the family ctl, so the value STAMPED in the run config
 * (strata-ctl up writes the flag from the env once; a bare up leaves it alone)
 * stays the per-model default on every pibar route. The env tier is the
 * strongest ask family-wide, so the scrub list is what keeps a hand-typed
 * one-shot from silently re-aiming every later boot. The fake ctl logs the env
 * it received: the pin is that the value arrives EMPTY, while the leg still
 * runs — the NAME is a scrub, never a gate.
 */
import { test } from "node:test";
import {
  assert, pibar, requestId, callsText, served, emPort, EM,
} from "./transition-harness.mjs";

test("an exported CONV_CACHE_MIB is scrubbed from the leg's ctl verbs — the config keeps the knob", async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id], { env: { CONV_CACHE_MIB: "999" } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(served(emPort), EM, "the scrub broke the leg instead of the export");

  const calls = callsText();
  const ups = calls.split("\n").filter((line) => line.startsWith("cmd=up "));
  assert.ok(ups.length >= 2, `the leg issued ${ups.length} up verbs — expected the ED boot and the EM restore`);
  for (const line of ups) {
    assert.match(line, /CONV_CACHE_MIB=$/,
      `a stray CONV_CACHE_MIB export reached the boot verb — the run config's stamped value is now overridden by whoever's shell leaked:\n${line}`);
  }
  // The read-only probes (status/key) and the stop verb run unscrubbed by design:
  // a knob is only dangerous where it is APPLIED, and only boot verbs apply it.
  // The pin above is therefore exactly the verbs that matter, no wider.
  assert.match(calls, /CONV_CACHE_MIB=999/,
    "the export did not even reach the conductor's shell — the test would pass without the scrub");
});
