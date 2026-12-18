/**
 * The evidence half of the label teardown: whose pane transcripts and resume
 * claims prune keeps, and the pane capture the finished leg turns off.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";

test("pibar prune takes a finished leg's transcript and claim and leaves a swap in flight alone", async () => {
  const done = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", done], { env: sdEnv() })).status, 0);
  const files = {
    log: join(home, "result", `${done}.sd.log`),
    claim: join(home, "state", `${done}.resume-claim`),
    result: join(home, "result", `${done}.md`),
  };
  writeFileSync(files.log, "the leg's whole pane\n");
  writeFileSync(files.claim, "");
  // A takeover round killed between its temp and its replace leaves the temp behind;
  // the prune is the only verb that eats it.
  const claimTemp = `${files.claim}.99991`;
  writeFileSync(claimTemp, "99991\n");
  assert.ok(existsSync(files.result), "the leg wrote its RESULT — the thing a prune must survive");

  // A second request, asked and never run: not terminal, so not disk yet.
  const flight = requestId((await pibar(["ask"])).stdout);
  const held = {
    log: join(home, "result", `${flight}.sd.log`),
    claim: join(home, "state", `${flight}.resume-claim`),
  };
  writeFileSync(held.log, "still writing\n");
  writeFileSync(held.claim, "");

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`removed .*${done}\\.sd\\.log`));
  assert.match(r.stdout, new RegExp(`removed .*${done}\\.resume-claim`));
  assert.ok(!existsSync(claimTemp), "a takeover round's temp file is disk no more");
  assert.ok(!existsSync(files.log) && !existsSync(files.claim),
    "a finished leg's transcript and claim are disk no more");
  assert.ok(existsSync(files.result), "the RESULT survives its own prune");
  assert.match(r.stdout, new RegExp(`keeping ${flight}: not terminal`));
  assert.ok(existsSync(held.log) && existsSync(held.claim), "a swap in flight is never touched");
});
test("pibar prune keeps the files of a finished request whose process is still alive", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  writeState(id, { ...readState(id), pids: [process.pid] }); // this process: alive by definition
  const log = join(home, "result", `${id}.sd.log`);
  const claim = join(home, "state", `${id}.resume-claim`);
  writeFileSync(log, "pane\n");
  writeFileSync(claim, "");
  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`keeping ${id}: pid ${process.pid} is alive`));
  assert.ok(existsSync(log) && existsSync(claim), "a live process still owns its files");
});
test("pibar prune --dry-run names the files and deletes nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  const log = join(home, "result", `${id}.sd.log`);
  const claim = join(home, "state", `${id}.resume-claim`);
  writeFileSync(log, "pane\n");
  writeFileSync(claim, "");
  const r = await pibar(["prune", "--dry-run"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`would remove .*${id}\\.sd\\.log`));
  assert.match(r.stdout, /nothing was deleted/);
  assert.ok(existsSync(log) && existsSync(claim), "a dry run that deletes is not a dry run");
});
test("pibar doctor names the pane transcripts and points at the prune", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0);
  writeFileSync(join(home, "result", `${id}.sd.log`), "pane\n");
  const r = await pibar(["doctor"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /disk: \d+ pane transcript\(s\), \d+ KB under .*\/result/);
  assert.match(r.stdout, /pibar prune --dry-run/);
});
