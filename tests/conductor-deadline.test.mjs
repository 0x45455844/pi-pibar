/**
 * the leg's failure modes, second half: deadlines, the guard's backstop, the record's edges.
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



test("a pane that will not die at the deadline is reported as LEFT RUNNING, not as gone", async () => {
  // The two facts the deadline branch can be reporting are opposite, and for most of this
  // branch's life one of them had no test at all: `FAKE_KILL_PANE_FAIL` existed in the fake
  // and no case set it (R3-F1). A pane that refuses to die is left running, with a delegate
  // in it, on an engine the operator has to come and stop.
  paneSeq("pi", "zsh", "pi"); // sticky after the close: alive and it will not be killed
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", FAKE_KILL_PANE_FAIL: "1", PIBAR_SD_WARN_S: "2" }),
  });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg whose pane would not die is still a leg that ate its budget");
  assert.match(callsText(), new RegExp(`kill-pane -t pi:@1`));
  assert.match(log, /the pane would not die — it is left running, and the engine is still untouched/);
  assert.ok(!/the pane is already gone/.test(log), "the window WAS there — the two facts are not interchangeable");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "the pane survives; the engine does not stay on the delegate weights");
});

test("a deadline that lands on a window the human already closed says the window is gone", async () => {
  // The other half of the same branch: the deadline fires on the ONE poll where the target
  // has just been seen missing, so `kill-pane` fails because there is nothing to kill — and
  // the line must not claim a pane is left running when the human closed it. Measured on
  // tmux 3.8 that failure is real (`can't find window`, exit 1) and kills nobody else's
  // pane, which is why the fake now fails a gone target on its own merits.
  // Timing is the shape of the case: 2 s polls against a 2 s budget, so poll 1 sees the
  // delegate alive and poll 2 is the one that is both gone and out of time.
  paneSeq("pi", "zsh", "pi", "gone");
  const id = requestId((await pibar(["ask", "--deadline", "2"])).stdout);
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "2" }) });
  const log = readLog(id);

  assert.equal(ran.status, 1, "a leg that ate its whole budget is failed, whatever closed the window");
  assert.match(log, /the pane is already gone — nothing to kill, and the engine is untouched/);
  assert.ok(!/the pane would not die/.test(log), "nothing was left running");
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(served(), EM, "and the box still comes back with EM on the main leg");
});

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

test("a fractional deadline_s is the LEG timer's budget too, not only the guard's", async () => {
  // SU13: one field, one validation, two readers. `ask` writes integers today, so the
  // fraction is planted on the record — the seam is the reader's, not the writer's. The
  // leg timer must answer with the fraction it was given: no arithmetic error, no silent
  // fall to the default, a deadline that lands where 1.5 s says.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "1.5" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi"); // sm_close eats "pi","zsh"; "pi" sticks for the watch
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "1", PIBAR_SD_WARN_S: "0" }),
  });
  const log = readLog(id);

  assert.equal(ran.status, 1, "the leg ate its budget — the fraction is budget");
  assert.match(log, /the leg's deadline \(1\.5s\) passed/);
  assert.match(log, /RESULT  state=none mode=return findings=0 end=deadline/);
  assert.equal(readState(id).phase, "failed");
  assert.equal(String(readState(id).sd.deadline_s), "1.5", "the record keeps the fraction");
  assert.equal(served(), EM, "and the box still comes back with EM");
});

test("a fractional deadline fires within one POLL_S of the declared instant, off the leg's own µs clock", async () => {
  // SU15: SU13 pinned the BUDGET the leg used; this pins WHEN it fires. The leg timer now
  // counts down its own µs clock (`sd.t0_us`, the same `time.time()*1e6` definition the
  // guard's snapshot rides), so a fractional deadline bites at t0 + deadline, not quantized
  // to the whole-second `date +%s` grid. `sd.fired_us` is the instant the deadline bit, off
  // that same clock — the leg's own record, so the delay is measured without the harness's
  // wall clock. The whole-second countdown this replaces could not express a sub-second
  // fire at all; the bound below is one POLL_S plus slack for the per-poll spawns the loop
  // does before it reads the clock.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "1.5" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi");
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "0.2", PIBAR_SD_WARN_S: "0" }),
  });
  const sd = readState(id).sd;

  assert.equal(ran.status, 1, "the leg ate its budget");
  assert.match(readLog(id), /the leg's deadline \(1\.5s\) passed/);
  // The unit seam the guard depends on: `sd.started_at` is the µs t0 floored to the whole
  // seconds the guard reads and multiplies by 1e6 (bin/pibar's guard leg_start). The two
  // guard tests plant their own started_at, so this is the only assertion on the leg's own
  // pair — a future unit slip in either field breaks it here, not silently at the guard.
  assert.equal(Number(sd.started_at), Math.floor(Number(sd.t0_us) / 1e6),
    "sd.started_at is sd.t0_us floored to whole seconds — the guard's *1e6 read depends on it");
  const delay_us = Number(sd.fired_us) - Number(sd.t0_us);
  assert.ok(delay_us >= 1_500_000,
    `the leg fired before its 1.5 s budget: ${delay_us} µs`);
  assert.ok(delay_us <= 1_500_000 + 200_000 + 150_000,
    `the leg fired more than one POLL_S (+ spawn slack) past its deadline: ${delay_us} µs`);
  assert.equal(served(), EM, "and the box still comes back with EM");
});

test("a garbage deadline_s falls to the declared default in the leg timer too", async () => {
  // The other half of one validation: garbage is not budget, it is absence — the same
  // answer the guard gives the same field, and the fallback is the declared default
  // (PIBAR_DEADLINE_S), not zero and not a broken sum.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "soon" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi");
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "1", PIBAR_DEADLINE_S: "2", PIBAR_SD_WARN_S: "0" }),
  });
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /the leg's deadline \(2s\) passed/);
  assert.equal(String(readState(id).sd.deadline_s), "2", "the record names the fallback it ran");
});

test("a 24-digit deadline_s is too wide to be a budget — the leg timer falls to the default", async () => {
  // SU14: `is_num` checks shape, not width — a 24-digit integer rides through and the µs
  // sum is garbage (bash 3.2 wraps silently; awk loses low digits past 2^53), a backstop
  // that fires at once or never. Too wide to sum is too wide to be budget: the reader
  // refuses it and falls to the declared default, the same answer garbage gets.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "123456789012345678901234" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi");
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "1", PIBAR_DEADLINE_S: "2", PIBAR_SD_WARN_S: "0" }),
  });
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /the leg's deadline \(2s\) passed/);
  assert.equal(String(readState(id).sd.deadline_s), "2", "the record names the fallback it ran");
});

test("a garbage GRACE_S falls back to the declared default, never to zero", async () => {
  // awk reads "abc" as 0, and a zero backstop would take the box over at once — so the
  // validation refuses before the arithmetic, and the fallback is the default the env
  // would have brought anyway.
  const id = requestId((await pibar(["ask", "--deadline", "1"])).stdout);
  const guard = await pibar(["guard", id], {
    env: { PIBAR_GRACE_S: "1.2.3" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 901s from the leg start/);
});

test("a 24-digit deadline_s is too wide to be a budget — the guard's backstop falls to the default", async () => {
  // SU14, the guard's arm of the same cap: the record carries the wide field, the reader
  // refuses it, and the backstop is the declared default plus the grace — not a sum of
  // garbage that fires at once or never.
  const id = requestId((await pibar(["ask", "--deadline", "1"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "123456789012345678901234" };
  writeState(id, record);
  const guard = await pibar(["guard", id], {
    env: { PIBAR_DEADLINE_S: "5", PIBAR_GRACE_S: "1" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 6s from the leg start/);
});

test("a too-wide GRACE_S is not a budget either — it falls to the declared default", async () => {
  // The cap rides the shared validation, so the grace is refused on width the same way
  // the deadline is — garbage and too-wide get one answer.
  const id = requestId((await pibar(["ask", "--deadline", "1"])).stdout);
  const guard = await pibar(["guard", id], {
    env: { PIBAR_GRACE_S: "123456789012345678901234" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 901s from the leg start/);
});

test("the leg's deadline is the REQUEST's: the profile declares it, the call may override it", async () => {
  // The bound is declared on the request, like the attempt bound: `run`'s leg timer and
  // the guard's backstop read the SAME field, so a guard can never overtake a leg that
  // is still inside the deadline it was given.
  const asked = await pibar(["ask"]);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).request.deadline_s, 9000,
    "the reviewer profile's deadlineMs is the leg's budget");

  resetHome();
  serve(EM);
  const over = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  assert.equal(readState(over).request.deadline_s, 300, "the call may override the profile");

  resetHome();
  serve(EM);
  const worker = requestId((await pibar(["ask", "--role", "worker"])).stdout);
  assert.equal(readState(worker).request.deadline_s, 60, "each role brings its own budget");

  // The guard's backstop is that number plus its grace, off the record — not its own env.
  resetHome();
  serve(EM);
  const askedAgain = requestId((await pibar(["ask"])).stdout);
  const guard = await pibar(["guard", askedAgain], {
    env: { PIBAR_DEADLINE_S: "5", PIBAR_GRACE_S: "900" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 9900s from the leg start; from here until it has one\)/);
});

test("only the reviewer may go forward, and an unconfigured role is refused before anything stops", async () => {
  const worker = await pibar(["ask", "--role", "worker", "--mode", "forward"]);
  assert.equal(worker.status, 2, worker.stdout + worker.stderr);
  assert.match(worker.stderr, /only the reviewer may go forward/);

  const ghost = await pibar(["ask", "--role", "ghost"]);
  assert.equal(ghost.status, 8, ghost.stdout + ghost.stderr);
  assert.match(ghost.stdout, /PRECHECK FAIL  profile\.py: no profile for role 'ghost'/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "a refused ask issues no MUTATING engine verb — EM is still standing");
  assert.equal(served(), EM);
});

test("the leg's record names the window, the launch line, and how the pane ended", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const state = readState(id);

  assert.equal(String(state.sd.window), `@1`);
  assert.equal(state.sd.target, `pi:@1`);
  assert.equal(state.sd.end, "finished");
  assert.match(state.sd.launch, /^env PIBAR_RESULT=.* --no-extensions/);
  assert.match(state.sd.log, new RegExp(`${id}\\.sd\.log$`), "the pane is logged to a file the operator can tail");
  assert.equal(state.result.path, join(home, "result", `${id}.md`));

  // WHAT IS TYPED IS A PATH, NOT THE COMMAND. A pane's pty drops the tail of a single typed
  // line past about a kilobyte (measured on this box: 1020 lands, 1070 does not), and a dropped
  // tail is a leg that never starts while the pane looks merely slow — r-2026-11-30-134243 at
  // 1044 bytes. The record keeps the FULL command; the typing keeps the margin.
  const typed = readLog(id).split("\n").find((line) => line.includes("send-keys") && line.includes(" -l ")) || "";
  assert.ok(typed.includes("-l sh"), `the pane was not typed a script path:\n${typed}`);
  assert.ok(typed.includes(join(home, "launch", `${id}.sh`)),
    `the typed line does not name the launch script:\n${typed}`);
  assert.ok(!typed.includes("--provider"), "the whole command is still being typed into the pane");
  assert.ok(typed.length < 512, `the typed line is ${typed.length} bytes; the cliff is ~1024`);

  const script = readFileSync(join(home, "launch", `${id}.sh`), "utf8");
  assert.match(script, /^#!\/bin\/sh/, "the launch file is not a script");
  assert.match(script, new RegExp(`^exec env PIBAR_RESULT=`, "m"), "the script does not exec the leg command");
  assert.match(script, /--provider Splash --model unsloth\/Qwen3\.8-27B-GGUF/,
    "the script lost the leg's surface");
  assert.match(state.sd.launch, /--append-system-prompt/, "the record no longer carries the full command");
});

test("a leg that never starts says so and quotes what the pane printed", async () => {
  // The failure this file could not see for a month: the line was typed, the shell never ran
  // it, and the log said only `never_started` — the reason was a half-line sitting at a prompt
  // in a window nobody was watching.
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("zsh", "zsh", "zsh");
  const ran = await pibar(["run", id], { env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_SD_START_S: "2" }) });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /end=never_started/);
  assert.match(log, /the leg never started: the pane is a shell/);
  // The pane log exists (pipe-pane ran) and its content is quoted into the run log, so the
  // operator reads the reason without opening a window that may already be closed.
  assert.match(log, /last the pane printed \([^)]*\.sd\.log\): pane output/);
});

// THE PANE'S ENVIRONMENT AND ITS LOG FILE, both proven by what lands on disk.
//
// The pane's shell is the TMUX SERVER's child, and a server started by launchd hands it no
// TMPDIR, so every scrap of environment a leg needs has to ride on the launch line — and the
// proof is what the leg's own process was given, not what the log claims was typed. The
// reviewer of r-2026-11-30-120632 spent a turn discovering it had no scratch directory
// ("TMPDIR might not be set in this shell").

test("the leg's process has a TMPDIR even when the conductor's environment has none", async () => {
  // The suite's env carries no TMPDIR at all, which is the pane's situation exactly: the
  // conductor resolves one where a real answer exists, and the fake `pi` reports what the
  // child was actually handed.
  const envFile = join(stateDir, "pi-env");
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ FAKE_PI_ENV: envFile }) })).status, 0);

  assert.match(readState(id).sd.launch, /TMPDIR=/, "the launch line carries no TMPDIR at all");
  const given = readFileSync(envFile, "utf8").trim();
  assert.ok(/^TMPDIR=\S/.test(given), `the leg's process got no TMPDIR: ${given}`);
});

test("an operator's TMPDIR is the one the leg gets", async () => {
  const scratch = join(root, `tmp-${bumpTick()}`);
  mkdirSync(scratch);
  const envFile = join(stateDir, "pi-env-asked");
  const id = requestId((await pibar(["ask"])).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id],
    { env: sdEnv({ FAKE_PI_ENV: envFile, TMPDIR: scratch }) })).status, 0);
  assert.ok(readFileSync(envFile, "utf8").split("\n").includes(`TMPDIR=${scratch}`),
    `the conductor overrode the operator's scratch directory: ${readFileSync(envFile, "utf8")}`);
});

test("the pane log lands at the path the record names, when that path has a space in it", async () => {
  // `pipe-pane` hands its command to `sh -c`, so the pane-log path is parsed TWICE: once by the
  // `eval` that runs the conductor's command string, once by tmux's own shell. On the box the
  // home is `~/Library/Application Support/pibar`, and the second parse cut it at the space — a
  // month of pane logs appended to `~/Library/Application` while `pibar status` printed the
  // real name, and `|| true` swallowed the only evidence.
  resetHome();
  const spaced = join(root, "home with space");
  for (const d of ["state", "log", "result"]) mkdirSync(join(spaced, d), { recursive: true });
  const id = requestId((await pibar(["ask"], { env: { PIBAR_HOME: spaced } })).stdout);
  paneSeq("pi", "zsh");
  assert.equal((await pibar(["run", id], { env: sdEnv({ PIBAR_HOME: spaced }) })).status, 0);

  const paneLog = join(spaced, "result", `${id}.sd.log`);
  assert.ok(existsSync(paneLog), `no pane log at ${paneLog}`);
  assert.match(readFileSync(paneLog, "utf8"), /pane output/);
  assert.equal(existsSync(join(root, "home")), false,
    "the piped command was re-parsed and the log landed at the truncated path");
});

