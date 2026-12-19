/**
 * the standalone leg (ruling 24): ONE headless leg, no SM, no swap — the box idle,
 * pibar loads the engine the call names, runs the leg as ONE `pi -p` child (ruling
 * 25), and stops the engine on every exit path. A shard of the conductor suite — see
 * conductor-harness.mjs for the setup and the seams.
 *
 * The leg's engine IS the box's engine in these cases: the declaration fixture names
 * the socket the suite's fake engine actually listens on, so the leg's recorded
 * triple, the box's main socket, and the fake engine are one and the same — the shape
 * a standalone leg runs on a box whose one engine is the leg's. The box starts NOT
 * idle in `beforeEach` (the fake serves EM): every case here either clears the engine
 * file (the box is idle — the shape's premise) or asserts the refusal the resident
 * engine earns.
 */

import { test } from "node:test";
import {
  assert, existsSync, readFileSync, readdirSync, rmSync, writeFileSync, join,
  REPO, PIBAR, EM, ED, home, root, stateDir, port, calls, taskFile, bumpTick,
  engineFile, serve, served, callsText, verbs, piArgv, expectArgv,
  pibar, requestId, readState, readLog, re, initRepo,
} from "./conductor-harness.mjs";
import { askableRepo } from "./brief.mjs";

// The declaration the standalone cases run on: Splash on the suite's own socket, so
// the leg's recorded triple and the box's main socket are one spelling of one socket.
function saModels() {
  const file = join(root, `models-sa-${bumpTick()}.json`);
  writeFileSync(file, JSON.stringify({
    providers: {
      Splash: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/splash-ctl key --show ${port}`,
        models: [{ id: EM }, { id: ED }],
      },
    },
  }));
  return file;
}

const stateFiles = () =>
  readdirSync(join(home, "state")).filter((f) => f.endsWith(".json"));

test("a standalone ask is the fourth call shape: the machinery it does not have is refused at the keyboard", async () => {
  // Each refusal names the machinery the shape lacks — a mode resumes an SM that does
  // not exist, a session is the parent the return line would resume, a chain resumes
  // a session the leg never mints, --em-provider names the SM session's engine — and
  // every one answers exit 2 with NOTHING written: no state file, no handoff, no job.
  const cases = [
    [["--mode", "return"], /takes no --mode/],
    [["--session", "sess-x"], /takes no --session/],
    [["--sd-session", "sess-x"], /does not chain/],
    [["--em-provider", "Splash"], /takes no --em-provider/],
  ];
  for (const [flags, want] of cases) {
    rmSync(engineFile(), { force: true });
    const r = await pibar(["ask", "--standalone", ...flags]);
    assert.equal(r.status, 2, `${flags.join(" ")} did not answer 2: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, want, `${flags.join(" ")} did not name the missing machinery`);
    assert.deepEqual(stateFiles(), [], `${flags.join(" ")} wrote a record`);
  }
  // A standalone call with no brief is the call the linter-less path refuses like
  // every other: the leg's brief is a handoff, and there is nothing to compose.
  rmSync(engineFile(), { force: true });
  const noBrief = await pibar(["ask", "--standalone"], { brief: false });
  assert.equal(noBrief.status, 2, noBrief.stderr);
  assert.match(noBrief.stderr, /wants --task FILE/);
  assert.deepEqual(stateFiles(), [], "the brief-less call wrote a record");
});

test("a standalone ask refuses a box that is not idle — a resident engine contends, and a refused key is not an idle box", async () => {
  const models = saModels();
  // The box's engine stands (beforeEach served EM): the leg's engine would be a
  // second resident engine — the global RAM rule — and the call is refused by name.
  const served1 = await pibar(["ask", "--standalone"], { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(served1.status, 1, served1.stderr);
  assert.match(served1.stdout + served1.stderr, /not idle/);
  assert.match(served1.stdout + served1.stderr, new RegExp(re(served()) + "|serves"));
  assert.deepEqual(stateFiles(), [], "the contended box wrote a record");
  // A port that ANSWERS and refuses our key is not an idle box either: something IS
  // there, and pibar cannot prove what — the safe direction is the refusal.
  writeFileSync(join(stateDir, `foreign-key-${port}`), "x");
  const refused = await pibar(["ask", "--standalone"], { env: { PIBAR_MODELS_JSON: models } });
  rmSync(join(stateDir, `foreign-key-${port}`), { force: true });
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stdout + refused.stderr, /not idle/);
  assert.deepEqual(stateFiles(), [], "the refused box wrote a record");
});

test("a standalone ask refuses an engine pibar cannot cold-start, by name", async () => {
  // Splash2 is tier 0 — HTTP-only, no ctl verbs: a standalone leg loads its OWN
  // engine, and an engine pibar cannot start is not a standalone leg. The box's idle
  // is never even asked about: the declaration refusal comes first.
  rmSync(engineFile(), { force: true });
  const r = await pibar(["ask", "--standalone", "--ed-provider", "Splash2"]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout + r.stderr, /cannot be cold-started/);
  assert.match(r.stdout + r.stderr, /tier 0/);
  assert.deepEqual(stateFiles(), [], "the unstartable engine wrote a record");
});

test("the standalone leg: load, answer, stop — one engine, no EM verb, the log the pane's stand-in, the box back to idle", async () => {
  const models = saModels();
  rmSync(engineFile(), { force: true }); // the box is idle — the shape's premise
  const asked = await pibar(["ask", "--standalone"], { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const base = readState(id);
  // The record IS the fourth shape: standalone, no mode, no transition, and the
  // cold-start contract — the field that marks the engine pibar-started, which the
  // exit rule's standalone branch stops on every path.
  assert.equal(base.request.standalone, 1);
  assert.ok(!base.request.mode, "a standalone record carries no mode");
  assert.equal(base.engine.em.transition, "", "a standalone record has no pair, so no transition");
  assert.equal(base.engine.ed.contract, "cold-start");
  assert.equal(base.phase, "requested");
  assert.match(asked.stdout, /standalone: ONE headless leg/);
  assert.match(asked.stdout, new RegExp(`ANSWER  .*${re(id)}\\.md`), "the plan names the RESULT the caller reads");

  const ran = await pibar(["run", id], { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  const state = readState(id);

  // THE CLAUSE, on the ctl's call log: pibar loads the engine and stops it — and no
  // EM verb at all. The swap's verbs (stop EM, up EM) are the shape this is not. The
  // second `stop` is the exit rule's re-assertion: the happy path already stopped the
  // ED, and a second stop on a free port is the ctl's own no-op (the swap path's own
  // comment, same discipline). The `key` rows are the port authority's credential
  // reads — the swap cases filter them out for the same reason.
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)),
    ["up", "stop", "stop"],
    "the standalone leg issued a verb the shape does not own — or missed the exit rule's stop");
  assert.equal(served(), "", "the box is back to idle — pibar's engine is stopped");
  assert.equal(state.phase, "done");
  assert.equal(state.result.state, "valid");
  assert.equal(state.result.mode, "none", "the mode field carries no claim: the caller reads the RESULT");
  assert.deepEqual(state.history.map((h) => h.phase),
    ["ed_loading", "ed_ready", "running", "ed_stopped", "done"],
    "the standalone phase walk — load, answer, stop: no em_stopped, no em_starting");
  // No SM was closed, no window typed, no parent resumed: the ANSWER is the file.
  assert.match(log, /no SM, no swap/);
  assert.ok(!/RESUME/.test(log), "a standalone call has no parent to resume");
  assert.match(log, /headless stand-in for the watched pane/);

  // The leg's surface: the fresh rung's own line — the role's tools, the finish tool
  // in the allowlist, the conductor's --no-extensions/--no-skills/--no-mcp — with
  // `-p`: ONE shot, the process exits when the turn is done (ruling 25).
  const argv = piArgv();
  assert.ok(argv.includes("-p"), "the standalone leg is a pi -p one-shot");
  expectArgv(argv, ["--provider", "Splash", "--model", ED, "--name", `pibar-${id}`,
                    "--no-extensions", "--no-skills", "--no-mcp"]);
  const tools = argv[argv.indexOf("--tools") + 1];
  assert.ok(tools.split(",").includes("finish"), "finish is in the allowlist — the leg's way to end");
  assert.ok(argv.some((a) => a.endsWith("pibar-finish.js")), "finish rides the line by -e");

  // The artifacts: the RESULT the caller reads, and the log that stands in for the pane.
  const resultFile = join(home, "result", `${id}.md`);
  assert.ok(existsSync(resultFile), "the RESULT landed");
  assert.match(readFileSync(resultFile, "utf8"), /VERDICT:/);
  assert.ok(existsSync(join(home, "result", `${id}.sd.log`)), "the leg's log is kept");

  // The measurements and the release, like every shape.
  for (const key of ["ed_ready_s", "delegate_wall_s", "ed_stop_s"]) {
    assert.notEqual(state.timing[key], undefined, `timing.${key} was never recorded`);
  }
  assert.equal(state.lease.holder, "", "the lease is released on the way out");
  assert.match(readFileSync(join(home, "timings.tsv"), "utf8"), new RegExp(id));
});

test("a run that never wrote finish is `failed` on the record, the engine is stopped, and re-asking is the remedy", async () => {
  // dykzei's recovery clause: the shape's job WAS the answer, so a clean engine stop
  // over no RESULT is a failure the caller retries — and the retry is a fresh ask,
  // which the failed request never blocks (terminal, swept, idle).
  const models = saModels();
  rmSync(engineFile(), { force: true });
  const asked = await pibar(["ask", "--standalone"],
    { env: { PIBAR_MODELS_JSON: models, FAKE_SD_RESULT: "none" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const ran = await pibar(["run", id], { env: { PIBAR_MODELS_JSON: models, FAKE_SD_RESULT: "none" } });
  const state = readState(id);
  const log = readLog(id);
  assert.equal(state.phase, "failed", "a leg that handed nothing back is not done");
  assert.equal(state.result.state, "none");
  assert.equal(served(), "", "the engine is stopped even on the failed run — the box is back to idle");
  assert.match(log, /re-ask is the remedy/);
  assert.match(log, new RegExp(`RESULT  state=none mode=none`));

  // The remedy: the box is idle, the request is terminal, and a fresh ask runs.
  const asked2 = await pibar(["ask", "--standalone"], { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(asked2.status, 0, `the retry was refused: ${asked2.stderr}`);
  const id2 = requestId(asked2.stdout);
  assert.notEqual(id2, id);
  const ran2 = await pibar(["run", id2], { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(ran2.status, 0, `the retry failed:\n${readLog(id2)}`);
  assert.equal(readState(id2).phase, "done", "the retry completed");
  assert.equal(served(), "", "the retry's engine is stopped too");
});

test("the deadline kills the child: headless there is no window for an operator to close", async () => {
  // Ruling 14's pane stands for the operator; a standalone leg has no pane, so the
  // deadline kills the child (TERM, a bounded grace, then KILL) and the engine stops
  // through the exit rule — the deadline names itself on the record.
  const models = saModels();
  rmSync(engineFile(), { force: true });
  const asked = await pibar(["ask", "--standalone", "--deadline", "1"],
    { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const ran = await pibar(["run", id],
    { env: { PIBAR_MODELS_JSON: models, FAKE_SD_RESULT: "hang" } });
  assert.equal(ran.status, 1, `the deadline leg did not answer its failure:\n${readLog(id)}`);
  const state = readState(id);
  const log = readLog(id);
  assert.equal(state.phase, "failed");
  assert.equal(state.sd.end, "deadline");
  assert.equal(served(), "", "the engine is stopped on the deadline path too");
  assert.match(log, /SD deadline after/);
  assert.match(log, /the deadline kills the child/);
});

test("the guard verifies a standalone `done` against an IDLE box, and re-asserts when an engine still stands", async () => {
  // `done` claimed the box is idle. An observer that finds an engine standing — the
  // stop that failed, the engine that came back — re-asserts the guarantee: the
  // engine pibar loaded is stopped, and the request stays history.
  const models = saModels();
  rmSync(engineFile(), { force: true });
  const asked = await pibar(["ask", "--standalone"], { env: { PIBAR_MODELS_JSON: models } });
  const id = requestId(asked.stdout);
  assert.equal((await pibar(["run", id], { env: { PIBAR_MODELS_JSON: models } })).status, 0);
  assert.equal(served(), "");
  // The stop that failed: the engine stands again after the record reads done.
  serve(EM);
  const g = await pibar(["guard", id]);
  assert.equal(g.status, 0, g.stderr);
  const glog = readLog(id);
  assert.match(glog, /the exit rule did not hold/);
  assert.equal(served(), "", "the guard re-asserted: the engine pibar loaded is stopped");
  assert.equal(readState(id).phase, "done", "the request is history — the phase is untouched");
  // And the idle box verifies clean: a second guard stands down without touching it.
  const g2 = await pibar(["guard", id]);
  assert.equal(g2.status, 0, g2.stderr);
  assert.match(readLog(id), /standing down \(the box is idle\)/);
});

test("a dry-run standalone previews the shape and writes no record", async () => {
  const models = saModels();
  rmSync(engineFile(), { force: true });
  const repo = askableRepo(join(root, `repo-sa-${bumpTick()}`));
  const dry = await pibar(["ask", "--standalone", "--dry-run", "--repo", repo, "--task", taskFile],
    { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /standalone: ONE headless leg/);
  // The plan names the verbs the run WILL issue — the family ctl's up and stop, and
  // no EM verb — and the headless leg's own bounds.
  assert.match(dry.stdout, /the leg's engine up/);
  assert.match(dry.stdout, /ONE pi -p child/);
  assert.match(dry.stdout, /no return line/);
  assert.ok(!/EM down|EM back/.test(dry.stdout), "the dry plan named a swap the shape does not do");
  assert.deepEqual(stateFiles(), [], "the dry run wrote a record");
});