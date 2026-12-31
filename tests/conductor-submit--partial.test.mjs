/**
 * Partial-submit safety: the guard registers first, and the run only behind
 * a guard that registered. A run job without its guard is a swap with no
 * exit rule if `run` dies mid-flight.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup
 * and the seams. The fake launchctl fails bootstraps by label via
 * FAKE_LAUNCHCTL_FAIL_BOOTSTRAP (guard|run).
 */

import { test } from "node:test";
import {
  assert, callsText, pibar, requestId, LABEL_PREFIX,
} from "./conductor-harness.mjs";

const bootstraps = (text) =>
  [...text.matchAll(/cmd=launchctl-bootstrap arg=gui\/\d+ arg=(\S+)/g)].map((m) => m[1]);
const bootouts = (text) =>
  [...text.matchAll(/cmd=launchctl-bootout arg=gui\/\d+\/(\S+)/g)].map((m) => m[1]);

test("a guard submit failure submits no run job and ask exits nonzero", async () => {
  const mark = callsText().length;
  const r = await pibar(["ask"], {
    env: { PIBAR_SUBMIT: "launchctl", FAKE_LAUNCHCTL_FAIL_BOOTSTRAP: "guard" },
  });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  const after = callsText().slice(mark);
  assert.deepEqual(bootstraps(after).filter((p) => !p.endsWith(".guard.plist")), [],
    "no run job may register behind a guard that failed");
  assert.match(r.stdout + r.stderr, /guard submission failed/,
    "the refusal names the guard, not a blanket submitted");
});

test("a run submit failure boots the guard out again and ask exits nonzero", async () => {
  const mark = callsText().length;
  const r = await pibar(["ask"], {
    env: { PIBAR_SUBMIT: "launchctl", FAKE_LAUNCHCTL_FAIL_BOOTSTRAP: "run" },
  });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  const after = callsText().slice(mark);
  const id = requestId(r.stdout + r.stderr);
  const guardLabel = `${LABEL_PREFIX}.${id}.guard`;
  assert.ok(bootstraps(after).some((p) => p.endsWith(".guard.plist")),
    "the guard registered first");
  assert.ok(bootouts(after).includes(guardLabel),
    "the guard is booted out again when the run fails");
  assert.match(r.stdout + r.stderr, /run submission failed/,
    "the refusal names the partial state");
});
