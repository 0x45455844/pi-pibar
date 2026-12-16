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


// ------------------------------------------------------- the label teardown
// `run` used to boot out its OWN label as its last act. Booting a label out kills a
// RUNNING job and its process group, so the conductor killed itself on the live box and
// took the engine's group with it. Asking who boots whose job out needs the REAL submit
// path, so these cases bring their own launchctl (tests/fake-bin/launchctl): with
// PIBAR_SUBMIT=none, `job_remove` returns before it ever reaches launchd.

const bootouts = (text) =>
  [...text.matchAll(/cmd=launchctl-bootout arg=gui\/\d+\/(\S+)/g)].map((m) => m[1]);


test("a finished run boots out no label, and the next ask prunes the finished ones", async () => {
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  const label = `${LABEL_PREFIX}.${id}`;
  const esc = label.replace(/\./g, "\\.");

  // The seam is live before anything is asserted, and it names the SANDBOX plist: with a
  // submit that never happened, "no bootout happened" would be true of a run that never
  // got here — and PIBAR_LAUNCHCTL is what makes this case incapable of touching the
  // operator's real gui domain even if PATH resolves `launchctl` to the real client.
  const homeEsc = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(callsText(), new RegExp(`cmd=launchctl-bootstrap arg=gui/\\d+ arg=${homeEsc}/launchd/${esc}\\.plist`),
    "the case has to be on the real submit path, against the sandbox's own job spec");
  assert.deepEqual(bootouts(callsText()).filter((l) => l === label || l === `${label}.guard`).sort(),
    [label, `${label}.guard`],
    "ask pre-boots the labels it is about to submit; that is a dead registration, not the bug");

  const mark = callsText().length;
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);
  assert.deepEqual(bootouts(callsText().slice(mark)), [],
    "the run job booting out its own label is what killed the conductor and its group");

  // The next request sweeps the finished one's registrations away, so a swap does not
  // leave two jobs registered until someone thinks to run `doctor --clean`. Its own two
  // labels are pre-booted by `job_submit` on the way in, so they are filtered out: this
  // assertion is about the PREVIOUS request.
  const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
  const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const finished = bootouts(callsText().slice(mark)).filter((l) => !l.includes(requestId(second.stdout)));
  assert.deepEqual(finished.sort(), [label, `${label}.guard`],
    "a finished request's labels are pruned by the next ask");
});

test("a prune never boots a label whose lease is held by a live process", async () => {
  // The shape the phase-only rule gets wrong: the guard's post-run verify holds a FORCED
  // lease while it restores EM, and the phase never leaves `done`. Booting that label out
  // kills the guard and its process group — the engine it just brought back goes with it.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  const label = `${LABEL_PREFIX}.${id}`;
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);

  // A REAL lease file, not a lease patched into the base: the holder the prune has to
  // respect lives in `<id>.lease` now, and a case that only ever wrote the legacy shape
  // would leave the file path untested.
  const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
  child.unref();
  try {
    assert.equal(stateRun(["lease", join(home, "state", `${id}.json`),
      `guard/${child.pid}`, "60", "--force"]).status, 0);
    const list = `-\t0\t${label}\n-\t0\t${label}.guard\n`;
    const mark = callsText().length;
    const second = await pibar(["ask"], { env: { ...submit, FAKE_LAUNCHCTL_LIST: list } });
    assert.equal(second.status, 0, second.stdout + second.stderr);
    const after = callsText().slice(mark);
    assert.match(after, /cmd=launchctl-list/, "the sweep really looked at the registrations");
    assert.deepEqual(bootouts(after).filter((l) => l === label || l === `${label}.guard`), [],
      "a terminal request with a LIVE lease holder is not a finished one");
  } finally {
    child.kill();
  }

});

// The prune sweep over a written state: patch the finished request's record into the
// shape the case is about, list its two labels as still registered, and hand back the
// next `ask` and the labels it booted out.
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

test("a prune keeps a label whose record names a process that has not exited", async () => {
  // The lease is released BEFORE the process exits. `run` writes `done`, releases,
  // returns; the guard's verify releases and returns. In the milliseconds between, the
  // record reads terminal with `lease.holder` empty over a process still alive IN THE
  // JOB'S GROUP — so a holder-only liveness read calls it idle and the bootout kills the
  // group the engine sits in. The state shape is writable, so the case does not chase the
  // timing: it writes the shape and reads the prune. Each row names a process the record
  // has to be able to point at once the lease is gone.
  // These rows are also the LEGACY-COMPAT read: a record with no `pids` list at
  // all — one an older pibar wrote — has to be kept alive by its scalars alone.
  const rows = [
    ["run.pid", (state, pid) => ({ ...state, run: { ...state.run, pid } }),
      "a terminal request whose conductor process has not exited is not a finished one"],
    ["lease.released_by", (state, pid) => ({ ...state, lease: { ...state.lease, released_by: pid } }),
      "the guard releases the lease and only then returns, and run.pid is the RUN's pid — long dead by the verify"],
    ["guard.pid", (state, pid) => ({ ...state, guard: { pid } }),
      "the guard's stand-down path verifies the port LEASELESS, so for its whole last stretch it is named nowhere but here"],
  ];
  for (const [field, patch, why] of rows) {
    const submit = { PIBAR_SUBMIT: "launchctl" };
    const id = requestId((await pibar(["ask"], { env: submit })).stdout);
    assert.equal((await pibar(["run", id], { env: submit })).status, 0);
    // A live child stands in for the conductor that has not exited yet, named in the
    // field under test exactly as the real conductor names itself (`st_set run.pid=$$`).
    const child = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
    child.unref();
    try {
      const sweep = await pruneSweep(id, async (state) => patch({
        ...state,
        lease: { ...state.lease, holder: "", expires_at: 0 },
        run: { ...state.run, pid: await deadPid() },
      }, child.pid));
      assert.deepEqual(sweep.kept, [], `holder empty, ${field} a live pid: ${why}`);
      assert.match(sweep.second.stdout,
        new RegExp(`keeping ${sweep.label.replace(/\./g, "\\.")}[^\n]*${child.pid}`),
        `${field}: the prune has to say WHY it kept the label, naming the live pid it saw`);
    } finally {
      child.kill();
    }
  }
});

