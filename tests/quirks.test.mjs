/**
 * PM1.d — the quirks: the matcher is per-provider, `busy` refuses only the verbs that drop
 * and the bystander refusal is gone — a live unrelated port is never a refusal.
 *
 * The gate is the PM1.d row's own four cases, plus one half the row leaves lying in the seat:
 * the multi-model refusal path must stay UNCHANGED while the single-model path is added —
 * a matcher that "fixes" one case by widening the other is the failure mode that matters.
 *
 * Fixture, same shape as tests/transition-harness.mjs: `Splash` is EM on the box's port,
 * `Local27B` is a single-model provider on a second socket of this box (the family matcher
 * cannot judge `single-model`-shaped ids, which is the whole point of the fix), and `Two27B`
 * is a multi-model provider whose declaration has two rows, to hold the refusal path steady.
 * The `no-status` knob on the fake engine is what "an engine with no status door" means.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");

const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
// The single-model fixture row. Its model sigs to `27b/?` — the oMLX-family id, so it is not
// the shape PM1.d is about; what it carries is the one-row declaration that makes the served
// row the confirmation.
const ED_LOCAL = "Qwen3.8-27B-oQ6e-fp16-mtp";
// Two rows: the single-model case must not leak into a provider with a matcher-relevant
// declaration. The served id and the asked id sig to different signatures on purpose.
const ED_MULTI = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";
const MULTI_SERVED = "Qwen3.8-27B-oQ4-fp16-mtp";

let emServer, emPort;
let edLocalServer, edLocalPort;
let edMultiServer, edMultiPort;
let root, stateDir, home, calls, bodyFile, modelsFile, tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-quirks-"));
  stateDir = join(root, "engine");
  mkdirSync(stateDir);
  writeFileSync(join(root, "reviewer-prompt.md"), "You are the reviewer delegate.\n");
  writeFileSync(join(root, "profiles.json"), JSON.stringify({
    profiles: {
      reviewer: {
        description: "Fresh-context review",
        thinking: "medium",
        deadlineMs: 9000000,
        tools: ["read", "grep", "find", "ls", "bash"],
        prompt: join(root, "reviewer-prompt.md"),
      },
    },
  }));
  bodyFile = bodyAt(root, "BRIEF.md");

  const bind = async (server) => {
    await new Promise((done) => server.once("listening", done));
    return server.address().port;
  };
  emServer = startFakeEngine(stateDir);
  emPort = await bind(emServer);
  edLocalServer = startFakeEngine(stateDir);
  edLocalPort = await bind(edLocalServer);
  edMultiServer = startFakeEngine(stateDir);
  edMultiPort = await bind(edMultiServer);

  modelsFile = join(root, "models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Splash: {
        baseUrl: `http://127.0.0.1:${emPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show 8100",
        models: [{ id: EM, reasoning: true, input: ["text", "image"] }],
      },
      Local27B: {
        baseUrl: `http://127.0.0.1:${edLocalPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [{ id: ED_LOCAL, reasoning: true, input: ["text"] }],
      },
      Two27B: {
        baseUrl: `http://127.0.0.1:${edMultiPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [
          { id: ED_MULTI, reasoning: true, input: ["text", "image"] },
          { id: EM, reasoning: true, input: ["text"] },
        ],
      },
    },
  }));
});

after(() => {
  emServer.close();
  edLocalServer.close();
  edMultiServer.close();
  rmSync(root, { recursive: true, force: true });
});

function resetHome() {
  tick += 1;
  home = join(root, `home-${tick}`);
  mkdirSync(join(home, "state"), { recursive: true });
  mkdirSync(join(home, "log"), { recursive: true });
  calls = join(root, `calls-${tick}`);
}

beforeEach(() => {
  resetHome();
  for (const junk of ["busy", "pane-seq", "pane-line"])
    rmSync(join(stateDir, junk), { force: true });
  for (const p of [emPort, edLocalPort, edMultiPort]) {
    for (const junk of ["busy", "no-status", "dies"])
      rmSync(join(stateDir, `${junk}-${p}`), { force: true });
  }
  serve(emPort, EM);
  serve(edLocalPort, ED_LOCAL);
  serve(edMultiPort, ED_MULTI);
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_MODELS_JSON: modelsFile,
    // EM1.d: the capabilities file — the same hermeticity the models file carries.
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PIBAR_PORT: String(emPort),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_MODEL: ED_MULTI,
    PIBAR_POLL_S: "0.05",
    PIBAR_SETTLE_MAX: "3",
    PIBAR_LEASE_S: "30",
    PIBAR_READY_S: "2",
    PIBAR_SETTLE_S: "0",
    PIBAR_VERIFY_S: "0",
    PIBAR_GUARD_POLL_S: "0.05",
    PIBAR_SUBMIT: "none",
    PIBAR_LAUNCHCTL: join(FAKE_BIN, "launchctl"),
    PIBAR_PI: join(FAKE_BIN, "pi"),
    PI_SESSION_ID: "sess-parent-1",
    PI_SESSION_FILE: join(root, "parent.jsonl"),
    TMUX: "/tmp/fake-tmux,1,0",
    TMUX_PANE: "%1",
    PIBAR_DELEGATOR: join(root, "profiles.json"),
    PIBAR_SD_START_S: "0",
    FAKE_STATE: stateDir,
    FAKE_CALLS: calls,
    FAKE_EM_MODEL: EM,
    FAKE_DEFAULT_MODEL: ED_MULTI,
    FAKE_PI_PIDS: "4242",
    FAKE_PANE_SEQ: join(stateDir, "pane-seq"),
    FAKE_PANE_LINE: join(stateDir, "pane-line"),
    ...over,
  };
}

// Async for the same reason every other pibar suite is async: the fake engines are
// in-process servers, and a synchronous spawn blocks the event loop that answers them.
function pibar(args, over = {}) {
  const { env: extra, brief = true, ...rest } = over;
  const argv = args[0] === "ask" && brief && !args.includes("--task") && !args.includes("--dry-run")
    ? [...args, "--task", bodyFile]
    : args;
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, argv,
                        { stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

const requestId = (text) => {
  const m = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(m, `no request id in:\n${text}`);
  return m[0];
};
const readLog = (id) => readFileSync(join(home, "log", `${id}.log`), "utf8");
const serve = (p, id) => writeFileSync(join(stateDir, String(p)), id);

// ---------------------------------------------------------------- single-model

test("a single-model provider confirms on the served row, not on a family matcher", async () => {
  // The served id is a DIFFERENT signature by the matcher's own lights (27b/q4 against a
  // asked 27b/q6), so nothing here is a blind matcher waving the pair through: what carries
  // the leg is the one-row declaration — a provider that declares one model has exactly one
  // answer, so the served row IS the model. The refusal-by-matcher this replaces is the leg
  // refused for its own existence. The blind-pair half of the matcher is `quant-blind`, and
  // `tests/port.test.mjs` pins that where the fields are parsed.
  serve(edLocalPort, MULTI_SERVED);
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  const log = readLog(requestId(asked.stdout));
  assert.match(log, /leg-gate 127\.0\.0\.1:\d+.*match=no/, `the pair was not judged:\n${log}`);
  assert.match(log, /decision=proceed/, `the one-row declaration did not carry the leg:\n${log}`);
  assert.match(log, /single-model provider/, `the answer did not say WHY it proceeded:\n${log}`);
});

test("a multi-model provider still refuses a mismatched id, family-match for family-match", async () => {
  // The other half of the identity gate: the single-model bypass must not widen the path
  // for a provider with a matcher-relevant declaration. The served id sigs 27b/q4 against a
  // asked 27b/q6 — two signatures, two verdicts.
  serve(edMultiPort, MULTI_SERVED);
  const asked = await pibar(["ask", "--ed-provider", "Two27B", "--ed-model", ED_MULTI]);
  assert.equal(asked.status, 1, `a mismatched multi-model leg was accepted: ${asked.stdout}${asked.stderr}`);
  assert.match(readLog(requestId(asked.stdout)),
               new RegExp(`LEG-GATE FAIL  127\\.0\\.0\\.1:${edMultiPort} answers ${MULTI_SERVED}, not the delegate leg`));
});

// ---------------------------------------------------------------- busy

test("an engine with no status door is allowed, with the unanswered logged", async () => {
  // /status answers 404 and /v1/models answers — the shape of an engine with no door. The
  // models route finds its id, the busy probe finds nothing to say, and the gate accepts
  // with the reason in the log: an engine that cannot say whether it is idle is not an
  // engine that is busy. The WORD is `unanswered`, not the old `unknown`: one vocabulary
  // for "this read did not answer" across the reads, so a log line cannot be read as the
  // other non-answer, `refused`.
  writeFileSync(join(stateDir, `no-status-${edLocalPort}`), "x");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, asked.stderr);
  assert.match(readLog(requestId(asked.stdout)),
               new RegExp(`LEG-GATE  127\\.0\\.0\\.1:${edLocalPort} cannot say whether it is idle \\(unanswered\\)`));
});

test("a busy ED is a warning, not a refusal: the leg queues behind the turn", async () => {
  // `admission.waiting` and `scheduler.queued` count requests that are WAITING, so a busy
  // ED is normal concurrency on a shared engine: this leg waits its turn and answers later.
  // The asymmetry is deliberate and pinned the other way in `transition-pairs.test.mjs`: the
  // SWAP refuses a busy EM, because `stop` does not make a mid-turn session wait — it drops
  // the weights under it.
  writeFileSync(join(stateDir, `busy-${edLocalPort}`), "one request in service");
  const asked = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(asked.status, 0, `a busy ED was refused: ${asked.stdout}${asked.stderr}`);
  const log = readLog(requestId(asked.stdout));
  assert.match(log, new RegExp(`LEG-GATE  127\\.0\\.0\\.1:${edLocalPort} is mid-turn`),
               `the busy ED did not say so in the log:\n${log}`);
  assert.match(log, /queues behind it/);
});

// ---------------------------------------------------------------- needs, not bystanders

test("a live unrelated port never refuses the leg — the gates read the needs", async () => {
  // The bystander refusal answered the wrong question: a restart leg was refused because
  // an unrelated engine was resident on a port the leg does not own — oMLX on :8000 is
  // not a reason to stop a swap whose EM and ED both fit. 8080 is a port the legs declare none of (the leg's own port is 8100), and it is live
  // in this case.
  const asked = await pibar(["ask"], {
    env: { FAKE_BYSTANDERS: "8080" },
  });
  assert.equal(asked.status, 0, asked.stderr);
  assert.doesNotMatch(readLog(requestId(asked.stdout)), /second engine is resident/);
});
