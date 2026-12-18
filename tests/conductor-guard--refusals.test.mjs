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
