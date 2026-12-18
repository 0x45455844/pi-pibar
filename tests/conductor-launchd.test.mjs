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


// --------------------------------------------------- the launchd incident, 2026-11-24
// The first live swap stopped EM, could not start anything, and then the guard kept
// killing the engine dykzei started by hand until he rebooted the box. Five defects,
// five cases: each one is the thing that would have made the incident impossible.

test("ask refuses when the engine binary is not on the PATH the job gets", async () => {
  const r = await pibar(["ask"], { env: { PATH: "/bin:/usr/bin:/usr/sbin:/sbin" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /no engine binary on the PATH the job gets/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "the refusal has to come BEFORE EM is stopped — that ordering is the whole incident");
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask writes no state");
});

test("the job spec is RunAtLoad with no KeepAlive, and carries the PATH", async () => {
  const r = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const dir = join(home, "launchd");
  for (const suffix of ["", ".guard"]) {
    const plist = readFileSync(join(dir, `${LABEL_PREFIX}.${id}${suffix}.plist`), "utf8");
    assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
    // `launchctl submit` is implicitly keep-alive: a job that EXITS 0 came back every
    // 10 s, and a guard that stands down by exiting 0 came back forever.
    assert.doesNotMatch(plist, /KeepAlive/, `${suffix}: KeepAlive is what respawned the guard`);
    // The engine `splash-ctl up` starts is a grandchild of this job — `nohup … &` ignores
    // SIGHUP but stays in the process group — and launchd's default false kills the group
    // when the job exits. The second live swap logged `restored` and lost the engine in
    // the same second; this key is why it no longer does.
    assert.match(plist, /<key>AbandonProcessGroup<\/key><true\/>/,
      `${suffix}: without it, the job exiting takes the engine down with it`);
    assert.match(plist, new RegExp(`<key>PATH</key><string>[^<]*${FAKE_BIN.replace(/[/]/g, "\\/")}`),
      "the job must inherit a PATH where `command -v splash` resolves");
    assert.match(plist, /<string>guard<\/string>|<string>run<\/string>/);
  }
});

test("the job spec carries the submitting shell's KAPITSA_HOME, and omits it when unset", async () => {
  // kapitsa resolves its model catalog through KAPITSA_HOME, and a launchd job inherits
  // none of the submitting shell's env: a box that moved its kapitsa home out of
  // ~/.cache/kapitsa cold-starts the ED against an empty default home and re-downloads
  // the model instead of serving the one on disk (measured: r-2026-12-18-174420). The
  // plist must carry the recorded value, exactly as it carries PATH.
  const kh = join(root, "weights-kapitsa");
  const r = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist", KAPITSA_HOME: kh } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const dir = join(home, "launchd");
  for (const suffix of ["", ".guard"]) {
    const plist = readFileSync(join(dir, `${LABEL_PREFIX}.${id}${suffix}.plist`), "utf8");
    assert.match(plist, new RegExp(`<key>KAPITSA_HOME</key><string>${kh.replace(/[/]/g, "\\/")}`),
      `${suffix}: the job must inherit the KAPITSA_HOME the submitting shell had`);
  }
  // Drive the first request to a terminal phase — an open `requested` one makes the next
  // ask refuse ("a swap is already in flight"), the same way the duplicate-run case runs
  // its request to done before asking again.
  assert.equal((await pibar(["run", id])).status, 0);
  // Unset on the submitting shell -> no key, and the job falls to kapitsa's own default.
  const r2 = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist", KAPITSA_HOME: "" } });
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  const id2 = requestId(r2.stdout);
  const plist2 = readFileSync(join(dir, `${LABEL_PREFIX}.${id2}.plist`), "utf8");
  assert.doesNotMatch(plist2, /<key>KAPITSA_HOME<\//,
    "an unset KAPITSA_HOME writes no key — the job keeps kapitsa's default home");
});

test("a duplicate run on a finished request touches no engine verb", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  assert.equal(readState(id).phase, "done");
  const before = verbs().length;
  const r = await pibar(["run", id]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /already reads done — nothing to run, and no engine verb/);
  assert.equal(verbs().length, before,
    "a respawned conductor stopped EM as its first verb — that is how the box lost its engine");
});

test("the hold file makes every verb refuse and touch nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = verbs().length;
  writeFileSync(join(home, "hold"), "held by hand — the box is mine now\n");
  for (const args of [["run", id], ["guard", id], ["restore"], ["doctor", "--fix"]]) {
    const r = await pibar(args);
    assert.equal(r.status, 7, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /HELD/);
  }
  assert.equal(verbs().length, before, "held means the engine is not pibar's to touch");
  // The dry run is NOT exempt any more, and the reason is the measures: a dry
  // run runs the repo's gate and writes a handoff, so it is a verb like every other one and
  // `hold` refuses it. "It touches nothing" was the premise of the old assertion, and the
  // premise is gone. The read-only answers are `status`, the logs, and the linter.
  const dry = await pibar(["ask", "--dry-run"]);
  assert.equal(dry.status, 7, "a dry run ran the gate and wrote a file while the box was held");
  assert.match(dry.stdout, /HELD/);
  assert.equal(verbs().length, before, "and it still did not touch the engine on the way out");

  // The hold rule's last door: the pen's writer runs the repo's GATE — the repo's commands
  // are "yours" — so held refuses it too, before the gate or a byte. `ask` was never the
  // leak (it is refused at its own door); the writer was.
  const handoffDir = join(home, "handoff");
  const writtenBefore = existsSync(handoffDir) ? readdirSync(handoffDir).sort() : [];
  const pen = await pibar(["handoff", "--body", taskFile, "--repo", root]);
  assert.equal(pen.status, 7, `the pen wrote under a held box: ${pen.stdout}${pen.stderr}`);
  assert.match(pen.stdout, /HELD/);
  assert.match(pen.stdout, /runs nothing of yours/,
    "the shared HELD line says engine and job; the pen's line names the gate");
  const writtenAfter = existsSync(handoffDir) ? readdirSync(handoffDir).sort() : [];
  assert.deepEqual(writtenAfter, writtenBefore, "no handoff and no receipt while held");

  // The linter writes nothing and runs none of the repo's commands — it stays available.
  const lint = await pibar(["handoff", "example"]);
  assert.equal(lint.status, 0, `lint refused under hold: ${lint.stdout}${lint.stderr}`);
  assert.equal(verbs().length, before, "and the whole excursion touched no engine");
});

