/**
 * The derived pair's verbs — clause 1, clause 2, the `stop` leg — and the cold-start
 * contract. A shard of the transition suite; see transition-harness.mjs.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, writeFileSync, tmpdir, join, resolve,
  REPO, PIBAR, FAKE_BIN, PY, EM, ED_LOCAL, ED_REMOTE,
  emPort, edLocalPort, edRemotePort, edHttpPort, edNowherePort,
  root, stateDir, home, calls, bodyFile, modelsFile, enginesFile,
  resetHome, env, pibar, run, requestId, STATE_PY, readState, readLog, recorded,
  callsText, ctlCalls, served, serve, waitFor, editTransition,
} from "./transition-harness.mjs";

test("cold-start: a `stop` leg against a dead ED books the contract — EM stops, pibar cold-starts ED through the family ctl, ED stops, EM comes back", async () => {
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a dead-ED stop leg was refused at ask:\n${asked.stdout}${asked.stderr}`);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "stop");
  assert.equal(base.engine.ed.contract, "cold-start", "the record does not name the contract");
  assert.match(readLog(id), /booking under the cold-start contract/);
  // The cold-start pins: the ACCEPT line names ED's OWN triple (not the box's
  // socket), and the plan names the cold-start — not "wait for the owner".
  assert.match(readLog(id), new RegExp(`ACCEPT  leg=ED .*port=${edLocalPort}`),
    "the contract ACCEPT line printed the box's socket, not ED's triple");
  assert.match(readLog(id), /pibar cold-starts it through the family's ctl/,
    "the plan line still says owner-starts for the contract leg");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);

  // THE CLAUSE, on the ctl's call log: the EM verbs and the ED verbs in order — the
  // family's OWN ctl on ED's OWN port, MODEL pinned on argv, and never a box verb against
  // ED's port. The exit rule's stop_cold_ed runs on the happy path too: the second
  // `stop` on the free port is the ctl's own no-op, pinned here so a future "optimization"
  // that skips it is a delta, not a silence.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the cold-start leg issued a verb the transition does not own — or missed the ED stop / EM restore");
  const state = readState(id);
  assert.equal(state.engine.ed.model, ED_LOCAL, "ED's id is not the id ED's own triple served");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.deepEqual(state.history.map((h) => h.phase),
    ["em_stopped", "ed_loading", "ed_ready", "running", "ed_stopped", "em_starting", "done"],
    "the cold-start leg's phase walk — the restart leg's walk, with ED's own ctl on ED's own port");
  assert.equal(state.phase, "done");
  assert.equal(served(emPort), EM, "EM is not back after the leg");
});
test("a `stop` leg whose settle answers below the RAM floor warns and cold-starts ED anyway — the floor observes, it does not gate", async () => {
  // The stop leg's floor check lives in the cold-start branch: the settle is taken, the floor
  // is an OBSERVATION on it (ruling 20), and a low settle warns and PROCEEDS — ED is
  // cold-started through the family's ctl exactly as at a healthy floor. The old refuse
  // aborted here with no `up` verb; this pins the warn-and-proceed on the second path.
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask → cold-start contract
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a dead-ED stop leg was refused at ask:\n${asked.stdout}${asked.stderr}`);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  const ran = await pibar(["run", id], { env: { PIBAR_RAM_FLOOR_GB: "4096" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);

  // The observation is logged, and the swap proceeds: the ED load is issued despite the floor.
  assert.match(log, /RAM settled at .* GB reclaimable/);
  assert.match(log, /RAM floor: .* below the 4096 GB floor — proceeding/);
  assert.ok(ctlCalls().includes(`cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`),
    "the floor warned but did not refuse — ED was cold-started through the family's ctl");
  assert.equal(readState(id).phase, "done");
  assert.equal(served(emPort), EM, "the box ends on the main leg, EM restored by the exit rule");
});
test("cold-start: the wait expires — ED never answers, the leg fails, and the exit rule stops the ED and restores EM", async () => {
  writeFileSync(join(stateDir, String(edLocalPort)), "");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  // FAKE_UP_NO_SERVE: the ctl answers and the port stays dead — the expiry the READY_S
  // wait exists for, where `up` succeeded and the engine never came up.
  const ran = await pibar(["run", id], { env: { FAKE_UP_NO_SERVE: "1" } });
  assert.equal(ran.status, 1, `an expired cold-start wait was not a failed leg:\n${readLog(id)}`);
  assert.match(readLog(id), /cold-start wait expired/);
  // The exit rule runs on EVERY exit path: EM was stopped for this leg, so it comes
  // back — and the ED pibar started is stopped first, or the box holds a half-load.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the expiry path did not stop the ED it started, or did not restore EM");
  assert.equal(served(emPort), EM, "EM is not back after the expiry");
  assert.equal(readState(id).phase, "failed");
});
test("cold-start: a REFUSED ED at ask is still a refusal — the contract is for the unanswered, not the not-ours", async () => {
  // The rule's boundary of the new branch: a 401 says something IS there and its key is
  // not ours. Booking THAT under a contract would wait forever on an engine pibar
  // has no business waiting for — and the refusal it replaces stood the box down.
  writeFileSync(join(stateDir, `foreign-key-${edLocalPort}`), "x");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 1, `a refused ED was booked:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /refuses our credential/);
  assert.match(asked.stdout, /LEG-GATE FAIL/);
  assert.deepEqual(recorded(), [], "a refused stop booked a state file");
  assert.deepEqual(ctlCalls(), [], "a refused stop asked the box for a verb");
});
test("cold-start: a port that turns REFUSED during the cold-start wait ends the wait on a refusal — the log names the verdict, EM is restored", async () => {
  // The rule's distinction inside the wait: pibar starts THE WRONG engine (or a foreign one
  // lands on the recorded port), and the port 401s. The wait must end saying "refused",
  // not "never answered" — a refusal is not an empty port, and the two send the operator
  // to different fixes. The gate freeze makes the moment deterministic: the foreign key
  // arms while `up` is frozen, after the run-time gate has read the port dead.
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask → contract
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  const gate = join(root, "ed-up-gate");
  const running = pibar(["run", id], { env: { FAKE_UP_GATE: gate } });
  await waitFor(() => callsText().includes(`cmd=up port=${edLocalPort}`), 8000);
  writeFileSync(join(stateDir, `foreign-key-${edLocalPort}`), "x"); // the wrong engine answers
  writeFileSync(gate, "open");
  const ran = await running;
  assert.equal(ran.status, 1, `a refused-during-wait leg was not failed:\n${readLog(id)}`);
  const log = readLog(id);
  assert.match(log, /refuses our key/, "the refusal was not named in the exit line");
  assert.doesNotMatch(log, /cold-start wait expired/, "a refusal was logged as an expired wait");
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the refusal path did not stop the ED it started, or did not restore EM");
  assert.equal(served(emPort), EM, "EM is not back after the refusal");
  assert.equal(readState(id).phase, "failed");
});
test("cold-start follow-on: the wait reads the LOADED row — a flagged list whose first row is a candidate still resolves the leg", async () => {
  // The mlx-vlm ED trial, end to end: the engine answers in the shape that lists
  // every cache candidate beside a loaded:true row. Without the loaded-row read, the
  // wait passes on rows[0] (the candidate), the lenient leg-side re-check
  // waves the candidate through, and the RECORD pins a row the engine does not
  // serve — the engine.ed.model assertion below is the net that catches it; with
  // the read, the wait resolves on the served row and the record pins it. The gate
  // freeze arms the shapes while `up` is frozen, before the wait's first poll.
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask → contract
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.ed.contract, "cold-start");

  const gate = join(root, "ed-up-gate");
  const running = pibar(["run", id], { env: { FAKE_UP_GATE: gate } });
  await waitFor(() => callsText().includes(`cmd=up port=${edLocalPort}`), 8000);
  // The shape the REAL mlx-vlm answers with: no status door at all (no-status), so
  // the floor is the only door, and the floor's list carries a candidate in rows[0]
  // beside the loaded served row the ctl just wrote.
  writeFileSync(join(stateDir, `no-status-${edLocalPort}`), "x");
  writeFileSync(join(stateDir, `flagged-${edLocalPort}`), "x");
  writeFileSync(gate, "open");
  const ran = await running;
  assert.equal(ran.status, 0, `the leg failed on the flagged shape:\n${readLog(id)}`);
  assert.equal(readState(id).engine.ed.model, ED_LOCAL,
    "the record pinned a row the engine does not serve");
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${edLocalPort} MODEL=${ED_LOCAL}`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=stop port=${edLocalPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the flagged leg issued a verb the transition does not own");
  assert.equal(readState(id).phase, "done");
});
test("cold-start: an ED whose family carries no ctl verbs is refused by name at ask — tier 0, before any booking", async () => {
  // Tier 0 is HTTP-only — no ctl verbs to spend. The refusal names the tier and the
  // missing verbs, writes no record, and asks no ctl. "Any tier engine as ED" does not
  // mean a tier that ships nothing to start with. Since the step-up the row is synthetic:
  // OMLX stepped up, and the fixture's tier-0 arm (Splash2) is remote — a remote ED
  // derives `none` before this gate, so only a declared row can reach it.
  const asked = await pibar(["ask", "--ed-provider", "HttpOnly27B", "--ed-model", "httponly-27b-dead"]);
  assert.equal(asked.status, 1, `a tier-0 ED was booked:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /LEG-GATE FAIL/);
  assert.match(asked.stdout, /declares tier 0 — no ctl verbs to cold-start with/);
  assert.deepEqual(recorded(), [], "a refused cold-start wrote a state file");
  assert.deepEqual(ctlCalls(), [], "a refused cold-start asked the box for a verb");
});
test("cold-start: a tier-1 family with no ctl on the box is refused by name — the ctl's absence, not the tier", async () => {
  // The other half of the booking question: the declaration says tier 1, but $CTL has
  // no twin for the family. The refusal names the family and the path that is missing.
  const asked = await pibar(["ask", "--ed-provider", "Local57B", "--ed-model", "nowhere-57b-dead"]);
  assert.equal(asked.status, 1, `a family with no ctl was booked:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /declares family nowhere, but no ctl at/);
  assert.deepEqual(recorded(), [], "a refused cold-start wrote a state file");
  assert.deepEqual(ctlCalls(), [], "a refused cold-start asked the box for a verb");
});
