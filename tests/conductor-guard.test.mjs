/**
 * one swap in flight, the guard's wedges and grace, and the invariants state.py refuses to break.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */
import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile, tick,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief, bumpTick,
} from "./conductor-harness.mjs";

// ------------------------------------------------- one swap in flight, enforced

test("a second ask is refused while a swap is in flight or left stalled", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const again = await pibar(["ask"]);
  assert.equal(again.status, 7, again.stdout);
  assert.match(again.stdout, /a swap is already in flight/);
  assert.match(again.stdout, new RegExp(id));
  assert.match(again.stdout, /pibar doctor --fix/);

  // A dry run stays available while a swap is in flight, and the exemption is narrow: it takes
  // no lease and submits no job, so it cannot put a second conductor on the engine. It is not
  // exempt from `hold`, which refuses it like every other verb — it runs the gate and writes.
  const dry = await pibar(["ask", "--dry-run"]);
  assert.equal(dry.status, 0, dry.stderr);
  // The preview line is what the user reads to plan the resume: one session id, not
  // the same id twice from a `${x:+…}${x:-…}` pair.
  assert.match(dry.stdout, /RESUME  pi --session sess-parent-1 /);
});

// The preview is the operator's escape hatch, and `pi --continue` opens the most recent
// session FOR THE CURRENT DIRECTORY (docs/sessions.md). A preview naming `--repo` — the
// repo under review, the normal case — sends them to some other session's history while
// the SM's own sits unresumed. It names the cwd of the session that dies instead.
test("the ask preview names the SM's cwd, not the repo under review", async () => {
  const smCwd = join(root, `sm-cwd-${tick}`);
  mkdirSync(smCwd, { recursive: true });
  const dry = await pibar(["ask", "--dry-run", "--repo", REPO], { cwd: smCwd });
  assert.equal(dry.status, 0, dry.stderr);
  // The shell's `$PWD` is the physical path; on macOS the tmpdir arrives through the
  // `/var` -> `/private/var` symlink, so compare against the resolved path.
  const named = (dry.stdout.match(/RESUME  pi --session \S+.*# cwd=(\S+)/) ?? [])[1];
  assert.equal(named, realpathSync(smCwd), `preview must name the SM cwd, not ${REPO}\n${dry.stdout}`);
});

test("a conductor whose lease is taken mid-flight stops touching the engine", async () => {
  const gate = join(root, `gate-stolen-${tick}`);
  rmSync(gate, { force: true });
  const id = requestId((await pibar(["ask"])).stdout);
  const run = spawnPibar(["run", id], { env: { FAKE_UP_GATE: gate, PIBAR_LEASE_S: "60" } });
  await waitFor("the run to be blocked in `up`", () => served() === "" && verbs().includes("up"));

  // What a guard takeover does to the state file, done by hand so the case is
  // about the CONDUCTOR's side of the race and not about the guard's polling.
  const stateFile = join(home, "state", `${id}.json`);
  const stolen = spawnSync(process.env.PY || "python3",
    [join(REPO, "lib", "state.py"), "lease", stateFile, "guard/999999", "60", "--force"],
    { encoding: "utf8" });
  assert.equal(stolen.status, 0, stolen.stderr);
  writeFileSync(gate, "open");
  await waitFor("the conductor to exit", () => run.exitCode !== null, 20000);

  const log = readLog(id);
  assert.match(log, /lease held by guard\/999999 — standing down/);
  assert.match(log, /lease belongs to guard\/999999 — standing down, not touching engines/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), ["stop", "up"],
    "after the lease is gone the conductor must not stop the engine the guard restored");
  assert.notEqual(readState(id).phase, "done", "a stolen swap does not get to record itself as finished");
  rmSync(gate, { force: true });
});

test("a live conductor frozen with no load in progress is a wedge, and the grace is the one it declared", async () => {
  const gate = join(root, `gate-wedge-${tick}`);
  rmSync(gate, { force: true });
  const id = requestId((await pibar(["ask"])).stdout);
  const guard = spawnPibar(["guard", id], {
    env: { PIBAR_LEASE_S: "2", PIBAR_WEDGE_S: "30", PIBAR_STARTUP_S: "30", PIBAR_GRACE_S: "120" },
  });
  // Frozen inside `up` with the port refusing to say `loading`: pid alive, lease
  // expired, nothing coming up. The guard's own knob is 30 s; the conductor declares
  // 3, and the takeover must follow the declaration.
  const run = spawnPibar(["run", id], {
    env: { FAKE_UP_GATE: gate, FAKE_NO_LOADING_MARK: "1", PIBAR_LEASE_S: "2", PIBAR_UNATTENDED_S: "3" },
  });

  await waitFor("the guard to start the grace clock",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("wedged, grace 3s"), 20000);
  const early = readLog(id);
  assert.match(early, /engine says 'down'/, "the guard consulted the launcher, not just the clock");
  assert.ok(!early.includes("guard: takeover"), "an expired lease alone must not put a second writer on the engine");

  await waitFor("the guard to take over after the grace",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("held no lease for 3s"), 20000);
  await waitFor("the guard to finish the exit rule", () => phaseIs(id, "failed"), 30000);
  assert.equal(served(), EM, "the box ends on the main leg even when the conductor was only slow");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
  writeFileSync(gate, "open");
  if (run.exitCode === null) run.kill("SIGKILL");
  if (guard.exitCode === null) guard.kill("SIGKILL");
  rmSync(gate, { force: true });
});

test("a load in progress is evidence, not a wedge: the guard holds off while the engine says loading", async () => {
  const gate = join(root, `gate-loading-${tick}`);
  rmSync(gate, { force: true });
  const id = requestId((await pibar(["ask"])).stdout);
  // Same lease, same grace as the wedge case — the only difference is what the
  // launcher says about the port. Without the evidence rule the guard takes over
  // about 4 s in, mid-load, and puts a second `up` on the port.
  const guard = spawnPibar(["guard", id], {
    env: { PIBAR_WEDGE_S: "2", PIBAR_STARTUP_S: "30", PIBAR_GRACE_S: "120", PIBAR_GUARD_POLL_S: "1" },
  });
  const run = spawnPibar(["run", id], {
    env: { FAKE_UP_GATE: gate, PIBAR_LEASE_S: "2", PIBAR_UNATTENDED_S: "2" },
  });

  await waitFor("the guard to see the load",
    () => readFileSync(join(home, "log", `${id}.log`), "utf8").includes("engine is LOADING"), 20000);
  // The wait is an observation, not a sleep: every guard poll that finds the lease
  // expired probes the port, and every fake-ctl invocation lands a line in FAKE_CALLS.
  // Each poll also sleeps PIBAR_GUARD_POLL_S, so four more probes put a FLOOR of four
  // seconds on the window — the sleep term alone guarantees it, rate-independent, and
  // overhead only adds. The wedge grace is two seconds, so a guard without the evidence
  // rule would have taken over inside the floor at any poll speed. (this replaces
  // a bare 3.5 s sleep that proved the same absence by sitting still.)
  const probes = () => callsText().split("\n").filter((l) => l.startsWith("cmd=status port=")).length;
  const n0 = probes();
  await waitFor("the guard to keep probing the loading port", () => probes() >= n0 + 4, 15000);
  const mid = readLog(id);
  assert.ok(!mid.includes("guard: takeover"), "a loading engine must not be called wedged");
  assert.ok(!mid.includes("wedged, grace"), "the grace clock must not run while the engine is loading");

  writeFileSync(gate, "open");
  await waitFor("the swap to finish", () => phaseIs(id, "done"), 30000);
  await waitFor("the guard to stand down", () => guard.exitCode !== null, 20000);
  assert.equal(run.exitCode, 0);
  assert.equal(served(), EM);
  assert.match(readLog(id), /guard: phase=done is terminal, the exit rule already ran — standing down/);
  if (run.exitCode === null) run.kill("SIGKILL");
  if (guard.exitCode === null) guard.kill("SIGKILL");
  rmSync(gate, { force: true });
});

test("the resume line never comes out blank, and restore does not rewrite history", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  // A record with NO parent session, which is what an `ask` from a plain shell used to leave
  // behind. Since c2b-ii such a CALL is refused — the handoff's §0 names the session that
  // asked, and the case below pins that refusal — so the shape reaches `run` from an older
  // record or a hand-edited one, and the resume line is `run`'s answer to the RECORD: with no
  // session id it is `pi --continue`, and it never comes out blank.
  const base = join(home, "state", `${id}.json`);
  const rec = JSON.parse(readFileSync(base, "utf8"));
  rec.parent.session_id = "";
  writeFileSync(base, JSON.stringify(rec));
  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(readLog(id), /RESUME  pi --continue/);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --continue/);
  // --continue has no session id to key a msg file on, so it KEEPS the message
  // form — the message rides the line — and no return-message file is written.
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --continue .*delegate.*RESULT/,
    "the --continue form carries the message on the line");
  assert.equal(existsSync(join(home, "state", "return")), false,
    "no session id, no msg file — the warm form is impossible here, and nothing pretends");

  // A finished request is history. `restore` may bring the engine up, but it does
  // not get to relabel a completed swap, add a row to the measurement, or type a
  // second resume line into the pane — round 5 planted exactly that and this case
  // passed, so all three are asserted here, not just the phase.
  const typedBefore = (callsText().match(/send-keys/g) ?? []).length;
  const rows = () => (existsSync(join(home, "timings.tsv"))
    ? readFileSync(join(home, "timings.tsv"), "utf8").split("\n").filter((r) => r.includes(id))
    : []);
  assert.equal(readState(id).phase, "done");
  assert.equal(rows().length, 1, "the swap itself wrote exactly one row");
  assert.match(rows()[0], /\tswap complete/,
    "the row carries the exit reason — it was blank while the row was written before the field");
  assert.equal((await pibar(["restore"])).status, 0);
  assert.equal(readState(id).phase, "done");
  assert.match(readLog(id), /already reads done|already terminal/);
  assert.equal((callsText().match(/send-keys/g) ?? []).length, typedBefore,
    "a restore that restored nothing must not type into the shell again");
  assert.equal(rows().length, 1, "no timing row for an exit rule that changed nothing");
  assert.match(readState(id).result.exit, /^swap complete/, "the record is history");
  assert.match(readLog(id), /already typed at \d+ — showing it, not typing it twice/);
});

