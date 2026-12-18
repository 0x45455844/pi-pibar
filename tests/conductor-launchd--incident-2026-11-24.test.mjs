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
