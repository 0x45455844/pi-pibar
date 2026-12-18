/**
 * pibar-return — the warm-return injector, pinned at the factory.
 *
 * The two files under state/return/ are the whole contract, so the suite drives
 * `createReturnAgent` directly with injected clock and send seams: what the agent
 * injects, when, and what the response records. The conductor half — writing
 * msg.<sid> before the bare resume line is delivered — is pinned by the conductor's
 * own cases (conductor-legs--polite-wait.test.mjs), which play the writer.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert";
import {
  existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReturnAgent, returnDir, INJECT_DELAY_MS_DEFAULT } from "../extensions/pibar-return.js";

const fresh = () => mkdtempSync(join(tmpdir(), "pibar-return-"));

// Every agent the suite builds, torn down after each test: `start()` holds a
// REAL timer, and one left alive keeps the runner waiting on a handle no
// test asked it to wait on.
const live = [];
afterEach(() => { while (live.length) live.pop().shutdownAll(); });
const track = (agent) => { live.push(agent); return agent; };

/** A fake pi + clock. `calls` records every sendUserMessage; the delay is
 *  injected short so the scheduling tests run in milliseconds. */
const harness = (sid, { delayMs = 5 } = {}) => {
  const dir = fresh();
  const calls = { sends: [], notices: [] };
  let t = 0;
  const agent = track(createReturnAgent({
    sessionId: sid,
    dir,
    sendUserMessage: (content, options) => { calls.sends.push({ content, options }); },
    notify: (m) => calls.notices.push(m),
    now: () => t,
    delayMs,
  }));
  return { agent, dir, calls, paths: agent._paths };
};

const write = (file, text) => writeFileSync(file, text);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the root and the keying

test("the return root is the conductor's own default, and env moves both together", () => {
  assert.equal(returnDir({}), join(process.env.HOME, "Library", "Application Support", "pibar", "state", "return"),
    "the agent's default must BE pibar's default — a drifted root is an agent no conductor ever sees");
  assert.equal(returnDir({ PIBAR_HOME: "/tmp/x" }), join("/tmp/x", "state", "return"));
});

