/**
 * the launchd incident (2026-11-24) and the process-group incident (2026-11-25).
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, LABEL_PREFIX, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";

test("an engine that answers ready and then dies is not `restored`", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  serve(""); // EM is down when the exit rule starts, so the restore really starts one
  const r = await pibar(["restore"], { env: { FAKE_DIES_AFTER_UP: "1" } });
  assert.match(r.stdout, /answered once and then stopped/);
  assert.doesNotMatch(r.stdout, /ACCEPT  leg=EM .*restored/,
    "`restored` printed over a dead port is the lie this case exists for");
  assert.match(r.stdout, /EM IS DOWN on/);
  assert.equal(readState(id).phase, "failed",
    "the record may not read better than the box does");
  // The exit code is part of the record too — a rule that could not leave EM
  // standing is not a success for whoever ran it.
  assert.equal(r.status, 1, `a failed restore must not exit 0:\n${r.stdout}${r.stderr}`);
});
test("a swap whose main leg dies after ready is recorded failed and exits non-zero", async () => {
  // The shape of the live incident end to end: the whole ladder runs, ED reviews, the
  // main leg comes back up — and then dies. Nothing may read `done`.
  const id = requestId((await pibar(["ask"])).stdout);
  const r = await pibar(["run", id], { env: { FAKE_DIES_AFTER_UP: "1" } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(readState(id).phase, "failed");
  const log = readLog(id);
  assert.match(log, /ACCEPT  leg=ED .*resolved after ready/, "the swap itself has to have really run");
  assert.match(log, /the record reads failed, and the box agrees/);
  assert.match(log, /swap complete \(SD .* RESULT .*\) \(EM not standing\)/);
  assert.doesNotMatch(log, /ACCEPT  leg=EM .*restored/);
});
test("the guard checks the port, not just the record, before standing down from `done`", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = verbs().length;

  const ok = await pibar(["guard", id]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /standing down \(EM verified on :\d+\)/);
  // The stand-down path above takes NO lease — it only looks at the port — so the lease is
  // not where a prune can find a running guard. It has to name itself in the record.
  const guarded = readState(id);
  assert.match(String(guarded.guard?.pid ?? ""), /^\d+$/,
    "the guard stamps its own pid at startup; a leaseless guard is invisible to a lease read");
  assert.notEqual(guarded.guard.pid, guarded.run?.pid,
    "guard.pid is the guard's own process, not the run conductor's copied over");
  assert.deepEqual(verbs().slice(before).filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "a verified stand-down issues no engine verb");

  // The launchd case: the record says `done`, and the engine went when the job exited.
  serve("");
  const r = await pibar(["guard", id]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /the record reads done and :\d+ is not serving the main leg/);
  assert.match(r.stdout, /ACCEPT  leg=EM .*restored/);
  assert.ok(verbs().slice(before).includes("up"), "the guard has to actually start EM again");
  assert.equal(readState(id).phase, "done",
    "a verify restores the box; it does not rewrite a finished request");

  // The verify's own FAILURE path. When the guard cannot bring EM back, the
  // exit code is the only thing the operator sees that is not a log line it already
  // scrolled past, so it has to say so.
  serve("");
  const bad = await pibar(["guard", id], { env: { FAKE_DIES_AFTER_UP: "1" } });
  assert.equal(bad.status, 1,
    `a verify that could not restore EM must not exit 0:\n${bad.stdout}${bad.stderr}`);
  assert.match(bad.stdout, /EM IS DOWN on/);
  assert.equal(readState(id).phase, "done",
    "even a failed verify leaves a finished request finished");
});
test("the record keeps naming the first process that ran under it, not only the last", async () => {
  // The write side of the stamp rule. Every stamper appends to `pids` in the same write
  // as its own scalar, so a record after a swap and a post-run verify names BOTH of its
  // processes even though each scalar answers "who is it NOW" and holds exactly one answer.
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const conductor = readState(id).run.pid;
  // The leaseless stand-down path: this guard takes no lease, so before the stamp rule
  // the only place it was ever named was `guard.pid` — the field the next guard overwrites.
  assert.equal((await pibar(["guard", id])).status, 0);

  const state = readState(id);
  const named = (state.pids ?? []).map(Number);
  assert.ok(named.includes(Number(conductor)), `the run conductor is missing from ${JSON.stringify(state.pids)}`);
  assert.ok(named.includes(Number(state.guard.pid)), `the guard is missing from ${JSON.stringify(state.pids)}`);
  assert.notEqual(String(state.guard.pid), String(conductor),
    "two processes, two scalars — and the scalar that held the first is the one that got overwritten");
  assert.equal(new Set(named).size, named.length, "a pid is stamped once per process, not once per write");
});
