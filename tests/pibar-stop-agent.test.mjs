/**
 * pibar-stop — the polite self-stop agent (PM3.e), pinned at the factory.
 *
 * The four files under state/stop/ are the whole contract, so the suite drives
 * `createStopAgent` directly with injected clock and editor seams: what the
 * agent writes, what it refuses, and what survives a shutdown. The pi wiring
 * (the default export) is thin and is pinned end to end by the conductor's own
 * cases in conductor-swap.test.mjs, which play the conductor half.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert";
import {
  existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStopAgent, stopDir, POLL_MS_DEFAULT, WAIT_S_DEFAULT } from "../extensions/pibar-stop.js";

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "pibar-stop-"));
  return dir;
};

// Every agent the suite builds, torn down after each test: `start()` holds a
// REAL interval, and one left alive keeps the runner waiting on a handle no
// test asked it to wait on.
const live = [];
afterEach(() => { while (live.length) live.pop().shutdownAll(); });
const track = (agent) => { live.push(agent); return agent; };

/** A fake editor + clock. `editor` is what getEditorText answers; the agent's
 *  wait loop is driven by `tick`, so a busy test runs in zero wall time. */
const harness = (sid, { editor = "" } = {}) => {
  const dir = fresh();
  const calls = { shutdown: 0, notices: [], restored: [] };
  let t = 0;
  const agent = track(createStopAgent({
    sessionId: sid,
    dir,
    getEditorText: () => editor,
    setEditorText: (text) => calls.restored.push(text),
    shutdown: () => { calls.shutdown += 1; },
    notify: (m) => calls.notices.push(m),
    now: () => t,
    sleep: async (ms) => { t += ms; },
    pollMs: 5,
  }));
  return { agent, dir, calls, paths: agent._paths, advance: (ms) => { t += ms; }, setEditor: (v) => { editor = v; } };
};

const write = (file, obj) => writeFileSync(file, typeof obj === "string" ? obj : `${JSON.stringify(obj)}\n`);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

// ---------------------------------------------------------------- the root and the keying

test("the stop root is the conductor's own default, and env moves both together", () => {
  assert.equal(stopDir({}), join(process.env.HOME, "Library", "Application Support", "pibar", "state", "stop"),
    "the agent's default must BE pibar's default — a drifted root is an agent no conductor ever sees");
  assert.equal(stopDir({ PIBAR_HOME: "/tmp/x" }), join("/tmp/x", "state", "stop"));
});