test("a message is keyed by session id: a sentinel for another session is invisible", async () => {
  const shared = fresh();
  const mk = (sid) => track(createReturnAgent({
    sessionId: sid, dir: shared,
    sendUserMessage: () => {}, now: () => 0, delayMs: 1,
  }));
  const ga = mk("sess-a");
  const gb = mk("sess-b");
  write(join(shared, "msg.sess-a"), "a message for A\n");
  ga.start(); gb.start();
  await sleep(40);
  assert.ok(existsSync(join(shared, "msg.sess-a.consumed")), "A's own message consumed by A");
  assert.ok(existsSync(join(shared, "response.sess-a")), "A's injection recorded");
  assert.ok(!existsSync(join(shared, "msg.sess-b")), "B never wrote one");
  assert.ok(!existsSync(join(shared, "response.sess-b")), "B never acted on a message it does not own");
  rmSync(shared, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the injection

test("an idle session injects the message plain, and the response records it", async () => {
  const h = harness("sess-1");
  write(h.paths.msgFile, "Read the delegate RESULT at /r/x.md and continue from it.\n");
  h.agent.start();
  await sleep(40);
  assert.equal(h.calls.sends.length, 1, "exactly one injection");
  assert.equal(h.calls.sends[0].content, "Read the delegate RESULT at /r/x.md and continue from it.",
    "the trailing newline the conductor's printf added is not part of the message");
  assert.equal(h.calls.sends[0].options, undefined, "an idle session takes no deliverAs");
  const resp = readJson(h.paths.responseFile);
  assert.equal(resp.state, "injected");
  assert.equal(resp.msg_bytes, Buffer.byteLength(h.calls.sends[0].content));
  assert.ok(!existsSync(h.paths.msgFile), "the message is consumed");
  assert.ok(existsSync(`${h.paths.msgFile}.consumed`), "consumed by rename, not delete");
  assert.ok(h.calls.notices.length, "the session hears the message is in");
});

test("a busy session takes the message as a follow-up — queued, never dropped, never steering", async () => {
  const h = harness("sess-2");
  write(h.paths.msgFile, "the conductor's message");
  h.agent.setBusy(true); // agent_start fired: the operator typed ahead
  h.agent.start();
  await sleep(40);
  assert.equal(h.calls.sends.length, 1);
  assert.deepEqual(h.calls.sends[0].options, { deliverAs: "followUp" });
  assert.equal(readJson(h.paths.responseFile).state, "followUp");
});

test("the delay is the design: nothing is injected before it elapses", async () => {
  const h = harness("sess-3", { delayMs: 60 });
  write(h.paths.msgFile, "a message that must wait");
  h.agent.start();
  await sleep(15);
  assert.equal(h.calls.sends.length, 0, "15 ms in, the session is still standing up");
  assert.ok(!existsSync(h.paths.responseFile));
  await sleep(120);
  assert.equal(h.calls.sends.length, 1, "past the delay, the message is in");
  assert.equal(readJson(h.paths.responseFile).state, "injected");
});

test("no message on disk means no injection and no response — the agent is inert", async () => {
  const h = harness("sess-4");
  h.agent.start();
  await sleep(40);
  assert.equal(h.calls.sends.length, 0);
  assert.ok(!existsSync(h.paths.responseFile), "an agent that did nothing records nothing");
});

test("a message that predates the session is answered at start — the conductor writes before it types", async () => {
  const h = harness("sess-5");
  write(h.paths.msgFile, "written before the resume line was delivered");
  h.agent.start(); // start schedules off what is already on disk
  await sleep(40);
  assert.equal(h.calls.sends.length, 1);
  assert.equal(readJson(h.paths.responseFile).state, "injected");
});

// ---------------------------------------------------------------- the claim

test("the message is claimed by rename before the injection: a second pass cannot inject twice", async () => {
  const h = harness("sess-6");
  write(h.paths.msgFile, "one message, one injection");
  h.agent.start();
  await h.agent._inject(); // a concurrent pass: the file is gone
  await h.agent._inject();
  await sleep(40);
  assert.equal(h.calls.sends.length, 1, "the timer's pass and the manual passes cannot both send");
});

test("a second agent on one directory injects once — the rename is the lock", async () => {
  const dir = fresh();
  const mk = (sid) => track(createReturnAgent({
    sessionId: sid, dir, sendUserMessage: () => {}, now: () => 0, delayMs: 1,
  }));
  const a = mk("sess-7");
  const b = mk("sess-7"); // the same session, two loaded instances
  write(join(dir, "msg.sess-7"), "the message");
  a.start(); b.start();
  await sleep(40);
  assert.ok(existsSync(join(dir, "msg.sess-7.consumed")));
  assert.ok(existsSync(join(dir, "response.sess-7")));
  rmSync(dir, { recursive: true, force: true });
});

test("an empty message is still claimed — the response says what happened, no guess takes its place", async () => {
  const h = harness("sess-8");
  write(h.paths.msgFile, "   \n");
  h.agent.start();
  await sleep(40);
  assert.equal(h.calls.sends.length, 1, "the attempt is made, not skipped silently");
  assert.equal(h.calls.sends[0].content, "");
  assert.ok(!existsSync(h.paths.msgFile), "claimed either way");
  assert.ok(readJson(h.paths.responseFile));
});

test("a send that throws is a failed response — the message is not left for a second guess", async () => {
  const dir = fresh();
  const agent = track(createReturnAgent({
    sessionId: "sess-9", dir,
    sendUserMessage: () => { throw new Error("the session is shutting down"); },
    now: () => 0, delayMs: 1,
  }));
  write(join(dir, "msg.sess-9"), "the message");
  agent.start();
  await sleep(40);
  const resp = readJson(join(dir, "response.sess-9"));
  assert.equal(resp.state, "failed");
  assert.match(resp.error, /shutting down/);
  assert.ok(!existsSync(join(dir, "msg.sess-9")), "claimed before the attempt");
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the agent's life

test("shutdown kills the pending injection — a dead session injects nothing", async () => {
  const h = harness("sess-10", { delayMs: 60 });
  write(h.paths.msgFile, "a message for a session that will not be there");
  h.agent.start();
  h.agent.shutdownAll();
  await sleep(120);
  assert.equal(h.calls.sends.length, 0);
  assert.ok(!existsSync(h.paths.responseFile));
});

test("a reload replaces the pending injection, it never stacks one", async () => {
  const h = harness("sess-11");
  write(h.paths.msgFile, "the message");
  h.agent.start();
  h.agent.start(); // pi's reload builds a new instance over the old one
  h.agent.start();
  await sleep(40);
  assert.equal(h.calls.sends.length, 1, "three starts, one message, one injection");
});

test("a start after a shutdown revives the agent — a reused instance is not left dead", async () => {
  const h = harness("sess-12");
  h.agent.shutdownAll();
  write(h.paths.msgFile, "the message");
  h.agent.start();
  await sleep(40);
  assert.equal(h.calls.sends.length, 1);
  assert.equal(readJson(h.paths.responseFile).state, "injected");
});

test("the delay default is the pinned three seconds", () => {
  assert.equal(INJECT_DELAY_MS_DEFAULT, 3000,
    "the plan pins ~3 s after session_start; a change is a ruling, not a tweak");
});