test("a prune keeps the label of a live guard that every scalar names a dead process for", async () => {
  // Two guards on one request. The second one's `st_set guard.pid=$$`
  // overwrites the first one's stamp — and the first is the one still watching the port,
  // because the shorter `PIBAR_VERIFY_S` or another branch lets the second finish first.
  // Now every scalar in the record names a process that has EXITED while a live process
  // runs under the label, named only in `pids`. A single-field read finds nobody alive
  // and boots the label out, which kills the surviving observer and the engine group it
  // just brought back.
  //
  // It fails against the scalar-only read by construction: the precondition assert below is
  // the old read's whole view, and every pid in it is dead.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);

  const first = spawn("/bin/sleep", ["120"], { stdio: "ignore" }); // the guard still alive
  first.unref();
  try {
    const gone = await deadPid(); // the second guard, which stamped over it and exited
    const sweep = await pruneSweep(id, (state) => ({
      ...state,
      pids: [first.pid, gone],
      lease: { holder: "", expires_at: 0, released_by: gone },
      run: { ...state.run, pid: gone },
      guard: { pid: gone },
    }));
    const written = readState(id);
    const scalars = [written.lease.holder, written.lease.released_by, written.run.pid, written.guard.pid];
    // The precondition IS the scalar-only read's whole view: four fields, every one of them a
    // process that has exited.
    assert.deepEqual(scalars.filter((one) => String(one).split("/").pop() === String(first.pid)), [],
      `the case is only worth running if no scalar names the live guard: ${JSON.stringify(scalars)}`);
    assert.deepEqual(sweep.kept, [],
      `every scalar names a dead pid and only \`pids\` names ${first.pid}: both labels must survive`);
    assert.match(sweep.second.stdout,
      new RegExp(`keeping ${sweep.label.replace(/\./g, "\\.")}[^\n]*${first.pid}`),
      "the prune says which process it found alive, wherever in the record it found it");
  } finally {
    first.kill();
  }
});

test("a prune boots the label of a finished request whose every recorded pid is dead", async () => {
  // The other side of liveness: keeping a live pid must not turn into never pruning. The pids
  // a finished request recorded stay in the file after its processes are gone, so the
  // liveness read has to answer "dead" on every one of them and let the sweep through.
  const submit = { PIBAR_SUBMIT: "launchctl" };
  const id = requestId((await pibar(["ask"], { env: submit })).stdout);
  assert.equal((await pibar(["run", id], { env: submit })).status, 0);
  const gone = await deadPid();
  const sweep = await pruneSweep(id, (state) => ({
    ...state,
    lease: { ...state.lease, holder: "", expires_at: 0, released_by: gone },
    run: { ...state.run, pid: gone },
    guard: { pid: gone },
  }));
  assert.deepEqual(sweep.kept.sort(), [sweep.label, `${sweep.label}.guard`],
    `a finished request whose run.pid (${gone}) is dead is still a finished request`);
});

test("a PATH with XML metacharacters still yields a plist launchd can parse", async () => {
  const r = await pibar(["ask"], { env: { PIBAR_SUBMIT: "plist", PIBAR_PATH: `/opt/&<x>:/bin:${FAKE_BIN}:/bin:/usr/bin` } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const plist = join(home, "launchd", `${LABEL_PREFIX}.${id}.plist`);
  const lint = spawnSync("/usr/bin/plutil", ["-lint", plist], { encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  assert.match(readFileSync(plist, "utf8"), /\/opt\/&amp;&lt;x&gt;:\/bin/);
});

// The disk a finished leg leaves behind. `run` pipes the pane into
// `result/<id>.sd.log`, and the return leaves `<id>.resume-claim` beside the record, and
// nothing has ever removed either — `doctor --clean` swept labels and never named
// `result/`. The rule is the label prune's own: TERMINALITY plus LIVENESS, never an age,
// because an age deletes the leg you are arguing with and keeps the one still writing.
// The RESULT `.md` is never a target: a prune that can eat it is a prune that can lose a
// review.

// ---------------------------------------------------------- the stop-dir sweep
// `state/stop/` accumulates: every pi session registers `agent.<sid>` at
// session_start and nothing ever removed it. The sweep rides `pibar prune`, and
// the witness is the registration's OWN pid — never an age — with the request's
// own RECORD as the witness for the one file that could still act. These cases
// pin both halves: what a dead sid gives back, and what it never gives back.

import { mkdirSync } from "node:fs";

const stopDirOf = () => join(home, "state", "stop");
const stopWrite = (name, text) => {
  mkdirSync(stopDirOf(), { recursive: true });
  writeFileSync(join(stopDirOf(), name), text);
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

// ------------------------------------------------------- the return-dir sweep
// `state/return/` accumulates the receipts of the bare resume: every return leg
// leaves `msg.<sid>.consumed` + `response.<sid>` keyed by the PARENT's sid, and
// nothing ever removed them. The witness is the parent's stop registration — the
// same sid — and a MISSING registration is itself the fact: pibar ships as a pi
// package, every session registers at session_start, so absence means no parent
// lives. A pending (unconsumed) `msg.<sid>` is never touched: the conductor
// writes it while the parent is dead BY DESIGN — the return leg resumes it.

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
