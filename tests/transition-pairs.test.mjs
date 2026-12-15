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

// ---------------------------------------------------------------- clause 2: row 1

test("row 1: the swap's ctl verbs are pinned line for line, and so is the phase walk", async () => {
  // THE regression pin of the transition derivation. Everything else in this commit is a branch, and a branch is
  // only safe while the path it did not take is byte-identical to the path it replaced: stop
  // EM, load ED on the SAME port, run the leg, stop ED, bring EM back — four verbs, one port,
  // the two models in the right order. A future edit that "just reorders" one of them stops a
  // live engine in the wrong order, and the only thing between that and this file is this
  // array. Captured from the conductor suite's happy path and restated here in full.
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart",
               "the default pair no longer derives the swap this pin is about");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);

  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${ED_REMOTE}`,
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the row-1 swap changed its verbs — that is a live engine moved in a different order");

  // The phases are the same sequence seen from the record: the verbs say what the box got and
  // the history says what the conductor believed at the time, and the two disagreeing is the
  // failure the exit rule was written for.
  assert.deepEqual(readState(id).history.map((h) => h.phase),
    ["em_stopped", "ed_loading", "ed_ready", "running", "ed_stopped", "em_starting", "done"]);
  assert.equal(served(emPort), EM, "the box ends on the main leg");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});

// ---------------------------------------------------------------- clause 1: zero verbs

test("a `none` leg issues no verb of any kind and leaves EM exactly where it was", async () => {
  // The seam is the whole of this case: `localhost` and `127.0.0.1` are one socket and two
  // spellings, and the seam says which one names this box. With `localhost` out of the seam,
  // the pair is EM here / ED on another box, and the obligation is to touch nothing local.
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "none");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  assert.deepEqual(ctlCalls(), [], "a `none` leg issued an engine verb against the box");
  assert.equal(served(emPort), EM, "the main leg moved on a leg that runs on another box");
  assert.equal(state.engine.ed.model, ED_REMOTE, "ED's id is not what ED's triple answered");
  assert.match(log, /ACCEPT  leg=EM .*untouched \(`none` leg/);
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

// ---------------------------------------------------------------- a stop leg

test("a `stop` leg stops EM, runs on ED's own triple, and restores EM — verb for verb", async () => {
  // The transition that replaces unload: EM stops clean (the restart path's first
  // verb), ED answers on its own socket (its owner started it; pibar starts nothing), the
  // leg runs against ED's RECORDED triple, and the exit rule brings EM back.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "stop");
  assert.equal(base.engine.ed.port, edLocalPort, "the leg did not record ED's declared port");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  // THE CLAUSE, asserted on the ctl's call log: the same EM stop verb the restart path drives
  // (one stop), the EM restore on the exit rule (one up), and NO verb at all against ED's port.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "a stop leg issued a verb the transition does not own — or missed its EM restore");
  assert.equal(served(emPort), EM, "the main leg is not back after the exit rule");
  assert.equal(state.engine.ed.model, ED_LOCAL, "ED's id is not the id ED's own triple served");
  assert.equal(state.engine.ed.resolved_from, "/v1/models");
  assert.deepEqual(state.history.map((h) => h.phase),
    ["em_stopped", "ed_ready", "running", "em_starting", "done"],
    "the stop leg's phase walk — the same shape the restart leg walks, minus the reload");
  assert.equal(state.phase, "done");
  assert.match(log, /RESUME  pi --session sess-parent-1/);
});

test("the drain wait stands before the stop leg's EM stop, and changes no verb (C10)", async () => {
  // The same knob as the conductor suite's case, on the `stop` transition's seam: SM dead,
  // the engine idle while the background writer flushes, then the SIGINT — and the leg's
  // verbs byte-identical to the pin above.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const ran = await pibar(["run", id], { env: { PIBAR_STOP_DRAIN_S: "1" } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const drain = log.indexOf("drain wait 1s");
  assert.ok(drain >= 0, "the drain wait is logged on the stop leg");
  const firstExec = log.indexOf("exec:", drain);
  assert.ok(firstExec > drain, "a verb follows the drain wait");
  assert.match(log.slice(firstExec, log.indexOf("\n", firstExec)), /exec:.*\bstop\b/,
    "the first verb after the drain wait is the EM stop");
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the wait changed the stop leg's verbs");
});

test("a `stop` leg refuses a busy EM at `ask`, before the box gates let anything through", async () => {
  // The box gate exists to protect the engine stop; a leg that stops EM under a mid-turn
  // clamps the same stop the restart leg refuses. Nothing is stopped, nothing is composed.
  // The ask carries the session's declaration, so the busy turn gets the WAIT — and
  // a turn that never ends refuses at the bound, the refusal naming it.
  writeFileSync(join(stateDir, `busy-${emPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL],
    { env: { PIBAR_BUSY_WAIT_S: "1" } });
  assert.equal(asked.status, 4, `a busy EM was accepted: ${asked.stdout}${asked.stderr}`);
  assert.match(readLog(requestId(asked.stdout)), /did not end within 1s/);
  assert.deepEqual(ctlCalls(), [], "a refused stop asked the box for a verb");
  assert.deepEqual(recorded(), [], "a refused stop wrote a state file");
});

test("a `stop` leg whose ED is dead at run is refused before EM is stopped", async () => {
  // The leg gates are asked AGAIN at run — a port changes hands between `ask` and `run` —
  // and the check happens BEFORE the first verb: a leg against a dead ED never costs the box
  // a stopped EM.
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  writeFileSync(join(stateDir, String(edLocalPort)), "");

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1, "a leg against a dead ED stopped EM anyway");
  const log = readLog(id);
  assert.match(log, /LEG-GATE FAIL  no door answers with an id on 127\.0\.0\.1:/);
  assert.deepEqual(ctlCalls(), [], "a dead-ED stop leg issued an engine verb");
  assert.equal(served(emPort), EM, "a refused stop leg stopped EM");
  assert.equal(readState(id).phase, "failed");
});

// ---------------------------------------------------------------- the cold-start contract

// An exclusive engine cannot answer until EM has stopped and freed the box, so a
// gate that precedes the verb would deadlock the very leg it protects. The contract
// books the dead ED anyway — the record names it — and `run` stops EM first, then
// pibar starts ED itself through the declared family's ctl, waits READY_S for the
// recorded id, and stops ED again before EM comes back. pibar starts nothing that is
// not its own to start: a refused key and a foreign id stay refusals, and a
// family with no ctl is refused by name.

test("cold-start: a `stop` leg against a dead ED books the contract — EM stops, pibar cold-starts ED through the family ctl, ED stops, EM comes back", async () => {
  writeFileSync(join(stateDir, String(edLocalPort)), ""); // dead at ask
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a dead-ED stop leg was refused at ask:\n${asked.stdout}${asked.stderr}`);
  const id = requestId(asked.stdout);
  const base = readState(id);
  assert.equal(base.engine.em.transition, "stop");
  assert.equal(base.engine.ed.contract, "cold-start", "the record does not name the contract");
  assert.match(readLog(id), /booking under the cold-start contract/);
  // P1-F1/P1-F3 pins: the ACCEPT line names ED's OWN triple (not the box's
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

