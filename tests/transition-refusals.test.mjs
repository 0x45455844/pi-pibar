/**
 * SU3 (a refusal is not an empty port) and the record-shaped refusals: no transition,
 * an unknown one, a busy ED, and the derivation itself. A shard of the transition suite;
 * see transition-harness.mjs.
 */
import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, writeFileSync, tmpdir, join, resolve,
  REPO, PIBAR, FAKE_BIN, PY, EM, ED_LOCAL, ED_REMOTE,
  emPort, edLocalPort, edRemotePort, edOmlxPort, edNowherePort,
  root, stateDir, home, calls, bodyFile, modelsFile, enginesFile,
  resetHome, env, pibar, run, requestId, STATE_PY, readState, readLog, recorded,
  callsText, ctlCalls, served, serve, waitFor, editTransition,
} from "./transition-harness.mjs";

// ------------------------------------------------- SU3: a refusal is not an empty port

// THE HARM THIS WHOLE ROW IS ABOUT, pinned at the one moment it can still be prevented.
// `ask` checked the port; between then and `run` the box got a server nobody here started —
// one started by hand, or one launched before its key file existed. It ANSWERS, and it
// answers `401`. Read as "nobody home", that is a pre-flight that passes and a `stop` that
// drops the operator's own engine; read as `refused`, it is a conductor that stands down and
// issues nothing. `foreign-key-<port>` is the fake's knob for it: every route 401s whatever
// bearer arrives, while the port keeps serving its id.
test("SU3: a port that turns foreign between `ask` and `run` sees NO `stop` and NO `up`", async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart");
  // The hand-started engine lands after the pre-flight ran, which is the whole point of
  // asking again before the first verb.
  writeFileSync(join(stateDir, `foreign-key-${emPort}`), "x");

  const ran = await pibar(["run", id]);
  assert.notEqual(ran.status, 0, "a swap ran against a port that refused our key");
  const log = readLog(id);
  assert.match(log, /verdict=refused/, `the stand-down did not name its verdict:\n${log}`);
  assert.match(log, /refuses our API key/, `the stand-down did not say WHY:\n${log}`);
  // THE GATE, in one assertion: neither of the two verbs that drop the resident weights ran,
  // and neither did the restore's `up` — the exit rule met the same refusal and stood down too.
  assert.deepEqual(ctlCalls(), [],
    `a refused port was switched anyway: ${ctlCalls().join(" | ")}`);
  assert.equal(served(emPort), EM, "the stranger's engine stopped serving");
});

test("SU3: `ask` refuses a port that will not answer our key, before it plans a swap", async () => {
  // The same verdict at the gate that runs before ANY verb: the box pre-flight used to read
  // a 401 as "no engine answers", which is both the wrong diagnosis and the wrong advice —
  // it printed `start it first: … up`, the verb that would have dropped the engine that had
  // just said no.
  writeFileSync(join(stateDir, `foreign-key-${emPort}`), "x");
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 3, `a refused port was planned as a swap:\n${asked.stdout}${asked.stderr}`);
  assert.match(asked.stdout, /PRECHECK FAIL  :\d+ refuses our API key/);
  assert.doesNotMatch(asked.stdout, /nothing to swap away from/,
                      "a refusal was logged as an empty port");
  assert.deepEqual(ctlCalls(), [], "the ask issued an engine verb");
});

test("SU3: an empty port still resolves a start — the two verdicts, and the verbs they differ on", async () => {
  // The pair that makes the contract legible, run against the case above with one fact
  // changed: nothing answers this port, so `stop` drops nothing and the `up` that follows is
  // a START, which is the one thing an `unanswered` read may resolve. If this test ever
  // stands down, the fix for the row above has eaten the swap.
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  writeFileSync(join(stateDir, String(emPort)), ""); // silent, not refusing

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, `an empty port stood the swap down:\n${readLog(id)}`);
  assert.match(ctlCalls()[0] || "", new RegExp(`^cmd=stop port=${emPort}`),
    `the swap did not proceed from an unanswered port: ${ctlCalls().join(" | ")}`);
  assert.ok(ctlCalls().some((c) => c.startsWith(`cmd=up port=${emPort} MODEL=`)),
    `no start ran on a port that answered nothing: ${ctlCalls().join(" | ")}`);
});

test("a manual `pibar restore` on a quiet record still issues no verb", async () => {
  // The exit rule is ONE rule with three paths, and `restore` is the path a human walks at 2 a.m.
  // If it re-derived the transition from the box it would find an engine standing on the main leg
  // and decide a restart was owed — the verb this record forbids.
  const asked = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                            { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = ctlCalls().length;

  const restored = await run(["restore"]);
  assert.equal(restored.status, 0, restored.stdout + restored.stderr);
  assert.equal(ctlCalls().length, before, "`pibar restore` issued a verb on a `none` record");
  assert.equal(served(emPort), EM);
});

// ---------------------------------------------------------------- the two safety nets

// `run` and the EXIT RULE answer the same unknown field with opposite verbs, and the pair is the
// design: `run` will not guess which MACHINE a leg is on, and the exit rule will not refuse to
// ACT, because a rule that stands there holding its hands is the one that leaves this box with
// no engine (Decided 9). Two records a hand can write — no field, a field this file has never
// heard of — and each net gets its own case so a regression in either one fails something.

test("a record with no transition is refused at `run`, before a single engine verb", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.transition, "restart");
  editTransition(id, null);

  const ran = await pibar(["run", id]);
  assert.notEqual(ran.status, 0, "`run` guessed at a record that named no transition");
  const log = readLog(id);
  assert.match(log, /REFUSED  the record names no transition/);
  assert.match(log, /guessing here is the/);
  assert.equal(ctlCalls().length, 0, "a refused record still issued an engine verb");
  assert.equal(served(emPort), EM, "a refused record moved the main leg");
  // The exit rule still ran on the way out, and its answer is the OPPOSITE verb on the same
  // empty field: it acts. It costs nothing here because EM stands on the main leg already.
  assert.match(log, /the record names no transition — the box path/);
  assert.equal(ctlCalls().length, 0, "the fallback issued a verb over an EM that was already up");
  assert.equal(readState(id).phase, "failed");
});

