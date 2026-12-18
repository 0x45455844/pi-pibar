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