test("ask needs the session that is asking, and `--session` is the answer for a script", async () => {
  // §0's `parent_session` is a protocol key and the linter refuses a handoff without it, so
  // the verb that COMPOSES the handoff needs to know who asked. PI_SESSION_ID carries it
  // inside pi; `--session` is the answer when the caller is a script, and the refusal names
  // the key rather than blaming the body — because the body is fine and the record is not.
  const noSession = await pibar(["ask"], { env: { PI_SESSION_ID: "" } });
  assert.equal(noSession.status, 1, `${noSession.stdout}${noSession.stderr}`);
  assert.match(noSession.stdout, /parent_session/);
  assert.deepEqual(readdirSync(join(home, "state")), [],
                   "a handoff with no parent session was written and recorded anyway");

  resetHome();
  const scripted = await pibar(["ask", "--session", "sess-script-1"], { env: { PI_SESSION_ID: "" } });
  assert.equal(scripted.status, 0, `${scripted.stdout}${scripted.stderr}`);
  const id = requestId(scripted.stdout);
  assert.equal(readState(id).parent.session_id, "sess-script-1");
  assert.match(readFileSync(readState(id).request.handoff_file, "utf8"),
               /^parent_session: sess-script-1$/m, "§0 does not name the session that asked");
});

// ------------------------------------------- the invariant the guard leans on

