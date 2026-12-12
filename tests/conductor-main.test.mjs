/**
 * the session start: `pibar main` builds its own line.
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


// ------------------------------------------------------------- the session start
//
// `pibar main` is the escape hatch: the command you would type yourself once the box is
// back on the main leg. PB2 rules that pibar BUILDS that line — provider and model from
// the record and the port — rather than execing an engine launcher and taking whatever
// resolution rules it happens to have. Two stubs pin the halves of that:
// tests/fake-bin/{splash-up,strata-up} exit 99 and record the call if pibar reaches them,
// and tests/fake-bin/pi records the argv it was handed, so "the line" and "no launcher"
// are pinned by the same run.

// ------------------------------------------------- the record carries the ask (PM3.c)
//
// The env declaration is the ASK's: pi launches with --provider/--model, so a session's
// env carries it, and an outside ask with no declaration is refused at that door (the
// refusal half is pinned in leg-resolve.test.mjs). What the ask WRITES is the carrier for
// everything after it: launchd one-shots carry none of the submitting session's env, so a
// retry proceeds off the record alone — and the comeback names the RECORDED parent session,
// which is how a retry outside the session can bring the session back at all.

test("the record carries the declaration: a retry from a bare env proceeds and names the recorded session", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  assert.equal(state.engine.em.provider, "Splash", "the ask records the declaration it was given");
  assert.equal(state.engine.em.model, EM);
  assert.equal(state.parent.session_id, "sess-parent-1");
  // The retry: a launcher with NO declaration in its env — launchd's shape — walks the
  // whole swap off the record, and the resume line it types names the record's session.
  const ran = await pibar(["run", id], { env: { PI_PROVIDER: "", PI_MODEL: "", PI_SESSION_ID: "" } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(callsText(), /send-keys -t pi:@1 -l pi --session sess-parent-1/,
    "the comeback is typed from the record, not from a caller env that no longer exists");
  assert.doesNotMatch(callsText(), /pi --continue/,
    "a record that names the session must not fall to --continue");
});

// ------------------------------------------------- the bare comeback (C11)
//
// The cold class is the message-carrying resume: `pi --session <id> 'msg'` renders its
// history unlike the birth process's live streaming, and the bare resume is warm. So
// the comeback is typed BARE, and the message rides state/return/msg.<sid> for
// pibar-return.js to inject ~3s after the resumed session starts — the same
// sentinel-keyed-by-sid pattern as the stop agent. The extension's half of the contract
// is pinned in pibar-return-agent.test.mjs; this pins the conductor's half: the line,
// the file, and the log that names both.

test("the comeback is bare and the message rides state/return/msg.<sid> (C11)", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);

  // The typed line carries NO message: exact, to the end of the line.
  assert.match(callsText(), /^tmux send-keys -t pi:@1 -l pi --session sess-parent-1$/m,
    "the comeback is BARE — a message on the line is the cold class C11 removed");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1   # mode=/);

  // The message is on disk, keyed by the recorded parent session. A leg that never
  // ran owes the no-RESULT message, naming the log it can read.
  const msgFile = join(home, "state", "return", "msg.sess-parent-1");
  assert.ok(existsSync(msgFile), "the bare resume's message rides the file the agent is keyed on");
  const msg = readFileSync(msgFile, "utf8");
  assert.match(msg, /^The delegate leg left no RESULT/);
  assert.doesNotMatch(msg, /Read the delegate RESULT at/,
    "a leg that wrote no RESULT owes no pointer at a missing artifact");

  // The log names the file, so a pending message is discoverable from the run alone.
  assert.match(readLog(id), new RegExp(`return message -> ${re(msgFile)}`));
});

const piArgs = () => {
  const lines = callsText().split("\n").filter((l) => /^pi( arg=|$)/.test(l));
  assert.ok(lines.length, `pibar execs no pi client. calls:\n${callsText()}`);
  return lines[lines.length - 1].split(" arg=").slice(1);
};
const noLauncher = (text) =>
  assert.doesNotMatch(text, /splash-up|strata-up/,
    "PB2: the session start is pibar's own act — the launcher's resolution rules are not it");

test("pibar main names the provider and the resolved model itself, and execs no launcher", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  serve(ED); // the port is NOT the source when the record resolved one — see the next case

  const r = await pibar(["main", "--session", "sess-parent-1"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", EM, "--session", "sess-parent-1"]);
  assert.match(r.stdout, new RegExp(`MAIN  provider=Splash model=${re(EM)} port=${port} .*the record ${re(id)}`));
  noLauncher(callsText());
  assert.doesNotMatch(piArgs().join(" "), /--thinking/,
    "SU4: the level is pi's and models.json's to pick, not a flag the conductor invents");
});

test("pibar main asks the port too: the record never silently outranks what is resident", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  serve(ED); // the engine changed hands after the restore wrote the record

  const r = await pibar(["main"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The line still names the MAIN leg — this command starts the main session, and a
  // session silently opened on the delegate weights is the wrong leg this schema forbids.
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", EM]);
  assert.match(r.stdout, new RegExp(`WARN  :${port} answers ${re(ED)}, not the ${re(EM)} this line names`),
    "a record naming a weight the engine no longer holds is said out loud, never trusted quietly");
  noLauncher(callsText());
});

test("pibar main falls back to the port, then to the session declaration, and says which it used", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.model = ""; // a request whose restore never resolved an id
  writeState(id, state);

  serve(ED);
  const asked = await pibar(["main"]);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", ED]);
  assert.match(asked.stdout, new RegExp(`the engine on 127\\.0\\.0\\.1:${port}`));

  serve(""); // nothing home
  const down = await pibar(["main"]);
  assert.equal(down.status, 0, down.stdout + down.stderr);
  assert.deepEqual(piArgs(), ["--provider", "Splash", "--model", EM]);
  assert.match(down.stdout, /the SM session's own declaration \(\$PI_MODEL\)/);
  assert.match(down.stdout, new RegExp(`WARN  :${port} answers nothing`),
    "a line that cannot connect says so before the session fails, not after");
  noLauncher(callsText());
});

test("pibar main --print prints one runnable line and starts nothing", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id])).status, 0);
  const before = callsText().length;

  const r = await pibar(["main", "--print", "--session", "sess-parent-1"]);
  assert.equal(r.status, 0, r.stderr);
  // The line names the client pibar WOULD exec — the seam's, here — not a literal `pi`:
  // a printed line that names a different program than the one that runs is a fiction.
  assert.equal(r.stdout.trim(),
    `${join(FAKE_BIN, "pi")} --provider Splash --model ${EM} --session sess-parent-1`);
  assert.equal(callsText().split("\n").filter((l) => /^pi( arg=|$)/.test(l)).length, 0,
    "--print shows the line; it does not exec it");
  assert.equal(callsText().slice(before).match(/cmd=(up|stop|restart)\b/g), null,
    "--print touches no engine verb");
  noLauncher(callsText());
});

test("pibar main with no pi client on PATH prints the line it could not run, and exits 127", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const r = await pibar(["main", "--session", "s-1"], { env: { PIBAR_PI: "no-such-pi-client" } });
  assert.equal(r.status, 127, r.stdout + r.stderr);
  // R1-F1: the fallback used to print `pi …` while refusing `no-such-pi-client` — the
  // operator copied a line for a client pibar had just said it could not find.
  assert.match(r.stdout, new RegExp(`no-such-pi-client --provider Splash --model ${re(EM)} --session s-1`));
  assert.doesNotMatch(r.stdout, /(^|\s)pi --provider/, "the line names the client that was refused");
  noLauncher(callsText());
});

test("pibar main with no EM source anywhere refuses instead of guessing a model", async () => {
  // A session that declares no provider or model is the one case with no EM source:
  // the record names none either (this case writes none), and the port answers
  // nothing — `pi` must not be exec'd with an empty model or a guessed one.
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.model = "";
  writeState(id, state);
  serve("");
  const r = await pibar(["main"], { env: { PI_MODEL: "", PI_PROVIDER: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /no EM model/,
    "a session with nothing to say about EM refuses, rather than landing pi on a model it never declared");
  assert.deepEqual(callsText().split("\n").filter((l) => l === "pi" || l.startsWith("pi arg=")),
    [], "no pi was exec'd");
  noLauncher(callsText());
});

test("pibar main is refused while the box is held, like every other verb", async () => {
  writeFileSync(join(home, "hold"), "held by hand — the box is mine now\n");
  const r = await pibar(["main", "--print"]);
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.match(r.stdout, /HELD/);
  assert.doesNotMatch(r.stdout, /pi --provider/, "held prints no line and starts nothing");
});
