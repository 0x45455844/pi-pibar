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

test("a prune keeps a label whose record names a process that has not exited", async () => {
  // The lease is released BEFORE the process exits. `run` writes `done`, releases,
  // returns; the guard's verify releases and returns. In the milliseconds between, the
  // record reads terminal with `lease.holder` empty over a process still alive IN THE
  // JOB'S GROUP — so a holder-only liveness read calls it idle and the bootout kills the
  // group the engine sits in. The state shape is writable, so the case does not chase the
  // timing: it writes the shape and reads the prune. Each row names a process the record
  // has to be able to point at once the lease is gone.
  // These rows are also the LEGACY-COMPAT read: a record with no `pids` list at
  // all — one an older pibar wrote — has to be kept alive by its scalars alone.
  const rows = [
    ["run.pid", (state, pid) => ({ ...state, run: { ...state.run, pid } }),
      "a terminal request whose conductor process has not exited is not a finished one"],
    ["lease.released_by", (state, pid) => ({ ...state, lease: { ...state.lease, released_by: pid } }),
      "the guard releases the lease and only then returns, and run.pid is the RUN's pid — long dead by the verify"],
    ["guard.pid", (state, pid) => ({ ...state, guard: { pid } }),
      "the guard's stand-down path verifies the port LEASELESS, so for its whole last stretch it is named nowhere but here"],
  ];
  for (const [field, patch, why] of rows) {
    const submit = { PIBAR_SUBMIT: "launchctl" };
    const id = requestId((await pibar(["ask"], { env: submit })).stdout);
    assert.equal((await pibar(["run", id], { env: submit })).status, 0);
    // A live child stands in for the conductor that has not exited yet, named in the
    // field under test exactly as the real conductor names itself (`st_set run.pid=$$`).
    const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
    child.unref();
    try {
      const sweep = await pruneSweep(id, async (state) => patch({
        ...state,
        lease: { ...state.lease, holder: "", expires_at: 0 },
        run: { ...state.run, pid: await deadPid() },
      }, child.pid));
      assert.deepEqual(sweep.kept, [], `holder empty, ${field} a live pid: ${why}`);
      assert.match(sweep.second.stdout,
        new RegExp(`keeping ${sweep.label.replace(/\./g, "\\.")}[^\n]*${child.pid}`),
        `${field}: the prune has to say WHY it kept the label, naming the live pid it saw`);
    } finally {
      child.kill();
    }
  }
});
test("a prune keeps the label of a live guard that every scalar names a dead process for", async () => {
  // Two guards on one request. The second one's `st_set guard.pid=$$`
  // overwrites the first one's stamp — and the first is the one still watching the port,
  // because the shorter `PIBAR_VERIFY_S` or another branch lets the second finish first.
  // Now every scalar in the record names a process that has EXITED while a live process
  // runs under the label, named only in `pids`. A single-field read finds nobody alive
  // and boots the label out, which kills the surviving observer and the engine group it
  // just brought back.
  //
  // It fails against the scalar-only read by construction: the precondition assert below is
  // the old read's whole view, and every pid in it is dead.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);

  const first = spawn("/bin/sleep", ["120"], { stdio: "ignore" }); // the guard still alive
  first.unref();
  try {
    const gone = await deadPid(); // the second guard, which stamped over it and exited
    const sweep = await pruneSweep(id, (state) => ({
      ...state,
      pids: [first.pid, gone],
      lease: { holder: "", expires_at: 0, released_by: gone },
      run: { ...state.run, pid: gone },
      guard: { pid: gone },
    }));
    const written = readState(id);
    const scalars = [written.lease.holder, written.lease.released_by, written.run.pid, written.guard.pid];
    // The precondition IS the scalar-only read's whole view: four fields, every one of them a
    // process that has exited.
    assert.deepEqual(scalars.filter((one) => String(one).split("/").pop() === String(first.pid)), [],
      `the case is only worth running if no scalar names the live guard: ${JSON.stringify(scalars)}`);
    assert.deepEqual(sweep.kept, [],
      `every scalar names a dead pid and only \`pids\` names ${first.pid}: both labels must survive`);
    assert.match(sweep.second.stdout,
      new RegExp(`keeping ${sweep.label.replace(/\./g, "\\.")}[^\n]*${first.pid}`),
      "the prune says which process it found alive, wherever in the record it found it");
  } finally {
    first.kill();
  }
});
test("a prune boots the label of a finished request whose every recorded pid is dead", async () => {
  // The other side of liveness: keeping a live pid must not turn into never pruning. The pids
  // a finished request recorded stay in the file after its processes are gone, so the
  // liveness read has to answer "dead" on every one of them and let the sweep through.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);
  const gone = await deadPid();
  const sweep = await pruneSweep(id, (state) => ({
    ...state,
    lease: { ...state.lease, holder: "", expires_at: 0, released_by: gone },
    run: { ...state.run, pid: gone },
    guard: { pid: gone },
  }));
  assert.deepEqual(sweep.kept.sort(), [sweep.label, `${sweep.label}.guard`],
    `a finished request whose run.pid (${gone}) is dead is still a finished request`);
});
test("a PATH with XML metacharacters still yields a plist launchd can parse", async () => {
  const r = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist", PIBAR_PATH: `/opt/&<x>:/bin:${FAKE_BIN}:/bin:/usr/bin` } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const plist = join(home, "launchd", `${LABEL_PREFIX}.${id}.plist`);
  const lint = spawnSync("/usr/bin/plutil", ["-lint", plist], { encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  assert.match(readFileSync(plist, "utf8"), /\/opt\/&amp;&lt;x&gt;:\/bin/);
});