test("no lease always means a terminal phase, and a finished swap gets one exit rule", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const stateFile = join(home, "state", `${id}.json`);
  // A guard that would take over the moment the lease frees: STARTUP_S is what the
  // empty-holder branch waits on, so with it at 1 s this is the worst case.
  const guard = spawnPibar(["guard", id], { env: { PIBAR_STARTUP_S: "1", PIBAR_GUARD_POLL_S: "1" } });
  const run = spawnPibar(["run", id]);

  // Sample the two fields the guard reads, far faster than it can poll. The
  // invariant is "no lease => the request is terminal": the old ordering released
  // the lease a couple of python startups before committing the phase, and a reader
  // in that window saw a free lease on a live request.
  const violations = [];
  let sampling = true;
  const sampler = (async () => {
    let started = false;
    try {
      while (sampling) {
        // Sample the reader the guard uses, not the files behind it: the lease and the
        // phase are different files now, and the invariant is about what ONE snapshot can
        // answer. `state.py snapshot` reads the lease BEFORE the phase, which is what
        // keeps "no lease => terminal" true across the two files.
        const snap = spawnSync(PY, [STATE_PY, "snapshot", stateFile], { encoding: "utf8" }).stdout;
        const fields = snap.replace(/\n$/, "").split("\x1f");
        if (fields.length === 6) {
          const [ph, holder, , , term] = fields;
          if (holder.startsWith("run/")) started = true;
          if (started && term !== "1" && holder === "") violations.push(`${ph} with no lease holder`);
        }
        await new Promise((r) => setTimeout(r, 3));
      }
    } finally { sampling = false; }
  })();

  let code = null, stoodDown = false;
  try {
    await waitFor("the conductor to finish", () => run.exitCode !== null, 30000);
    code = run.exitCode;
    await waitFor("the guard to stand down", () => guard.exitCode !== null, 20000);
    stoodDown = true;
  } finally {
    sampling = false;
    await sampler;
    // A run left alive would keep driving the SHARED fake engine into the next case.
    if (run.exitCode === null) run.kill("SIGKILL");
    if (guard.exitCode === null) guard.kill("SIGKILL");
  }
  assert.equal(code, 0);
  assert.ok(stoodDown);

  assert.deepEqual(violations.slice(0, 3), [],
    `${violations.length} samples caught a free lease on a non-terminal request`);
  const log = readLog(id);
  assert.match(log, /guard: phase=done is terminal, the exit rule already ran — standing down/);
  assert.doesNotMatch(log, /guard: takeover/);
  // `ask` previews the line in the same log, so count the ones the two processes emit.
  assert.equal((log.match(/\[run\]  RESUME  pi --session/g) ?? []).length, 1);
  assert.equal((log.match(/\[guard\]  RESUME/g) ?? []).length, 0,
    "the resume line is typed once — twice would concatenate into one broken command");
  const rows = (existsSync(join(home, "timings.tsv"))
    ? readFileSync(join(home, "timings.tsv"), "utf8") : "").split("\n").filter((r) => r.includes(id));
  assert.equal(rows.length, 1, `one timing row for $id, got ${rows.length}`);
});

