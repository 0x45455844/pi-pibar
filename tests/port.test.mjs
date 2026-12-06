/**
 * SU3 — THE TABLE, tested where it lives.
 *
 * `lib/port.py` is the one place that answers "may this verb run against this
 * port?", so the contract is testable here, verb by verb and verdict by verdict,
 * without a conductor, a pane, or ten minutes of swap. `transition-refusals.test.mjs` pins
 * the harm end to end (no `stop`, no `up`); this pins WHY each cell says what it
 * says, so a future edit that moves one cell fails on that cell and not on a
 * swap it happened to be near.
 *
 * The two verdicts the whole row exists to separate are rows of this table:
 *
 *   refused     something IS there and our credential is not its credential
 *   unanswered  no connection, no model row, nothing readable
 *
 * and the rule that separates them: only `unanswered` may resolve a START, and
 * `refused` resolves no switch verb at all. A missing credential is a `refused`
 * too — with no credential to ask with, nobody can prove the port is empty —
 * which is `splash-ctl served_model`'s rule, mirrored rather than reinvented.
 *
 * A busy port is the other ruling pinned here, and it is asymmetric on purpose:
 * `busy` refuses the verbs that DROP the resident weights (`plan`, `restart`,
 * `stop`) and only WARNS on a leg, where `waiting`/`queued` mean the request
 * waits and the answer is slower. `start` — the exit rule — READS the column and
 * never acts on it (ruling 22): it restores EM on every exit path, so a mid-turn
 * session on the delegate weights is logged and dropped, not waited on.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PY = process.env.PY || "python3";
const PORT_PY = join(REPO, "lib", "port.py");
const ID = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
const OTHER = "Qwen3.8-27B-oQ6e-fp16-mtp";
// A sibling finetune of ID by declaration: same family, same quant, so the signature says
// "same model" and the declaration says "two". The matcher's EM1.e rule is what ranks them.
const SIBLING = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL-sibling";

let root, stateDir, modelsFile, server, port;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-port-"));
  stateDir = join(root, "engine");
  mkdirSync(stateDir, { recursive: true });
  server = startFakeEngine(stateDir);
  await new Promise((done) => server.once("listening", done));
  port = server.address().port;
  modelsFile = join(root, "models.json");
  const row = (apiKey, id) => ({
    baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions",
    apiKey, models: [{ id }],
  });
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      // The provider's OWN key command, exactly as pi declares it: a `!` program.
      Test: row("!echo fakekey", ID),
      // A provider whose credential this box cannot obtain at all.
      NoKey: row("!false", ID),
      // A provider with a matcher-relevant declaration: two rows, so `single=yes` is off
      // and these rows pin the MATCHER rather than the provider's shape.
      Two: { ...row("!echo fakekey", ID), models: [{ id: ID }, { id: SIBLING }] },
    },
  }));
});

after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

const serve = (id) => writeFileSync(join(stateDir, String(port)), id);
const knob = (name) => writeFileSync(join(stateDir, `${name}-${port}`), "x");
const clean = () => {
  for (const name of ["busy", "foreign-key", "no-status", "dies", "flagged", "loading"])
    rmSync(join(stateDir, `${name}-${port}`), { force: true });
};

beforeEach(() => {
  clean();
  serve(ID);
});

// `--host/--port` travel explicitly: the suite owns an ephemeral socket, and the
// authority's own default is the DECLARATION's triple (which is the same socket
// here, and a different one on every real box).
// ASYNC for the reason every other pibar suite is async: the fake engine is an
// IN-PROCESS server, and a synchronous spawn blocks the event loop that answers it —
// a blocked engine answers nothing, which is exactly the verdict this file is about,
// and it would be a fiction.
const check = (forr, over = {}) => {
  const{ provider = "Test", asked = ID, replacing = "", host = "127.0.0.1", p = port } = over;
  return new Promise((done, fail) => {
    const child = spawn(PY, [PORT_PY, "check", "--for", forr, "--provider", provider,
                             "--asked", asked, "--replacing", replacing,
                             "--host", host, "--port", String(p), "--timeout", "3",
                             "--key-timeout", "5", "--file", modelsFile]);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    child.on("error", fail);
    child.on("close", (status) => {
      const fields = {};
      for (const line of stdout.split("\n")) {
        if (!line.includes("=")) continue;
        const i = line.indexOf("=");
        fields[line.slice(0, i)] = line.slice(i + 1);
      }
      done({ code: status, ...fields, stderr });
    });
  });
};

// ---------------------------------------------------------------- the switch verbs

test("the main leg on the port resolves `restart`: proceed", async () => {
  const r = await check("restart");
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.equal(r.verdict, "id");
  assert.equal(r.decision, "proceed");
  assert.equal(r.id, ID);
});

test("another model on the port stands `restart` down — it is not ours to switch", async () => {
  serve(OTHER);
  const r = await check("restart");
  assert.equal(r.code, 1, JSON.stringify(r));
  assert.equal(r.decision, "stand-down");
  assert.equal(r.match_strict, "no", "the mismatch was not named a mismatch to the strict side");
});

test("A REFUSAL STANDS `restart` DOWN — the row SU3 exists to write", async () => {
  // The engine is UP, serving, answering — and it will not read our key. Before SU3 this
  // was the empty string, and the empty string was "nothing home, so `stop` is safe".
  knob("foreign-key");
  const r = await check("restart");
  assert.equal(r.code, 1, `a refused port resolved a switch: ${JSON.stringify(r)}`);
  assert.equal(r.verdict, "refused");
  assert.equal(r.decision, "stand-down");
  assert.equal(r.id, "-", "a refusal invented an id");
});

test("an UNANSWERED port resolves `restart` to a START — the other half of the row", async () => {
  // Nothing is home, so `stop` drops nothing and the `up` that follows loads weights.
  // If this ever answers stand-down, the fix above has eaten the swap.
  serve("");
  const r = await check("restart");
  // GO is one code; the START is the `decision=` field. A second code for a distinction
  // the field already carries is a trap, and this row is the proof: a caller that branches
  // on "non-zero means stand down" would have eaten the swap.
  assert.equal(r.code, 0, `an empty port did not resolve a start: ${JSON.stringify(r)}`);
  assert.equal(r.verdict, "unanswered");
  assert.equal(r.decision, "proceed-start");
});

test("`stop` answers like `restart`: refused stands down, unanswered starts", async () => {
  knob("foreign-key");
  assert.equal((await check("stop")).decision, "stand-down");
  clean();
  serve("");
  assert.equal((await check("stop")).decision, "proceed-start");
});

// ---------------------------------------------------------------- the exit rule's `start`

test("`start` on the main leg is already-up: no verb, no wait", async () => {
  const r = await check("start");
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.equal(r.decision, "already-up");
});

test("`start` replaces THE DELEGATE WEIGHTS and only those", async () => {
  // The exit rule is paid to bring EM back over the weights pibar itself loaded, so that
  // id is a proceed. Anything else on the port is a stranger.
  serve(OTHER);
  const mine = await check("start", { replacing: OTHER });
  assert.equal(mine.decision, "proceed-start", JSON.stringify(mine));
  const stranger = await check("start");
  assert.equal(stranger.decision, "stand-down", JSON.stringify(stranger));
  assert.match(stranger.reason, /other weights/);
});

test("`start` reads the liveness column, and busy stands it down NOWHERE — ruling 22", async () => {
  // The exit rule is rude by contract: pibar does not cater for the concurrency ED gets
  // into while SD runs, and the exit rule restores EM on EVERY exit path, so it cannot
  // take `wait`. The read happens anyway — the log names who was there — and the decision
  // never stands down or slows for it. The main leg up and busy is still already-up: the
  // rule drops nothing to restore what is already home.
  knob("busy");
  const up = await check("start");
  assert.equal(up.decision, "already-up", JSON.stringify(up));
  assert.equal(up.idle, "no", "start answers `idle=`, not `skipped` — the column is read");

  // The delegate weights standing, busy: the turn is dropped, and the line that says why
  // names the ruling — the gate's words, in the reason the shell logs.
  serve(OTHER);
  const mine = await check("start", { replacing: OTHER });
  assert.equal(mine.code, 0, JSON.stringify(mine));
  assert.equal(mine.idle, "no");
  assert.equal(mine.decision, "proceed-start");
  assert.match(mine.reason, /mid-turn/);
  assert.match(mine.reason, /ruling 22/);

  // The ruling does not leak: a stranger stands down busy or not — it is about the weights
  // pibar loaded, not anyone else's.
  const stranger = await check("start");
  assert.equal(stranger.decision, "stand-down", JSON.stringify(stranger));
});

test("a refusal is not a stranger: `start` stands down rather than `up` over it", async () => {
  // The harm, one step further along: the exit rule that "brings EM back" by starting a
  // server on a port that refused us is the same killed hand-started engine.
  knob("foreign-key");
  const r = await check("start");
  assert.equal(r.code, 1, JSON.stringify(r));
  assert.equal(r.decision, "stand-down");
});

// ---------------------------------------------------------------- the gates that never start

test("`plan` refuses an empty port: nothing to swap away from", async () => {
  serve("");
  const r = await check("plan");
  assert.equal(r.code, 1, JSON.stringify(r));
  assert.equal(r.decision, "stand-down", "a swap was plannable on a port that answers nothing");
});

test("`main-leg` is the Decided 9 question, with no verb behind it", async () => {
  assert.equal((await check("main-leg")).decision, "proceed");
  serve(OTHER);
  assert.equal((await check("main-leg")).decision, "stand-down");
  serve("");
  assert.equal((await check("main-leg")).decision, "stand-down");
});

test("`report` decides nothing and says what it saw", async () => {
  knob("foreign-key");
  const r = await check("report");
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.equal(r.decision, "report");
  assert.equal(r.verdict, "refused", "a report that hides the verdict is a blank id again");
});

// ---------------------------------------------------------------- the leg gate

test("a leg on an unanswered port stands down: pibar does not START ED", async () => {
  serve("");
  const r = await check("leg");
  assert.equal(r.code, 1, JSON.stringify(r));
  assert.equal(r.decision, "stand-down");
});

test("a leg on a busy ED proceeds with the wait logged — concurrency, not a refusal", async () => {
  // `admission.waiting` and `scheduler.queued` count requests that WAIT. A leg queues and
  // answers later; the swap is the verb that would DROP the turn instead, and the two rows
  // below pin that asymmetry.
  knob("busy");
  const r = await check("leg");
  assert.equal(r.code, 0, `a busy ED refused the leg: ${JSON.stringify(r)}`);
  assert.equal(r.idle, "no");
  assert.equal(r.decision, "proceed");
  assert.match(r.reason, /active=\d+ waiting=\d+/);
});

test("busy REFUSES the verbs that drop the weights", async () => {
  knob("busy");
  for (const forr of ["plan", "restart", "stop"]) {
    const r = await check(forr);
    assert.equal(r.code, 3, `${forr} ran a switch with someone mid-turn: ${JSON.stringify(r)}`);
    assert.equal(r.decision, "wait");
  }
});

test("a port with no status door is not a busy port", async () => {
  // `unanswered` liveness is asked, not believed: only the word `busy` refuses, so an
  // engine that cannot say still gets its swap.
  knob("no-status");
  const r = await check("restart");
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.equal(r.idle, "unanswered");
  assert.equal(r.decision, "proceed");
});

// ------------------------------------------------- what the matcher cannot see (R1-F4)

test("a family-`other` pair whose quants differ is BLIND, not a mismatch: the leg proceeds", async () => {
  // The pair the moved matcher nearly broke. Neither id names a family the signature
  // knows, so a differing quant is not a judgement, and the gate this file replaced
  // proceeded with a "cannot tell" log. A move is not a re-decision, and this row is the
  // proof of the difference: the same pair on `restart` below is a stand-down.
  serve("Some-Other-Q6-thing");
  const r = await check("leg", { provider: "Two", asked: "Some-Other-Q4-thing" });
  assert.equal(r.code, 0, `the leg gate refused a pair the matcher cannot judge: ${JSON.stringify(r)}`);
  assert.equal(r.match, "quant-blind", JSON.stringify(r));
  assert.match(r.reason, /cannot tell/);
});

test("the strict side still refuses a blind pair: blind is not proven", async () => {
  serve("Some-Other-Q6-thing");
  const r = await check("restart", { provider: "Two", asked: "Some-Other-Q4-thing" });
  assert.equal(r.decision, "stand-down", `a switch was proven on a blind read: ${JSON.stringify(r)}`);
  assert.equal(r.match_strict, "no", JSON.stringify(r));
});

test("a family-`other` pair whose signatures agree is `cannot-tell`, and both sides take it", async () => {
  // The case the matcher has always waved through on both sides: it is blind, it says so,
  // and neither an EM swap nor a leg is refused for the matcher's own eyesight.
  serve("Some-Other-Q4-beta");
  const leg = await check("leg", { provider: "Two", asked: "Some-Other-Q4-alpha" });
  assert.equal(leg.match, "cannot-tell", JSON.stringify(leg));
  const swap = await check("restart", { provider: "Two", asked: "Some-Other-Q4-alpha" });
  assert.equal(swap.code, 0, JSON.stringify(swap));
  assert.equal(swap.decision, "proceed");
});

test("two rows the declaration names are two models, even on the lenient side", async () => {
  // The ONE place the move tightened the leg gate, on purpose and on the record: the old
  // gate let a family-`other` pair through even when the declaration named BOTH rows, and
  // the declaration can judge what the signature cannot (EM1.e). A sibling finetune is not
  // the model a leg asked for, however alike their signatures are.
  serve(SIBLING);
  const r = await check("leg", { provider: "Two", asked: ID });
  assert.equal(r.decision, "stand-down", `a declared sibling carried a leg: ${JSON.stringify(r)}`);
  assert.equal(r.match, "declared", JSON.stringify(r));
});

// ------------------------------------------- the provider's shape is not the pair's (R1-N2)

test("a single-model provider does not silence the signature on the strict side", async () => {
  // The regression the round-1 reviewer called "arguably more correct" and was not: `single`
  // used to short-circuit BEFORE the signature, so a one-row EM declaration swallowed the
  // very fallback that exists for engines spelling their own weights. Here the pair IS a
  // signature match, and the swap must see that whatever the provider declares.
  serve("Qwen-27B-Q4-beta");
  const r = await check("restart", { asked: "Qwen-27B-Q4-alpha" });   // Test: ONE model
  assert.equal(r.code, 0, `a one-row declaration swallowed the signature: ${JSON.stringify(r)}`);
  assert.equal(r.match, "sig", JSON.stringify(r));
  assert.equal(r.single, "yes", "the provider's shape is not on the answer");
});

test("and that same provider's leniency still carries a judged mismatch on a leg", async () => {
  // The leniency is the LEG's, and it is a fact about the provider, not a verdict about
  // the pair: the matcher says `no`, and the answer says why it proceeds anyway.
  serve("Qwen-27B-Q6-beta");
  const leg = await check("leg", { asked: "Qwen-27B-Q4-alpha" });
  assert.equal(leg.decision, "proceed", JSON.stringify(leg));
  assert.equal(leg.match, "no", "the pair WAS judged — the provider's shape is what accepted it");
  assert.match(leg.reason, /single-model provider/);
  const swap = await check("restart", { asked: "Qwen-27B-Q4-alpha" });
  assert.equal(swap.decision, "stand-down", `the leniency reached the strict side: ${JSON.stringify(swap)}`);
});

// ---------------------------------------------------------------- the credential

test("a provider whose key command fails is REFUSED, not unanswered", async () => {
  // No credential to ask with is not proof of an empty port. `splash-ctl served_model`
  // rules "REFUSED — 401/403, or no key file to ask with" and this mirrors it, so the two
  // programs on this box cannot give a caller two answers to one event.
  knob("foreign-key");
  const r = await check("restart", { provider: "NoKey" });
  assert.equal(r.verdict, "refused", JSON.stringify(r));
  assert.equal(r.decision, "stand-down");
  assert.match(r.reason, /key-refused/);
});

test("an undeclared provider is a BAD CALL, and no verdict about an engine is printed", async () => {
  // The engine was never asked. Printing `verdict=unanswered` here would be the SU3
  // conflation wearing a different hat: "I could not ask" is not "nobody answered".
  const r = await check("restart", { provider: "Nope" });
  assert.equal(r.code, 2, JSON.stringify(r));
  assert.equal(r.verdict, undefined, `a bad call printed a verdict: ${JSON.stringify(r)}`);
  assert.match(r.stderr, /no-provider/);
});

// ---------------------------------------------------------------- the loaded row

// mlx-vlm's shape: every cache candidate in the list beside a loaded:true row,
// sorted by id — so rows[0] is a candidate, and during a load it is ALL there
// is. A flagged list is read by its loaded row, never by its first.

test("a FLAGGED list is read by its loaded row, never by its first", async () => {
  // no-status: the real mlx-vlm has no status door at all, so the floor is the
  // only door — the flagged list is what the probe actually reads.
  knob("no-status");
  knob("flagged");
  const r = await check("leg");
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.equal(r.verdict, "id");
  assert.equal(r.id, ID, "the first row was read, not the loaded one");
});

test("a flagged list with NO loaded row is unanswered — the port answers, nothing is served", async () => {
  // The loading engine: the socket is up, the models route answers, but no row
  // is loaded. That is a wait that keeps waiting, not an id — and never a
  // candidate's id, which is what reading rows[0] would pin the record onto.
  knob("no-status");
  knob("loading");
  const r = await check("leg");
  assert.equal(r.verdict, "unanswered", JSON.stringify(r));
  assert.equal(r.id, "-", "a loading engine invented an id");
  assert.equal(r.decision, "stand-down");
});
