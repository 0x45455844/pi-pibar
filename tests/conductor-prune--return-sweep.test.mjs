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

test("a dead parent gives back its receipts, in the same pass as its registration", async () => {
  const dead = await deadPid();
  stopWrite("agent.dead-ret", `{"pid":${dead}}\n`);
  returnWrite("msg.dead-ret.consumed", "the brief that was injected\n");
  returnWrite("response.dead-ret", '{"state":"injected","at_ms":1,"msg_bytes":7}\n');

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(returnDirOf(), "msg.dead-ret.consumed")),
    "the consumed brief goes once no parent lives");
  assert.ok(!existsSync(join(returnDirOf(), "response.dead-ret")),
    "the injection receipt goes — the conductor never reads it and the parent's transcript holds the message");
  assert.ok(!existsSync(join(stopDirOf(), "agent.dead-ret")), "the registration goes with it");
  assert.match(r.stdout, /removed \S*msg\.dead-ret\.consumed/);
  assert.match(r.stdout, /removed \S*response\.dead-ret/);
});
test("orphan receipts go with no registration at all — absence is the fact that no parent lives", async () => {
  returnWrite("msg.orphan-ret.consumed", "an old brief\n");
  returnWrite("response.orphan-ret", '{"state":"injected","at_ms":1,"msg_bytes":3}\n');

  const r = await pibar(["prune"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(returnDirOf(), "msg.orphan-ret.consumed")),
    "a live parent always registers, so no registration means no parent — the backlog this clause reaps");
  assert.ok(!existsSync(join(returnDirOf(), "response.orphan-ret")));
  assert.match(r.stdout, /removed \S*msg\.orphan-ret\.consumed/);
});
test("a live parent keeps its receipts, and a corrupt registration keeps them too", async () => {
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    stopWrite("agent.live-ret", `{"pid":${child.pid}}\n`);
    returnWrite("msg.live-ret.consumed", "fresh brief\n");
    returnWrite("response.live-ret", '{"state":"injected","at_ms":1,"msg_bytes":3}\n');
    stopWrite("agent.corrupt-ret", "not json at all\n");
    returnWrite("msg.corrupt-ret.consumed", "brief of a guessable fate\n");

    const r = await pibar(["prune"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(returnDirOf(), "msg.live-ret.consumed")),
      "the parent is alive — its receipts are recent protocol, whatever their age");
    assert.ok(existsSync(join(returnDirOf(), "response.live-ret")));
    assert.match(r.stdout, /keeping \S*msg\.live-ret\.consumed: the parent pid \d+ is alive/);
    assert.ok(existsSync(join(returnDirOf(), "msg.corrupt-ret.consumed")),
      "no pid means no fact means no deletion — the stop dir's rule rides along");
    assert.match(r.stdout, /keeping \S*msg\.corrupt-ret\.consumed: its registration names no pid/);
  } finally {
    child.kill();
  }
});
test("a pending msg is never touched, and the writer-dead temps go", async () => {
  const dead = await deadPid();
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    stopWrite("agent.pending-ret", `{"pid":${dead}}\n`);
    returnWrite("msg.pending-ret", "a brief awaiting its resume\n");
    returnWrite("response.pending-ret.writing-999999", '{"pid":999999}\n'); // writer dead
    returnWrite(`response.fresh-ret.writing-${child.pid}`, '{"x":1}\n'); // a live writer may still rename

    const r = await pibar(["prune"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(returnDirOf(), "msg.pending-ret")),
      "the conductor writes the msg while the parent is dead BY DESIGN — pid-dead cannot tell that from gone-for-good");
    assert.ok(!existsSync(join(returnDirOf(), "response.pending-ret.writing-999999")),
      "a dead writer's temp is garbage: the rename either happened or it did not");
    assert.ok(existsSync(join(returnDirOf(), `response.fresh-ret.writing-${child.pid}`)),
      "a live writer's temp is microseconds old — kept");
    assert.match(r.stdout, /removed \S*response\.pending-ret\.writing-999999 \(writer 999999 is dead\)/);
  } finally {
    child.kill();
  }
});
test("the return sweep's dry run names the receipts and deletes nothing", async () => {
  returnWrite("msg.dry-ret.consumed", "brief\n");
  returnWrite("response.dry-ret", '{"state":"injected","at_ms":1,"msg_bytes":1}\n');

  const r = await pibar(["prune", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(returnDirOf(), "msg.dry-ret.consumed")), "dry run deletes nothing");
  assert.ok(existsSync(join(returnDirOf(), "response.dry-ret")));
  assert.match(r.stdout, /would remove \S*msg\.dry-ret\.consumed/);
  assert.match(r.stdout, /would remove \S*response\.dry-ret\b/);
  assert.match(r.stdout, /state-dir file\(s\) would go/);
});
test("the sweep's dry run names every file and deletes nothing, and the writer-dead temps go", async () => {
  const dead = await deadPid();
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    stopWrite("agent.dry-sid", `{"pid":${dead}}\n`);
    stopWrite("request.dry-sid.writing-999999", '{"pid":1}\n'); // a temp whose writer is dead
    stopWrite(`agent.dry-sid.writing-${child.pid}`, '{"pid":1}\n'); // a temp a LIVE writer may still rename
    stopWrite("agent.live-writer", `{"pid":${child.pid}}\n`);

    const r = await pibar(["prune", "--dry-run"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(stopDirOf(), "agent.dry-sid")), "dry run deletes nothing");
    assert.ok(existsSync(join(stopDirOf(), "agent.dry-sid.writing-" + child.pid)));
    assert.match(r.stdout, /would remove \S*agent\.dry-sid\b/);
    assert.match(r.stdout, /would remove \S*request\.dry-sid\.writing-999999 \(writer 999999 is dead\)/);
    assert.match(r.stdout, /keeping \S*agent\.dry-sid\.writing-\d+: pid \d+ is alive/);
    assert.match(r.stdout, /nothing was deleted/);
  } finally {
    child.kill();
  }
});
