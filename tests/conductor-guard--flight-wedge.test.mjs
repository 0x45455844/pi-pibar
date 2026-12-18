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