test("past the restore bound pibar gives up instead of looping", async () => {
  const id = requestId((await pibar(["ask"], { env: { PIBAR_ATTEMPTS: "1" } })).stdout);
  assert.equal((await pibar(["run", id], { env: { FAKE_UP_FAILS: "1" } })).status, 1);
  assert.equal(readState(id).phase, "failed");
  assert.match(readLog(id), /\[attempt 1\/1\]/);

  const before = verbs().length;
  const r = await pibar(["restore"]);
  assert.match(r.stdout, /GIVE UP  the restore bound \(1\) is spent/);
  assert.match(r.stdout, /pibar will not touch the/);
  assert.equal(verbs().length, before, "past the bound there are no more engine verbs, ever");
  assert.equal(readState(id).phase, "failed", "the give-up does not rewrite a terminal phase");
});

test("an engine on neither leg is not pibar's to stop", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  serve("someone/Else-GGUF:Q8_0"); // the operator started this by hand
  const before = verbs().length;
  const r = await pibar(["restore"]);
  assert.match(r.stdout, /NOT MINE TO STOP/);
  assert.deepEqual(verbs().slice(before).filter((v) => ["stop", "restart", "up"].includes(v)), [],
    "the restore path killed the operator's server in the incident; it may never again");
});

test("run re-checks the port before its first verb — a hand-started engine stays up", async () => {
  // The pre-flight runs in `ask`; the swap runs in a job. The gap is where the operator's
  // own server used to get stopped, because `stop EM` is the first verb a run issues.
  const id = requestId((await pibar(["ask"])).stdout);
  serve("someone/Else-GGUF:Q8_0");
  const r = await pibar(["run", id]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /NOT MINE TO STOP/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "it must stand down BEFORE the stop, not undo the stop afterwards");
  assert.equal(readState(id).phase, "failed", "the request is closed out, not left stalled");
});

// ------------------------------------------- the process-group incident, 2026-11-25
// The second live swap did everything right — stop, settle, ED up, dummy turn, ED down,
// EM up, resume line — and the engine died in the same second the job exited, because
// launchd killed the job's process group and `splash-ctl up` leaves the engine in it.
// The plist key is the fix; these two cases are the two observers that must not take a
// ready answer on faith.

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