test("registration is keyed by session id, and a sentinel for another session is invisible", async () => {
  const a = harness("sess-a");
  const b = harness("sess-b");
  a.agent.start();
  b.agent.start();
  assert.ok(existsSync(join(a.dir, "agent.sess-a")));
  assert.ok(existsSync(join(b.dir, "agent.sess-b")));

  // The same directory, two sessions: a request addressed to A must not stop B.
  const shared = fresh();
  const ha = harness("sess-a");
  const hb = harness("sess-b");
  // Re-point both at one directory by rebuilding them there.
  const mk = (sid) => track(createStopAgent({
    sessionId: sid, dir: shared,
    getEditorText: () => "", setEditorText: () => {}, shutdown: () => {},
    now: () => 0, sleep: async () => {}, pollMs: 5,
  }));
  const ga = mk("sess-a");
  const gb = mk("sess-b");
  ga.start(); gb.start();
  write(join(shared, "request.sess-a"), { id: "r-1", wait_s: 1 });
  await ga._checkRequest();
  await gb._checkRequest();
  assert.ok(existsSync(join(shared, "response.sess-a")), "A's own request answered by A");
  assert.ok(!existsSync(join(shared, "response.sess-b")), "B never acted on a request it does not own");
  rmSync(a.dir, { recursive: true, force: true }); rmSync(b.dir, { recursive: true, force: true }); rmSync(shared, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the stop protocol

test("an idle session with an empty editor stops at once, leaving no draft", async () => {
  const h = harness("sess-1");
  h.agent.start();
  write(h.paths.requestFile, { id: "r-2026", wait_s: 5 });
  await h.agent._checkRequest();
  assert.equal(h.calls.shutdown, 1, "the graceful exit was called");
  const resp = readJson(h.paths.responseFile);
  assert.equal(resp.state, "stopped");
  assert.equal(resp.request_id, "r-2026");
  assert.equal(resp.draft, null, "an empty editor owes no draft file");
  assert.ok(!existsSync(h.paths.draftFile));
  assert.ok(!existsSync(h.paths.requestFile), "the sentinel is consumed");
  assert.ok(existsSync(`${h.paths.requestFile}.consumed`), "consumed by rename, not delete");
});

test("a draft in the editor is saved to the sidecar BEFORE the stop", async () => {
  const h = harness("sess-2", { editor: "half a thought, unsent" });
  h.agent.start();
  write(h.paths.requestFile, { id: "r-3", wait_s: 5 });
  await h.agent._checkRequest();
  assert.equal(readFileSync(h.paths.draftFile, "utf8"), "half a thought, unsent");
  const resp = readJson(h.paths.responseFile);
  assert.equal(resp.state, "stopped");
  assert.equal(resp.draft, h.paths.draftFile, "the response names the sidecar the conductor logs");
  assert.equal(h.calls.shutdown, 1);
});

test("a request with no wait_s falls to the declared default bound", async () => {
  const h = harness("sess-4");
  h.agent.setBusy(true);
  h.agent.start();
  write(h.paths.requestFile, { id: "r-5" });
  await h.agent._checkRequest();
  assert.equal(readJson(h.paths.responseFile).waited_s, WAIT_S_DEFAULT);
});

test("the request is claimed by rename before any work: a second pass cannot stop twice", async () => {
  const h = harness("sess-6");
  h.agent.start();
  write(h.paths.requestFile, { id: "r-6", wait_s: 1 });
  await h.agent._checkRequest();
  await h.agent._checkRequest(); // the sentinel is gone; nothing happens
  assert.equal(h.calls.shutdown, 1, "one request, one shutdown");
});

test("a malformed sentinel is still a request to stop — the bound falls to the default", async () => {
  const h = harness("sess-7");
  h.agent.start();
  write(h.paths.requestFile, "not json at all");
  await h.agent._checkRequest();
  assert.equal(h.calls.shutdown, 1);
  assert.equal(readJson(h.paths.responseFile).state, "stopped");
});

// ---------------------------------------------------------------- the busy wait

test("a mid-generation stop waits for the settle, then exits — the folded PM3.d patience", async () => {
  // The settle flips INSIDE the injected sleep — the wait loop runs on the fake
  // clock, and a real-timer flip could never be observed by a loop that never
  // yields to the real one. Four fake polls in, the turn goes quiet.
  const dir = fresh();
  const calls = { shutdown: 0 };
  let t = 0;
  let polls = 0;
  let agent;
  agent = track(createStopAgent({
    sessionId: "sess-8", dir,
    getEditorText: () => "", setEditorText: () => {},
    shutdown: () => { calls.shutdown += 1; },
    now: () => t,
    sleep: async (ms) => { t += ms; polls += 1; if (polls === 4) agent.setBusy(false); },
    pollMs: 5,
  }));
  agent.start();
  agent.setBusy(true);
  write(join(dir, "request.sess-8"), { id: "r-8", wait_s: 30 });
  await agent._checkRequest();
  assert.equal(calls.shutdown, 1, "the stop landed once the session went quiet");
  assert.equal(readJson(join(dir, "response.sess-8")).state, "stopped");
  rmSync(dir, { recursive: true, force: true });
});

test("busy past the bound is a refusal: named, no exit forced, sentinel consumed", async () => {
  const h = harness("sess-9");
  h.agent.start();
  h.agent.setBusy(true);
  write(h.paths.requestFile, { id: "r-9", wait_s: 10 });
  await h.agent._checkRequest();
  const resp = readJson(h.paths.responseFile);
  assert.equal(resp.state, "busy", "the conductor's refusal names the observed state");
  assert.equal(resp.waited_s, 10);
  assert.equal(h.calls.shutdown, 0, "closing mid-thought is the guess PM3.e exists to remove");
  assert.ok(!existsSync(h.paths.requestFile));
});

// ---------------------------------------------------------------- the draft's journey

test("a saved draft returns to the editor at session_start, and is consumed only by a real restore", async () => {
  const h = harness("sess-10");
  write(h.paths.draftFile, "the thought that outlived the swap");
  h.agent.start();
  assert.deepEqual(h.calls.restored, ["the thought that outlived the swap"]);
  assert.ok(!existsSync(h.paths.draftFile), "restored drafts do not stack");
  assert.ok(existsSync(`${h.paths.draftFile}.restored`));
});

test("print mode (no editor seam) leaves the draft on disk — a restore that cannot run consumes nothing", async () => {
  const dir = fresh();
  const draft = join(dir, "draft.sess-11");
  writeFileSync(draft, "unsent");
  const agent = track(createStopAgent({
    sessionId: "sess-11", dir,
    getEditorText: () => "", setEditorText: undefined, shutdown: () => {},
    now: () => 0, sleep: async () => {}, pollMs: 5,
  }));
  agent.start();
  assert.ok(existsSync(draft), "the draft waits for an editor that can take it");
});

test("ANY shutdown with editor text saves it — quit, reload and SIGTERM alike", async () => {
  const h = harness("sess-12", { editor: "typed on the way out" });
  h.agent.start();
  h.agent.shutdownAll();
  assert.equal(readFileSync(h.paths.draftFile, "utf8"), "typed on the way out");

  const empty = harness("sess-13", { editor: "" });
  empty.agent.start();
  write(empty.paths.draftFile, "an earlier draft");
  empty.agent.shutdownAll();
  assert.equal(readFileSync(empty.paths.draftFile, "utf8"), "an earlier draft",
    "an empty editor never clobbers the sidecar");
});

// ---------------------------------------------------------------- the poller's life

test("the poller dies at shutdown and a fresh start revives it — a reload never stacks timers", async () => {
  const h = harness("sess-14");
  h.agent.start();
  h.agent.shutdownAll();
  write(h.paths.requestFile, { id: "r-dead", wait_s: 1 });
  await new Promise((r) => setTimeout(r, POLL_MS_DEFAULT + 30));
  assert.ok(!existsSync(h.paths.responseFile), "a dead poller answers nothing");

  // Reload: start again, and the poller is back — one, not two. The dead
  // request is cleared first: an OLD request is still a request (start answers
  // it — pinned in its own case), so leaving it would test the stale file, not
  // the timer.
  rmSync(h.paths.requestFile, { force: true });
  h.agent.start();
  write(h.paths.requestFile, { id: "r-alive", wait_s: 1 });
  const deadline = Date.now() + 3000;
  while (!existsSync(h.paths.responseFile) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  assert.ok(existsSync(h.paths.responseFile), "the revived poller answered");
  assert.equal(readJson(h.paths.responseFile).request_id, "r-alive");
  h.agent.shutdownAll();
});

test("a request that predates the session is answered at start — the sentinel may land mid-startup", async () => {
  const h = harness("sess-15");
  write(h.paths.requestFile, { id: "r-early", wait_s: 1 });
  h.agent.start(); // start checks once before the interval takes over
  assert.equal(h.calls.shutdown, 1);
  assert.equal(readJson(h.paths.responseFile).request_id, "r-early");
});