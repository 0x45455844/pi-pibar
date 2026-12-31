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
  const lines = after.split("\n");
  const runBootstrapAt = lines.findIndex(
    (l) => l.startsWith("cmd=launchctl-bootstrap") && !l.endsWith(".guard.plist"));
  assert.ok(runBootstrapAt >= 0, "the run bootstrap was attempted");
  assert.ok(lines.slice(runBootstrapAt + 1)
      .some((l) => l.startsWith("cmd=launchctl-bootout") && l.endsWith(`/${guardLabel}`)),
    "the guard is booted out AFTER the failed run bootstrap, not only pre-booted");
  assert.match(r.stdout + r.stderr, /run submission failed/,
    "the refusal names the partial state");
  assert.match(r.stdout + r.stderr, /guard removed again/,
    "cleanup success is claimed only when the bootout succeeded");
});

test("a failed guard cleanup is reported as a guard that may still stand", async () => {
  const r = await pibar(["ask"], {
    env: {
      PIBAR_SUBMIT: "launchctl",
      FAKE_LAUNCHCTL_FAIL_BOOTSTRAP: "run",
      FAKE_LAUNCHCTL_FAIL_BOOTOUT: "guard",
    },
  });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /guard cleanup FAILED/,
    "a failed bootout must not be reported as a removed guard");
  assert.doesNotMatch(r.stdout + r.stderr, /no job stands/,
    "no clean claim while the guard may stand");
});

test("a failed guard-spec removal is reported as a guard that may still stand", async () => {
  const r = await pibar(["ask"], {
    env: {
      PIBAR_SUBMIT: "launchctl",
      FAKE_LAUNCHCTL_FAIL_BOOTSTRAP: "run",
      FAKE_RM_FAIL_GUARD: "1",
    },
  });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /guard cleanup FAILED/,
    "an rm failure on the guard spec must not be reported as removed");
  assert.doesNotMatch(r.stdout + r.stderr, /no job stands/,
    "no clean claim while the guard spec may stand");
});
