/**
 * the label teardown: who prune may boot out, and whose transcripts it keeps.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, LABEL_PREFIX, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";
const bootouts = (text) =>
  [...text.matchAll(/cmd=launchctl-bootout arg=gui\/\d+\/(\S+)/g)].map((m) => m[1]);


async function pruneSweep(id, patch) {
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const label = `${LABEL_PREFIX}.${id}`;
  writeState(id, await patch(readState(id)));
  const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
  const mark = callsText().length;
  const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const after = callsText().slice(mark);
  assert.match(after, /cmd=launchctl-list/, "the sweep really looked at the registrations");
  return { label, second, kept: bootouts(after).filter((l) => l === label || l === `${label}.guard`) };
}
import { mkdirSync } from "node:fs";

const stopDirOf = () => join(home, "state", "stop");
const stopWrite = (name, text) => {
  mkdirSync(stopDirOf(), { recursive: true });
  writeFileSync(join(stopDirOf(), name), text);
};
const returnDirOf = () => join(home, "state", "return");
const returnWrite = (name, text) => {
  mkdirSync(returnDirOf(), { recursive: true });
  writeFileSync(join(returnDirOf(), name), text);
};

test("a finished run boots out no label, and the next ask prunes the finished ones", async () => {
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  const label = `${LABEL_PREFIX}.${id}`;
  const esc = label.replace(/\./g, "\\.");

  // The seam is live before anything is asserted, and it names the SANDBOX plist: with a
  // submit that never happened, "no bootout happened" would be true of a run that never
  // got here — and PIBAR_LAUNCHCTL is what makes this case incapable of touching the
  // operator's real gui domain even if PATH resolves `launchctl` to the real client.
  const homeEsc = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(callsText(), new RegExp(`cmd=launchctl-bootstrap arg=gui/\\d+ arg=${homeEsc}/launchd/${esc}\\.plist`),
    "the case has to be on the real submit path, against the sandbox's own job spec");
  assert.deepEqual(bootouts(callsText()).filter((l) => l === label || l === `${label}.guard`).sort(),
    [label, `${label}.guard`],
    "ask pre-boots the labels it is about to submit; that is a dead registration, not the bug");

  const mark = callsText().length;
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);
  assert.deepEqual(bootouts(callsText().slice(mark)), [],
    "the run job booting out its own label is what killed the conductor and its group");

  // The next request sweeps the finished one's registrations away, so a swap does not
  // leave two jobs registered until someone thinks to run `doctor --clean`. Its own two
  // labels are pre-booted by `job_submit` on the way in, so they are filtered out: this
  // assertion is about the PREVIOUS request.
  const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
  const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const finished = bootouts(callsText().slice(mark)).filter((l) => !l.includes(requestId(second.stdout)));
  assert.deepEqual(finished.sort(), [label, `${label}.guard`],
    "a finished request's labels are pruned by the next ask");
});
test("a prune never boots a label whose lease is held by a live process", async () => {
  // The shape the phase-only rule gets wrong: the guard's post-run verify holds a FORCED
  // lease while it restores EM, and the phase never leaves `done`. Booting that label out
  // kills the guard and its process group — the engine it just brought back goes with it.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  const label = `${LABEL_PREFIX}.${id}`;
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);

  // A REAL lease file, not a lease patched into the base: the holder the prune has to
  // respect lives in `<id>.lease` now, and a case that only ever wrote the legacy shape
  // would leave the file path untested.
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    assert.equal(stateRun(["lease", join(home, "state", `${id}.json`),
      `guard/${child.pid}`, "60", "--force"]).status, 0);
    const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
    const mark = callsText().length;
    const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
    assert.equal(second.status, 0, second.stdout + second.stderr);
    const after = callsText().slice(mark);
    assert.match(after, /cmd=launchctl-list/, "the sweep really looked at the registrations");
    assert.deepEqual(bootouts(after).filter((l) => l === label || l === `${label}.guard`), [],
      "a terminal request with a LIVE lease holder is not a finished one");
  } finally {
    child.kill();
  }

});
