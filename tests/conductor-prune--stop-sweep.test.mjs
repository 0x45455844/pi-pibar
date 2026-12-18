/**
 * the label teardown: who prune may boot out, and whose transcripts it keeps.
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
const bootouts = (text) =>
  [...text.matchAll(/cmd=launchctl-bootout arg=gui\/\d+\/(\S+)/g)].map((m) => m[1]);


async function pruneSweep(id, patch) {
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const label = `${LABEL_PREFIX}.${id}`;
  writeState(id, await patch(readState(id)));
  const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
  const mark = callsText().length;
  const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const after = callsText().slice(mark);
  assert.match(after, /cmd=launchctl-list/, "the sweep really looked at the registrations");
  return { label, second, kept: bootouts(after).filter((l) => l === label || l === `${label}.guard`) };
}
import { mkdirSync } from "node:fs";

const stopDirOf = () => join(home, "state", "stop");
const stopWrite = (name, text) => {
  mkdirSync(stopDirOf(), { recursive: true });
  writeFileSync(join(stopDirOf(), name), text);
};
const returnDirOf = () => join(home, "state", "return");
const returnWrite = (name, text) => {
  mkdirSync(returnDirOf(), { recursive: true });
  writeFileSync(join(returnDirOf(), name), text);
};

test("the sweep takes a dead sid's registration and its terminal request, and keeps the receipts", async () => {
  const dead = await deadPid();
  writeState("r-2026-12-16-000001", { phase: "done" });
  stopWrite("agent.dead-sid", `{"pid":${dead}}\n`);
  stopWrite("request.dead-sid", '{"id":"r-2026-12-16-000001","wait_s":120}\n');
  stopWrite("request.dead-sid.consumed", '{"id":"r-2026-12-16-000001","wait_s":120}\n');
  stopWrite("draft.dead-sid.restored", "half a thought\n");
  stopWrite("response.dead-sid", '{"state":"stopped","request_id":"r-2026-12-16-000001"}\n');

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(stopDirOf(), "agent.dead-sid")), "the dead registration goes");
  assert.ok(!existsSync(join(stopDirOf(), "request.dead-sid")), "the dead letter goes once its record is terminal");
  assert.ok(existsSync(join(stopDirOf(), "request.dead-sid.consumed")),
    "the receipt of a request that fired survives — .consumed is not the accumulator");
  assert.ok(existsSync(join(stopDirOf(), "draft.dead-sid.restored")),
    "a draft is user content — the RESULT .md doctrine, a prune never eats it");
  assert.ok(existsSync(join(stopDirOf(), "response.dead-sid")),
    "the observation of a leg that died before its cleanup survives as evidence");
  assert.match(r.stdout, /removed \S*agent\.dead-sid/);
  assert.match(r.stdout, /removed \S*request\.dead-sid \(request done is terminal\)/);
  assert.match(r.stdout, /state-dir file\(s\) removed/);
});
test("a dead sid's request survives while its record reads non-terminal — the stop phase is the parent dying BY DESIGN", async () => {
  const dead = await deadPid();
  writeState("r-2026-12-16-000002", { phase: "running" });
  stopWrite("agent.in-flight", `{"pid":${dead}}\n`);
  stopWrite("request.in-flight", '{"id":"r-2026-12-16-000002","wait_s":120}\n');

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(stopDirOf(), "agent.in-flight")), "the registration is inert clutter whatever the phase");
  assert.ok(existsSync(join(stopDirOf(), "request.in-flight")),
    "pid-dead cannot tell a mid-stop-phase request from a gone-for-good one — the record is the witness");
  assert.match(r.stdout, /keeping \S*request\.in-flight: its request reads no terminal record/);
});
test("a request naming no record stays — no fact, no deletion", async () => {
  const dead = await deadPid();
  stopWrite("agent.orphan-request", `{"pid":${dead}}\n`);
  stopWrite("request.orphan-request", '{"id":"r-2026-12-16-999999","wait_s":120}\n');

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(stopDirOf(), "agent.orphan-request")));
  assert.ok(existsSync(join(stopDirOf(), "request.orphan-request")),
    "a request whose record was never written names no leg — the sweep keeps what it cannot judge");
  assert.match(r.stdout, /keeping \S*request\.orphan-request/);
});
test("a live sid keeps everything keyed to it, even a request whose record is terminal", async () => {
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    writeState("r-2026-12-16-000003", { phase: "done" });
    stopWrite("agent.lives-sid", `{"pid":${child.pid}}\n`);
    stopWrite("request.lives-sid", '{"id":"r-2026-12-16-000003","wait_s":120}\n');
    stopWrite("draft.lives-sid", "unsent work\n");

    const r = await pibar(["prune"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(stopDirOf(), "agent.lives-sid")), "the pid is alive — the registration is a fact, not clutter");
    assert.ok(existsSync(join(stopDirOf(), "request.lives-sid")),
      "the pid gate comes first: a live session's files are protocol, whatever its records read");
    assert.ok(existsSync(join(stopDirOf(), "draft.lives-sid")));
    assert.match(r.stdout, /keeping \S*agent\.lives-sid: pid \d+ is alive/);
  } finally {
    child.kill();
  }
});
test("a registration with no readable pid is kept and named, and a request with no agent file is never visited", async () => {
  stopWrite("agent.corrupt", "not json at all\n");
  stopWrite("request.no-anchor", '{"id":"r-2026-12-16-000004","wait_s":120}\n');

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(stopDirOf(), "agent.corrupt")), "no pid means no fact means no deletion");
  assert.match(r.stdout, /keeping \S*agent\.corrupt: no pid to witness/);
  assert.ok(existsSync(join(stopDirOf(), "request.no-anchor")),
    "the registration is the anchor: a request with none is out of the sweep's sight, not its sentence");
});
