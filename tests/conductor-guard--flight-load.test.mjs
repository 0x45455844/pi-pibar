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
const stateField = (f, key) => stateRun(["get", f, key]).stdout.replace(/\n$/, "");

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
