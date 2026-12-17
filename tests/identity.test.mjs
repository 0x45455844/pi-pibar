/**
 * The identity matcher may not merge two models the declaration names.
 *
 * `same_weights()` answered "is this the model I asked for?" on `sig()`: two
 * families by keyword, times a quant. That was sound while a provider
 * named one model, and it is a false proof the moment a provider names two whose
 * family and quant agree — which is what a box gets when its second model is a
 * sibling finetune of the first (`…-flash-next-aaa-ud-q4_k_xl` beside
 * `…-flash-next-bbb-ud-q4_k_xl`, both `flash/q4`). The harm is not a leg that fails:
 * it is the exit rule printing "EM is already up on the main leg" over a port
 * serving the sibling, and the record pinning an EM restore that never happened.
 * The one line the gate reads is the one line that must not be guessed.
 *
 * The matcher survives, narrowed, in `lib/port.py identity()`: VERBATIM first, then
 * `sig()` for a side the
 * declaration does not name — an engine that spells its own weights differently from
 * every declared row (the third case below). What it lost is only the power to call
 * two declared rows one model, which is a fact the declaration states and the
 * matcher cannot outweigh.
 *
 * The gate is `ask`'s own box pre-flight, asked as a dry run: the pre-flight runs
 * before the dry-run's early exit, and it is the first place a port is asked what it
 * serves. No state file, no job, no engine verb — and no brief, because the brief is
 * not what is under test.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");

// The two rows one provider declares. Same family, same quant: `sig()` gives them
// one signature, and that is the whole of the bug.
const MAIN = "qwen3.8-flash-next-main-ud-q4_k_xl";
const SIBLING = "qwen3.8-flash-next-sibling-ud-q4_k_xl";
// A row NO provider declares: an engine spelling its own weights differently is the
// case `sig()` exists for, and narrowing the matcher must not refuse it.
const SPELLING_DIFFERENT = "qwen3.8-flash-next-main-ud-q4_k_xl-v2";

let server, port, root, home, stateDir, modelsFile;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-identity-"));
  home = join(root, "home");
  stateDir = join(root, "engine");
  mkdirSync(home, { recursive: true });
  mkdirSync(stateDir);

  server = startFakeEngine(stateDir, 0);
  await new Promise((done) => server.once("listening", done));
  port = server.address().port;

  // One provider, two declared rows, spelled the way the declaration spells a socket
  // this box drives. `Strata` is the tier-1 family the real round runs on.
  modelsFile = join(root, "models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/strata-ctl key --show 8080",
        models: [
          { id: MAIN, reasoning: true, input: ["text", "image"] },
          { id: SIBLING, reasoning: true, input: ["text", "image"] },
        ],
      },
    },
  }));
});

after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

const serve = (id) => writeFileSync(join(stateDir, String(port)), id);

beforeEach(() => {
  for (const junk of ["busy", "pane-seq", "pane-line", `dies-${port}`, "hygiene.txt"])
    rmSync(join(stateDir, junk), { force: true });
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PIBAR_PORT: String(port),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Strata",
    PI_MODEL: MAIN,
    PIBAR_SUBMIT: "none",
    PIBAR_LAUNCHCTL: join(FAKE_BIN, "launchctl"),
    PIBAR_PI: join(FAKE_BIN, "pi"),
    PI_SESSION_ID: "sess-parent-1",
    PI_SESSION_FILE: join(root, "parent.jsonl"),
    FAKE_STATE: stateDir,
    FAKE_EM_MODEL: MAIN,
    ...over,
  };
}

// Async because the fake engine is an in-process server and a synchronous spawn
// blocks the loop that answers it.
function ask(over = {}) {
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, ["ask", "--dry-run", "--role", "reviewer", "--mode", "forward",
                                "--ed-provider", "Strata", "--ed-model", SIBLING],
                        { stdio: ["ignore", "pipe", "pipe"], env: env(over) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

test("a port serving the sibling is not the main leg", async () => {
  serve(SIBLING);
  const r = await ask();
  assert.notEqual(r.status, 0,
                  `the matcher merged two declared models:\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /not the main leg/, "the refusal did not name what it saw");
  assert.match(r.stdout, new RegExp(SIBLING), "the refusal did not print the served id");
});

test("the declared row itself passes the pre-flight", async () => {
  serve(MAIN);
  const r = await ask();
  assert.equal(r.status, 0, `the main leg was refused:\n${r.stdout}${r.stderr}`);
});

test("a malformed model row does not shrink the id list the matcher sees", async () => {
  // `all_declared_ids` must see every row it can read: a provider whose models array
  // carries one good row, one unreadable one and one more good row must still hand
  // the matcher both good ids. The alternative — print only the rows that came
  // before the error — is a partial list, and the sibling guard would then merge
  // the two as one model exactly when a misspelled row is present.
  const broken = join(root, "models-broken.json");
  writeFileSync(broken, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/strata-ctl key --show 8080",
        models: [
          { id: MAIN, reasoning: true, input: ["text", "image"] },
          "not-a-row",
          { id: SIBLING, reasoning: true, input: ["text", "image"] },
        ],
      },
    },
  }));
  serve(SIBLING);
  const r = await ask({ PIBAR_MODELS_JSON: broken });
  assert.notEqual(r.status, 0,
                  `a partial id list merged two declared models:\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /not the main leg/, "the refusal did not name what it saw");
  assert.match(r.stdout, new RegExp(SIBLING), "the refusal did not print the served id");
});

test("a spelling no declaration names still rides the matcher", async () => {
  serve(SPELLING_DIFFERENT);
  const r = await ask();
  assert.equal(r.status, 0,
               `the matcher was narrowed past its own case:\n${r.stdout}${r.stderr}`);
});