test("a finished record with no transition takes the box path at the exit rule, and issues no verb", async () => {
  // The 2 a.m. shape: a record from before PM1.c, the leg long finished, and a human typing
  // `pibar restore` against it. The fallback is the CHEAPEST path when the box is already right
  // — `restart` proves EM is standing with reads and issues nothing.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  editTransition(id, "");
  const before = ctlCalls().length;

  const restored = await run(["restore"]);
  assert.equal(restored.status, 0, restored.stdout + restored.stderr);
  assert.match(readLog(id), /the record names no transition — the box path/);
  assert.equal(ctlCalls().length, before, "the fallback issued an engine verb over an EM already up");
  assert.equal(served(emPort), EM, "the fallback moved the main leg");
  assert.equal(readState(id).phase, "done", "a manual restore rewrote a terminal record");
});

test("a record naming a transition this file does not know refuses, and touches nothing", async () => {
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  editTransition(id, "teleport");
  const before = ctlCalls().length;

  const restored = await run(["restore"]);
  assert.notEqual(restored.status, 0, "an unknown transition was accepted");
  const log = readLog(id);
  assert.match(log, /EM IS NOT RESTORED: the record names a transition this file does not know \(teleport\)/);
  assert.match(log, /pibar knows restart, stop and none, and it will not guess with an engine/);
  assert.equal(ctlCalls().length, before, "an unknown transition still issued an engine verb");
  assert.equal(served(emPort), EM, "an unknown transition moved the main leg");
});

// ---------------------------------------------------------------- the leg gate

test("a busy ED is a logged wait, not a refusal — and still no engine verb at `ask`", async () => {
  // The asymmetry SU3 states: `admission.waiting`/`scheduler.queued` are requests that are
  // WAITING, so a leg aimed at a busy ED queues and answers later — slower, which is what a
  // shared engine is for. The row above pins the opposite verdict for a busy EM, where the
  // verb is `stop` and a mid-turn session is dropped rather than made to wait. What this
  // case keeps is the half that never changes: `ask` issues no engine verb at all.
  writeFileSync(join(stateDir, `busy-${edLocalPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a busy ED was refused: ${asked.stdout}${asked.stderr}`);
  const log = readLog(requestId(asked.stdout));
  assert.match(log, new RegExp(`LEG-GATE  127\\.0\\.0\\.1:${edLocalPort} is mid-turn`));
  // The wording the leg's own log carries, merged from the quirks case this replaces: a
  // busy ED is a queue, and the log says so in those words.
  assert.match(log, /queues behind it/);
  assert.deepEqual(ctlCalls(), []);
});

// ---------------------------------------------------------------- the derivation

const legPy = (args, extra = {}) => spawnSync(PY, [join(REPO, "lib", "leg.py"), ...args,
                                                   "--file", modelsFile],
                                              { encoding: "utf8", env: { ...process.env, ...extra } });
const fields = (out) => Object.fromEntries(out.trim().split("\n")
  .filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")),
                                                       line.slice(line.indexOf("=") + 1)]));

test("the derivation: one socket is `restart`, a local second socket is `stop`, a non-local host is `none`", () => {
  const restart = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Splash"]);
  assert.equal(restart.status, 0, restart.stderr);
  assert.equal(fields(restart.stdout).transition, "restart");

  // The pair `stop` exists for: EM on the main engine, ED on a second socket of the same
  // host. DERIVED from the declarations and the seam — no fact travels in as a flag.
  const stop = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Local27B"]);
  assert.equal(stop.status, 0, stop.stderr);
  assert.equal(fields(stop.stdout).transition, "stop");
  assert.match(fields(stop.stdout).reason, /`stop`/);

  // VERBATIM hosts: `localhost` is in the DEFAULT seam, so the pair is `stop` (same host
  // string, different port); take it out of the seam and the same declaration is `none`.
  const local = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Remote27B"]);
  assert.equal(local.status, 0, local.stderr);
  assert.equal(fields(local.stdout).transition, "stop");
  const remote = legPy(["transition", "--em-provider", "Splash", "--ed-provider", "Remote27B"],
                       { PIBAR_LOCAL_HOSTS: "127.0.0.1" });
  assert.equal(remote.status, 0, remote.stderr);
  assert.equal(fields(remote.stdout).transition, "none");

  // EM declared on a box pibar drives no engine: refused naming `stop`, before any verb.
  const noStop = legPy(["transition", "--em-provider", "Remote27B", "--ed-provider", "Local27B"],
                       { PIBAR_LOCAL_HOSTS: "127.0.0.1" });
  assert.equal(noStop.status, 10);
  assert.match(noStop.stderr, /no-stop/);
  assert.match(noStop.stderr, /`stop`/);
});