test("the snapshot reads the lease before the facts: the invariant IS the read order", () => {
  // "No lease => terminal" is not a property of the files, it is a property of the ORDER
  // the reader reads them in: the exit rule writes the terminal phase and only then
  // releases, so a reader that found an empty lease must have looked after the release,
  // hence after the phase. Swap the two reads and the invariant is gone while every other
  // case in this file still passes — so the order is pinned directly, not sampled.
  const f = join(home, "state", "read-order.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  const probe = spawnSync(PY, ["-c", `
import sys
sys.dont_write_bytecode = True  # the suite must not leave bytecode in the repo
sys.path.insert(0, sys.argv[1])
import state
seen = []
facts, lease = state.read_facts, state.lease_load
state.read_facts = lambda p: (seen.append("facts"), facts(p))[1]
state.lease_load = lambda p, b: (seen.append("lease"), lease(p, b))[1]
state.view(sys.argv[2])
print(",".join(seen))
`, join(REPO, "lib"), f], { encoding: "utf8" });
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(probe.stdout.trim(), "lease,facts",
    "the lease first, then the phase: the other order answers \"no lease, still running\" " +
    `across the two files (got ${probe.stdout.trim()})`);
});

test("a run that cannot take the lease writes nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const stateFile = join(home, "state", `${id}.json`);
  const held = spawnSync(process.env.PY || "python3",
    [join(REPO, "lib", "state.py"), "lease", stateFile, "doctor/4242", "120"], { encoding: "utf8" });
  assert.equal(held.status, 0, held.stderr);

  const res = await pibar(["run", id]);
  assert.equal(res.status, 7, res.stdout + res.stderr);
  const log = readLog(id);
  assert.match(log, /REFUSED  state\.py: lease is held by doctor\/4242/);
  assert.match(log, /nothing was touched/);
  assert.equal(readState(id).phase, "requested", "the phase is not clobbered before the stand-down");
  // The pre-flight already probed ps/lsof/tmux, so assert on what must NOT appear:
  // no engine verb and no typed command.
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), []);
  assert.doesNotMatch(callsText(), /send-keys/);
});

// ------------------------------------------------ the refusals in state.py
//
// The one-writer-per-byte layout moved the enforcement from "a lock is held while one
// process overwrites the record" to "a writer may write only the fields it owns". Both
// are refusals, so they are pinned in one place: the phase and lease refusals the new
// layout keeps, and the ownership refusal the new layout adds.

const stateField = (f, key) => stateRun(["get", f, key]).stdout.replace(/\n$/, "");

test("state.py refuses to rewrite a terminal phase and to steal a live lease", () => {
  const f = join(home, "state", "unit.json");

  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["phase", f, "done", "--as", "exit"]).status, 0);
  const rewrite = stateRun(["phase", f, "failed", "--as", "exit"]);
  assert.equal(rewrite.status, 4, rewrite.stdout + rewrite.stderr);
  assert.match(rewrite.stderr, /already done/);
  assert.equal(stateField(f, "phase"), "done", "the refusal does not write");
  assert.equal(stateRun(["phase", f, "done", "--as", "exit"]).status, 0,
    "the same terminal phase is idempotent");

  assert.equal(stateRun(["lease", f, "run/111", "120"]).status, 0);
  const steal = stateRun(["lease", f, "guard/222", "120"]);
  assert.equal(steal.status, 3, steal.stdout + steal.stderr);
  assert.equal(stateField(f, "lease.holder"), "run/111", "a refused take writes no lease");
  assert.equal(stateRun(["lease", f, "guard/222", "120", "--force"]).status, 0,
    "a proven takeover still works");
  assert.equal(stateRun(["renew", f, "run/111", "60"]).status, 3,
    "the conductor whose lease was taken cannot renew it back");

  // The snapshot is the single read the guard decides from: all six fields, one call.
  const snap = stateRun(["snapshot", f]);
  assert.equal(snap.status, 0, snap.stderr);
  const fields = snap.stdout.replace(/\n$/, "").split("\x1f");
  assert.equal(fields.length, 6, JSON.stringify(fields));
  assert.deepEqual(fields.slice(0, 2), ["done", "guard/222"]);
  assert.match(fields[2], /^\d+$/, "expires_at is a number, not a blank");
  assert.equal(fields[3], "", "unattended_max_s is empty until the conductor declares it");
  assert.equal(fields[4], "1", "`done` is terminal, and the reader does not keep the enum");
  assert.match(fields[5], /^\d{16}$/, "the read's own clock, integer microseconds");
});

test("one field, one writer: a write names who is writing, and the record refuses the rest", () => {
  // The partition is only real if it REFUSES. `run` writing `run.pid` is the design;
  // `guard` writing `run.pid` is the same overwrite one field later, and the only thing
  // between the two is this check. A field nobody owns is refused for the same reason:
  // a field the record gains has to name its ONE writer here, where a second one would
  // be visible, instead of turning up in a shell script with a swap in flight.
  const f = join(home, "state", "owners.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);

  assert.equal(stateRun(["set", f, "--as", "run", "run.pid=111", "timing.em_stop_s=1.5"]).status, 0);
  assert.equal(stateRun(["set", f, "--as", "guard", "guard.pid=222"]).status, 0);
  assert.equal(stateField(f, "run.pid"), "111");
  assert.equal(stateField(f, "guard.pid"), "222");

  const cross = stateRun(["set", f, "--as", "guard", "run.pid=222"]);
  assert.equal(cross.status, 2, cross.stdout + cross.stderr);
  assert.match(cross.stderr, /belongs to 'run', not 'guard'/);
  assert.equal(JSON.parse(readFileSync(f, "utf8")).run, undefined,
    "the refused write appended nothing — the base is still the only copy on disk");

  // A field nobody owns is still refused. The base is `ask`'s, so a one-shot that could
  // rewrite the parent it was launched from is a fork pointed at nothing.
  const unowned = stateRun(["set", f, "--as", "run", "parent.session_id=forged"]);
  assert.equal(unowned.status, 2, unowned.stderr);
  assert.match(unowned.stderr, /no writer owns parent\.session_id/);

  // `run` owns the RESULT columns because the DELEGATE WRITES THE FILE and `run`
  // writes the RECORD — and the most specific owner still wins inside the subtree, or
  // the fork could overwrite the reason the box exited.
  assert.equal(stateRun(["set", f, "--as", "run", "result.verdict=VERDICT: safe",
    "result.mode=forward", "sd.window=pibar-r-1"]).status, 0);
  const crossed = stateRun(["set", f, "--as", "run", "result.exit=swap complete"]);
  assert.equal(crossed.status, 2, crossed.stderr);
  assert.match(crossed.stderr, /belongs to 'exit', not 'run'/);

  for (const derived of ["pids", "history", "phase", "lease.holder", "result.attempts"]) {
    const r = stateRun(["set", f, "--as", "run", `${derived}=1`]);
    assert.equal(r.status, 2, `${derived}: ${r.stderr}`);
    assert.match(r.stderr, /is derived/, `${derived} is read off the logs, never written`);
  }

  const anonymous = stateRun(["set", f, "run.pid=3"]);
  assert.equal(anonymous.status, 2, anonymous.stderr);
  assert.match(anonymous.stderr, /names its writer/);

  // An owned NAME is one field, not a subtree: `log` is a scalar, and accepting `log.x`
  // would have `set_dotted` replace that scalar with a dict the readers never asked for.
  const child = stateRun(["set", f, "--as", "run", "log.x=1"]);
  assert.equal(child.status, 2, child.stderr);
  assert.match(child.stderr, /no writer owns log\.x/);

  // The restore bound is the exit rule's to spend: a `run` or `guard` that spent an
  // attempt by mistake would silently shorten how many times the box may be recovered.
  assert.equal(stateRun(["attempt", f, "--as", "run"]).status, 2, "run may not spend it");
  assert.equal(stateRun(["attempt", f, "--as", "guard"]).status, 2, "guard may not spend it");
  assert.equal(stateRun(["attempt", f, "--as", "exit"]).stdout.trim(), "1", "exit may");

  // A phase is a field like any other: the machine is `run`'s, a terminal phase is
  // earned by the exit rule whoever holds the pen for it.
  assert.equal(stateRun(["phase", f, "em_stopped", "--as", "run"]).status, 0);
  const wrongHand = stateRun(["phase", f, "failed", "--as", "run"]);
  assert.equal(wrongHand.status, 2, wrongHand.stderr);
  assert.match(wrongHand.stderr, /written by 'exit', not 'run'/);
});

test("the record is partitioned, not locked: there is no writer lock left to grow back", () => {
  // The partition's whole claim is that the lock is GONE because there is nothing left to
  // read-modify-write. Every other case in this file would still pass if someone put an
  // flock back around the writes — the layout would be silently optional again, and with
  // it the rule that a field has exactly one writer. So the absence is what is pinned.
  const src = readFileSync(STATE_PY, "utf8");
  assert.doesNotMatch(src, /^import fcntl/m, "a lock in state.py means a shared mutable " +
    "field came back with it: the partition deleted the mechanism that made one " +
    "survivable");
  assert.doesNotMatch(src, /fcntl\.flock|os\.lockf|def lock_write/, "no lock, no lock helper");
  assert.match(src, /O_APPEND/, "the facts are appended, never rewritten");
  assert.match(src, /O_EXCL/, "the base record and an untaken lease are created exclusively");
});

test("a fact names its writer whether or not the writer remembered to, and no stamp erases another", () => {
  // The first-observer property, made structural. It used to be a list a writer had to
  // remember to append to (`--add pids=$$`, in the SAME write as its scalar, because
  // the gap between two writes was the window again). Now the append carries the pid:
  // a command cannot stamp a field and forget to stamp itself, and a second guard
  // cannot stamp the first one out of the record because the logs are append-only and
  // both lines are there.
  const f = join(home, "state", "pids-unit.json");
  const pidsOf = (file) => stateRun(["pids", file]).stdout.split("\n").filter(Boolean).map(Number);

  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.deepEqual(pidsOf(f), [], "a read is not a writer: `new` names no process");
  assert.equal(stateRun(["set", f, "--as", "guard", "--pid", "111", "guard.pid=111"]).status, 0);
  assert.deepEqual(pidsOf(f), [111], "one writer process, one name");

  assert.equal(stateRun(["set", f, "--as", "guard", "--pid", "222", "guard.pid=222"]).status, 0);
  assert.deepEqual(pidsOf(f), [111, 222],
    "the second guard's stamp did not unname the first — the log is not last-writer-wins — " +
    "and it named itself");
  assert.equal(stateField(f, "guard.pid"), "222",
    "the scalar still answers who is running NOW, last writer wins");

  assert.equal(stateRun(["phase", f, "em_stopped", "--as", "run", "--pid", "333"]).status, 0);
  assert.deepEqual(pidsOf(f), [111, 222, 333],
    "a phase transition is a fact, so its writer is named by it");

  // The stamp is not a flag the writer has to remember to pass. `--pid` says WHOSE pid
  // (the conductor's, when the writer is its child); with no `--pid` the append names the
  // process that made it, so an anonymous fact is not a thing that can happen.
  assert.equal(stateRun(["set", f, "--as", "run", "timing.em_stop_s=1.5"]).status, 0);
  assert.equal(pidsOf(f).length, 4, "a fact written with no --pid still names its writer");
  assert.equal(stateRun(["set", f, "--as", "run", "--pid", "not-a-pid", "timing.x=1"]).status, 2,
    "a stamp that names no process is refused, not stored");
  // The cold-start leg's second settle writes `timing.em_settle_s` — the run
  // writer owns it. A field absent from WRITERS exits 2 on EVERY successful cold-start leg,
  // which is why the pin names the field and not just the shape.
  assert.equal(stateRun(["set", f, "--as", "run", "timing.em_settle_s=2.5"]).status, 0,
    "timing.em_settle_s must be in the run writer's tuple — without it every cold-start leg errors");

  // A record an older pibar wrote is one file with everything in it, and the prune's
  // liveness question still has to be answered from that alone.
  const old = join(home, "state", "pids-legacy.json");
  assert.equal(stateRun(["new", old]).status, 0);
  assert.equal(stateRun(["new", old]).status, 2, "`new` still refuses to clobber a record");
  writeFileSync(old, JSON.stringify({
    phase: "done", pids: [777], lease: { holder: "run/555", released_by: 444 },
    run: { pid: 333 }, guard: { pid: "abc" },
  }));
  assert.deepEqual(pidsOf(old), [777, 555, 444, 333],
    "the stored list and the legacy scalars are all read, the `run/` prefix is stripped, " +
    "and junk (`abc`) names no process");
});

test("two writers on one request: both writes land and neither dies", async () => {
  // The root cause the partition removes. `run`'s lease take and a guard's startup stamp
  // were two read-modify-writes of the SAME file, and 150 rounds of exactly this pair
  // on the shipped code lost 12 lease takes, lost 3 guard stamps, and killed 11 of 300
  // writer processes on `os.replace` (the tmp name was fixed, so the first rename moved
  // it out from under the second). A lost lease take is the harm: the guard then reads
  // "conductor never took the lease", force-takes it, and puts a SECOND writer on the
  // engine, which is the one thing this machine forbids.
  //
  // They are not the same file now: the lease is a file claimed by atomic create, the
  // stamp is one line appended to the guard's own log. The loop is kept at 40 rounds and
  // the claims are the same three, because the point was never that they interleave
  // nicely — it is that neither write can be lost and no writer dies.
  const f = join(home, "state", "race.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  const write = (args) => new Promise((done) => {
    const c = spawn(PY, [STATE_PY, ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (chunk) => { err += chunk; });
    c.on("close", (status) => done({ status, err, pid: c.pid }));
  });

  const stampers = [];
  for (let i = 0; i < 40; i += 1) {
    // `run`'s lease take against a guard's startup stamp, launched together.
    const [a, b] = await Promise.all([
      write(["lease", f, `run/${i}`, "60", "--force"]),
      write(["set", f, "--as", "guard", "guard.pid=" + i]),
    ]);
    assert.equal(a.status, 0, `round ${i}, the lease take died: ${a.err}`);
    assert.equal(b.status, 0, `round ${i}, the guard stamp died: ${b.err}`);
    assert.equal(stateField(f, "lease.holder"), `run/${i}`, `round ${i}: the lease take was overwritten`);
    assert.equal(stateField(f, "guard.pid"), String(i), `round ${i}: the guard stamp was overwritten`);
    stampers.push(b.pid);
  }

  // And every one of those 40 processes is still named: a stamp that accumulated into a
  // list could be trimmed, and one that a later writer overwrote is gone — this is the
  // read the prune makes its kill decision from.
  const named = new Set(stateRun(["pids", f]).stdout.split("\n").filter(Boolean).map(Number));
  for (const pid of stampers) {
    assert.ok(named.has(pid), `the guard that stamped round ${pid} is named nowhere`);
  }
});

test("a record is created by compare-and-create: two concurrent `new` on one id, one wins", async () => {
  // Request ids are per-second (`r-YYYY-MM-DD-HHMMSS`), so two `ask` runs in the same
  // second both see "no file", and the later one used to replace the first request's
  // record with its own: a swap in flight whose record belongs to someone else. The
  // writer lock used to be what made the check atomic; now the check IS the create
  // (`O_EXCL`), so this case pins the syscall rather than the lock around it.
  for (let i = 0; i < 15; i += 1) {
    const f = join(home, "state", `create-${i}.json`);
    const [a, b] = await Promise.all([
      new Promise((done) => {
        const c = spawn(PY, [STATE_PY, "new", f], { stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        c.stderr.on("data", (chunk) => { err += chunk; });
        c.on("close", (status) => done({ status, err }));
      }),
      new Promise((done) => {
        const c = spawn(PY, [STATE_PY, "new", f], { stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        c.stderr.on("data", (chunk) => { err += chunk; });
        c.on("close", (status) => done({ status, err }));
      }),
    ]);
    const refused = [a, b].filter((r) => r.status !== 0);
    assert.equal(refused.length, 1,
      `round ${i}: both creators wrote the record (${a.status}, ${b.status}) — the check is not atomic`);
    assert.match(refused[0].err, /refusing to overwrite/, `round ${i}: ${refused[0].err}`);
    assert.ok(JSON.parse(readFileSync(f, "utf8")).phase, `round ${i}: the winner wrote no record`);
  }
});

test("the lease has one holder per round: a takeover is voted, not renamed", async () => {
  // A rename is atomic but NOT exclusive, so a takeover built on rename alone lets every
  // taker believe it won — and two processes that both hold the lease are two processes
  // swapping one engine, which is the failure the lease exists to prevent. So a takeover
  // is a compare-and-swap: the candidate is linked into a slot named for the exact bytes
  // it replaces (`link` is exclusive), and a taker that observed bytes which are already
  // gone is refused.
  const f = join(home, "state", "takeover.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["lease", f, "run/1", "60"]).status, 0);

  // The tiebreak, decided without a stopwatch: two takes of the SAME observed lease. The
  // first is the round; the second votes on bytes that no longer exist and must lose.
  const cas = spawnSync(PY, ["-c", `
import json, sys
sys.dont_write_bytecode = True  # the suite must not leave bytecode in the repo
sys.path.insert(0, sys.argv[1])
import state
path = sys.argv[2]
_, raw = state.lease_load(path, {})
assert raw is not None, "a takeover votes on the lease file's bytes"
won = state.lease_cas(path, raw, {"holder": "guard/1", "taken_at": 1, "expires_at": 9e9})
lost = state.lease_cas(path, raw, {"holder": "guard/2", "taken_at": 1, "expires_at": 9e9})
print(json.dumps([won, lost, state.lease_load(path, {})[0]["holder"]]))
`, join(REPO, "lib"), f], { encoding: "utf8" });
  assert.equal(cas.status, 0, cas.stderr);
  assert.deepEqual(JSON.parse(cas.stdout), [true, false, "guard/1"],
    `one observed lease, one winner: ${cas.stdout}${cas.stderr}`);

  // Under real racing the record still answers exactly one holder, and no half-finished
  // round is left lying around to be mistaken for a live one. (Who gets refused is a
  // matter of timing; that the refused are refused LOUDLY is pinned above.)
  const race = (args) => new Promise((done) => {
    const c = spawn(PY, [STATE_PY, ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (chunk) => { err += chunk; });
    c.on("close", (status) => done({ status, err }));
  });
  const takers = await Promise.all(
    [0, 1, 2, 3, 4, 5].map((i) => race(["lease", f, `guard/${i}`, "60", "--force"])));
  assert.ok(takers.some((t) => t.status === 0), "somebody won the round");
  assert.match(stateField(f, "lease.holder"), /^guard\/\d+$/, "one holder, and it is a taker");
  assert.deepEqual(readdirSync(join(home, "state")).filter((n) => n.includes(".vote.")), [],
    "a spent vote slot must not outlive its round — a reader cannot tell it from a live one");
});

// A round is a slot, and a slot belongs to whoever linked it. The finding was a loser unlinking
// the slot it collided with, which deletes the WINNER's in-flight round too: the winner's
// rename then finds no slot, and a round with exactly one winner ends with nobody holding
// the lease and the guard walking away from the engine. The other half is the taker that
// crashed between the link and the rename — its slot is named for the bytes the lease
// still holds, so unless it is reaped every later takeover collides with a corpse.
//
// Both fixtures below plant a slot the way a taker leaves one (same slot name the product
// computes, same candidate content), because the case is about a slot that already exists.
const raceOf = (f, holder) => new Promise((done) => {
  const c = spawn(PY, [STATE_PY, "lease", f, holder, "60", "--force"],
    { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  c.stderr.on("data", (chunk) => { err += chunk; });
  c.on("close", (status) => done({ status, err }));
});
const plantSlot = (f, holder) => {
  const planted = spawnSync(PY, ["-c", `
import hashlib, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import state
path, holder = sys.argv[2], sys.argv[3]
_, raw = state.lease_load(path, {})
assert raw is not None, "a takeover votes on the lease file's bytes"
p = state.lease_file(path)
slot = p + ".vote." + hashlib.sha1(raw).hexdigest()[:16]
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=".cand", suffix=".tmp")
os.write(fd, (json.dumps({"holder": holder, "taken_at": 0, "expires_at": 99e9}) + chr(10)).encode())
os.close(fd)
os.link(tmp, slot)
os.unlink(tmp)
print(slot)
`, join(REPO, "lib"), f, holder], { encoding: "utf8" });
  assert.equal(planted.status, 0, planted.stderr);
  return planted.stdout.trim();
};

test("a takeover leaves a live round's slot standing, and reaps one whose taker is gone", async () => {
  const f = join(home, "state", "slot.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["lease", f, "run/1", "60"]).status, 0);

  // The slot of a round that is still running: its taker is this very process.
  const live = plantSlot(f, `guard/${process.pid}`);
  const lost = stateRun(["lease", f, "guard/777", "60", "--force"]);
  assert.equal(lost.status, 3, `a collided round is refused, not fought: ${lost.stderr}`);
  assert.ok(existsSync(live), "the loser must not delete a round it does not own");
  assert.equal(stateField(f, "lease.holder"), "run/1", "and the lease is not the loser's to write");

  // That round is over (the slot is removed by hand here, which is exactly what a winner
  // does when it renames the slot into the lease). Now the same shape, but its taker died
  // between the link and the rename: nobody is coming to rename it in, so it must be
  // reaped or every later takeover of this lease collides with a corpse forever — the
  // guard does not retry a force-take, so a wedge there is a box left unserved.
  rmSync(live, { force: true });
  const dead = await deadPid();
  const corpse = plantSlot(f, `guard/${dead}`);
  const won = stateRun(["lease", f, "guard/777", "60", "--force"]);
  assert.equal(won.status, 0, `a dead taker must not wedge the takeover: ${won.stderr}`);
  assert.equal(stateField(f, "lease.holder"), "guard/777");
  assert.ok(!existsSync(corpse), "the reaped slot is gone, not renamed into the record");
  assert.deepEqual(readdirSync(join(home, "state")).filter((n) => n.includes(".vote.")), [],
    "and the round leaves nothing behind to be mistaken for a live one");
});

test("a corpse whose pid has been recycled is reaped by age, and a contested corpse has one winner", async () => {
  // Liveness alone cannot decide: a pid is RECYCLED, and a recycled pid makes a dead
  // taker's slot look like a round in flight — forever. The takeover path does not retry,
  // so "forever" there is the guard, `doctor --fix` and an operator's `pibar restore` all
  // refused on the same file, over an engine that stays stopped. Age bounds it.
  const f = join(home, "state", "recycled.json");
  assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
  assert.equal(stateRun(["lease", f, "run/1", "60"]).status, 0);

  // A slot naming THIS live process, but old: the pid it names is alive, the round is not.
  const slot = plantSlot(f, `guard/${process.pid}`);
  assert.equal(stateRun(["lease", f, "guard/777", "60", "--force"]).status, 3,
    "a fresh slot naming a live process is somebody's round");
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(slot, old, old);
  assert.equal(stateRun(["lease", f, "guard/777", "60", "--force"]).status, 0,
    "the same slot, aged past the round's lifetime, is a corpse and gets reaped");
  assert.equal(stateField(f, "lease.holder"), "guard/777");

  // Reaping must not be a free-for-all: two takers that `unlink` then `link` can each
  // delete the other's fresh slot, which is the two-winners bug back in through the back
  // door. So a corpse is CLAIMED by renaming it to a unique name, and the round is decided
  // by the exclusive link plus the byte re-check — decided PER OBSERVED LEASE, which is
  // what "one winner" means here: a taker that starts after the winner has already renamed
  // its slot in is looking at different bytes and force-taking those is a legitimate
  // takeover, not a lost round. So the claim is pinned on one observed lease, in one
  // process, with no stopwatch in it.
  const onCorpse = spawnSync(PY, ["-c", `
import hashlib, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import state
path, holder = sys.argv[2], sys.argv[3]
_, raw = state.lease_load(path, {})
p = state.lease_file(path)
slot = p + ".vote." + hashlib.sha1(raw).hexdigest()[:16]
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=".cand", suffix=".tmp")
os.write(fd, (json.dumps({"holder": holder, "taken_at": 0, "expires_at": 99e9}) + chr(10)).encode())
os.close(fd)
os.link(tmp, slot)
os.unlink(tmp)
a = state.lease_cas(path, raw, {"holder": "guard/a", "taken_at": 1, "expires_at": 9e9})
b = state.lease_cas(path, raw, {"holder": "guard/b", "taken_at": 1, "expires_at": 9e9})
print(json.dumps([a, b, state.lease_load(path, {})[0]["holder"], sorted(
    n for n in os.listdir(os.path.dirname(p)) if ".vote." in n)]))
`, join(REPO, "lib"), f, `guard/${await deadPid()}`], { encoding: "utf8" });
  assert.equal(onCorpse.status, 0, onCorpse.stderr);
  const [wonA, wonB, holder, leftovers] = JSON.parse(onCorpse.stdout);
  assert.deepEqual([wonA, wonB], [true, false],
    `one observed lease, one winner, corpse or no corpse: ${onCorpse.stdout}`);
  assert.equal(holder, "guard/a", "and the lease says who");
  assert.deepEqual(leftovers, [], "no claim left behind to be read as a live round");

  // Under real racing the record still answers one holder and leaves nothing standing.
  assert.equal(stateRun(["lease", f, "run/2", "60", "--force"]).status, 0);
  const corpse = plantSlot(f, `guard/${await deadPid()}`);
  const takers = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => raceOf(f, `guard/${i}`)));
  assert.ok(takers.some((t) => t.status === 0), "somebody won a round");
  assert.match(stateField(f, "lease.holder"), /^guard\/\d+$/, "one holder, and it is a taker");
  assert.ok(!existsSync(corpse), "the claimed corpse is unlinked by whoever claimed it");
  assert.deepEqual(readdirSync(join(home, "state")).filter((n) => n.includes(".vote.")), [],
    "and no claim is left to be read as a live round");
});

test("two exit rules that disagree leave `done`: the claim that gets checked, not trusted", () => {
  // The terminal check is a check-then-append, so two exit rules CAN both commit a phase:
  // the run finishes a slow EM restore while the guard's deadline — or a `doctor --fix` —
  // takes the lease over and commits its own. The flock used to make the second one die.
  // The read decides now, and it decides by what a wrong answer costs: `done` is the only
  // terminal phase a live observer re-checks (the guard verifies the port on `done` and
  // stands down on `failed`), so `done` must win in BOTH orders. Keep `failed` and the
  // guard walks away from a port nobody looked at; keep `done` and a box that is actually
  // down gets restored by that same verify.
  const bothWays = (order) => {
    const f = join(home, "state", `terminal-${order.join("-")}.json`);
    assert.equal(stateRun(["new", f, "phase=requested"]).status, 0);
    const appended = spawnSync(PY, ["-c", `
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import state
for phase in sys.argv[2].split(","):
    state.append_fact(sys.argv[3], "phase", {"phase": phase}, pid=111)
`, join(REPO, "lib"), order.join(","), f], { encoding: "utf8" });
    assert.equal(appended.status, 0, appended.stderr);
    return { phase: stateField(f, "phase"),
      terminal: stateRun(["snapshot", f]).stdout.replace(/\n$/, "").split("\x1f")[4],
      history: JSON.parse(stateField(f, "history")).map((h) => h.phase) };
  };

  assert.equal(bothWays(["done", "failed"]).phase, "done",
    "a late `failed` may not overwrite a `done` the box earned");
  assert.equal(bothWays(["failed", "done"]).phase, "done",
    "nor may an early one hide the restore that actually happened — same rule, other order");
  const raced = bothWays(["failed", "done", "em_starting"]);
  assert.equal(raced.phase, "done",
    "and a machine phase arriving after the `done` does not un-terminal the record");
  assert.equal(raced.terminal, "1", "and the record stays terminal, so the guard verifies");
  assert.deepEqual(raced.history, ["failed", "done", "em_starting"],
    "every transition is kept: the log says what each process tried, the phase says what won");

  // With no `done` in the argument, the first terminal is what the operator was told, and
  // a machine phase arriving afterwards does not un-terminal the request.
  assert.equal(bothWays(["failed", "abandoned"]).phase, "failed", "first wins when neither is `done`");
  assert.equal(bothWays(["abandoned", "done"]).phase, "done", "`done` beats `abandoned` too, both ways");
  assert.equal(bothWays(["done", "abandoned"]).phase, "done");
  assert.equal(bothWays(["running", "failed", "em_starting"]).phase, "failed",
    "a phase written after the terminal one is history, not truth");
});

test("a terminal phase of ANY name stands the guard down — the enum lives in state.py", async () => {
  // `abandoned` was added after the guard was written. A `done | failed)` list here would
  // have left the guard polling a request that had already given up — a job that will not
  // die, which is the failure this whole branch exists to remove.
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.phase = "abandoned";
  writeState(id, state);
  const r = await pibar(["guard", id]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /phase=abandoned is terminal, the exit rule already ran — standing down/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "standing down is not the same as taking over");
});

