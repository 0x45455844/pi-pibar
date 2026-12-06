/**
 * the leg timer's budget: a fractional deadline_s is budget, and it fires where it says.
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
  // fire at all; the bound below is one POLL_S plus the loop's per-poll spawns — MEASURED
  // on the box running the test (SU18), not assumed idle-fast.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "1.5" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi");
  // The slack is MEASURED, not assumed (SU18). A fixed spawn slack is an idle-machine
  // number: under the full parallel suite the conductor's own loop iterations stretch,
  // and the leg fires on the first stretched iteration PAST the deadline — a bound that
  // does not carry the stretch is a bound that flakes (reviewer R1 of su8-tune-file:
  // 2.2/2.8/2.6 s against the old fixed 1.85 s, 3/3 under load, green in isolation and
  // with the tune-file shard excluded — SU8 did not cause it). So the bound carries
  // budget + one POLL_S + K clock-read spawns measured HERE + margin, SU7's doctrine
  // again — an observed quantity in place of a fixed sleep. Idle, the bound stays under
  // the worst second-grid fire (~2.0 s at this budget), so the precision pin still kills
  // its mutation; loaded, it stretches with the measured cost. K=4 covers the loop's two
  // python spawns per iteration (the tmux calls are the suite's fakes — instant) with
  // room for state.py's heavier read/write.
  const SPAWN_SAMPLES = 8;
  let spawn_max_us = 0;
  for (let i = 0; i < SPAWN_SAMPLES; i++) {
    const t = process.hrtime.bigint();
    spawnSync(PY, ["-c", "import time;print(int(time.time()*1e6))"]);
    const us = Number(process.hrtime.bigint() - t) / 1000;
    if (us > spawn_max_us) spawn_max_us = us;
  }
  const fire_bound_us = 1_500_000 + 200_000 + 4 * spawn_max_us + 100_000;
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
  assert.ok(delay_us <= fire_bound_us,
    `the leg fired more than one POLL_S (+ 4 measured clock-read spawns + margin) past its deadline: ${delay_us} µs, bound ${fire_bound_us} µs`);
  assert.equal(served(), EM, "and the box still comes back with EM");
});
