/**
 * the guard's backstop: from the LEG's start, summed in microseconds.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */
import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief, bumpTick,
} from "./conductor-harness.mjs";



test("the guard's backstop runs from the LEG's start, not from the guard's", async () => {
  // `request.deadline_s` is the budget the LEG was given, and the swap in front of it —
  // EM stop, RAM settle, ED load — is ~35 s of measured wall the leg never spent
  // (`docs/results.tsv` `swap_total_s`: 32.6-38.6 s). Off
  // the guard's own t0 the backstop lands BEFORE the deadline the leg is still working to
  // and cuts a healthy review off the front, which is the promise the record's deadline
  // field exists to keep.
  const id = requestId((await pibar(["ask", "--deadline", "4"])).stdout);
  const record = readState(id);
  record.phase = "running";
  // NESTED, because the record is: `state.py get sd.started_at` digs `sd` then
  // `started_at`, so a flat "sd.started_at" key here is a field the guard cannot see.
  record.sd = { ...(record.sd || {}), started_at: String(Math.floor(Date.now() / 1000) + 4) };
  writeState(id, record);
  // A live holder with an expired lease turns every guard poll into a port probe —
  // the observation clock. The engine answers `ready` here (the suite's beforeEach
  // serves EM and this case spawns no `run` to stop it) — like `down`, it falls to
  // the non-loading branch, which keeps the wedge branch at its 180 s grace, far
  // outside this window.
  const stateFile = join(home, "state", `${id}.json`);
  const lease = spawnSync(PY, [STATE_PY, "lease", stateFile, `run/${process.pid}`, "0"], { encoding: "utf8" });
  assert.equal(lease.status, 0, lease.stderr);

  const guard = spawnPibar(["guard", id], { env: { PIBAR_GRACE_S: "2", PIBAR_GUARD_POLL_S: "1" } });
  // Backstop = 4 (the leg's own) + 2 (the grace) = 6 s FROM THE LEG START, i.e. t0+10.
  // From the guard's start it would fire at t0+6. The wait is seven probes, not a
  // sleep: probes begin within a second of the guard's start (the lease expires at
  // the take), and seven 1 s poll sleeps floor the window at seven seconds — past
  // the defect's six, well before the correct guard's ten. (SU7: this replaces a
  // bare 7.5 s sleep that proved the same absence by sitting still.)
  const probes = () => callsText().split("\n").filter((l) => l.startsWith("cmd=status port=")).length;
  const n0 = probes();
  await waitFor("the guard to probe the port while it watches the leg", () => probes() >= n0 + 7, 15000);
  assert.equal(readState(id).phase, "running",
    `the guard took over a leg still inside its own deadline plus grace\n${readLog(id)}`);

  await waitFor("the guard to take over once the LEG's budget is spent",
    () => readState(id).phase !== "running", 15000);
  await waitFor("the guard to exit", () => guard.exitCode !== null, 15000);
  assert.match(readLog(id), /guard: deadline \(6 s from the leg start\) reached/);
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
});

test("the backstop is a sum of fractions, in microseconds, off the snapshot's own clock", async () => {
  // SU7: `deadline=$((req_dl + GRACE_S))` was integer bash, so 1 s was the finest window
  // the guard tests could express — which is what pinned the 7.5 s absence wait above.
  // The bound now travels in microseconds and the snapshot carries its own fractional
  // clock, so the window is expressed as what it is: a fraction of a second. A fractional
  // `request.deadline_s` rides the same seam: the request's field, not the env's, is the
  // budget the GUARD reads, decimal or not.
  const id = requestId((await pibar(["ask"])).stdout);
  const record = readState(id);
  record.phase = "running";
  record.request = { ...(record.request || {}), deadline_s: "1.5" };
  record.sd = { ...(record.sd || {}), started_at: String(Date.now() / 1000 + 0.2) };
  writeState(id, record);

  const guard = spawnPibar(["guard", id], {
    env: { PIBAR_GRACE_S: "0.3", PIBAR_GUARD_POLL_S: "0.05" },
  });
  await waitFor("the guard to take over on the fractional backstop",
    () => readState(id).phase !== "running", 10000);
  await waitFor("the guard to exit", () => guard.exitCode !== null, 10000);
  // 1.5 + 0.3 = 1.8 FROM THE LEG START — and the display string keeps the decimal: an
  // integer printf would have said "2 s" and hidden the seam this test exists for.
  assert.match(readLog(id), /guard: deadline \(1\.8 s from the leg start\) reached/);
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
  if (guard.exitCode === null) guard.kill("SIGKILL");
});
