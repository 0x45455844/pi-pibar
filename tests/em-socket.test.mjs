/**
 * EM1.e — the EM's SOCKET travels with the declaration and then with the record.
 *
 * EM1.c put the session's provider and model in the record and EM1.d put its family
 * there, but every EM-side verb and probe still read `$HOST`/`$PORT`, whose default
 * is this box's first engine (`PIBAR_PORT:-8100`). A session declared on another
 * socket therefore wrote a record naming the declared triple while its pre-flight,
 * its `stop`, its `up` and its restore were aimed at the default — the record and the
 * verbs disagreeing about which engine a leg is on, which is the disagreement this
 * file refuses everywhere else (`engine.em.transition` exists for exactly that).
 * Measured on the box that found it: the pre-flight refused over a live engine,
 * because it was asking a port the session never named.
 *
 * Two halves, and only the second one is safe:
 *
 *   * `ask` takes the socket from the EM triple. An explicit `PIBAR_HOST`/`PIBAR_PORT`
 *     stays the operator's seam and wins — the suite itself rides that seam.
 *   * `use_recorded_models` restores it, because a launchd one-shot is handed PATH and
 *     HOME and nothing else. Without this half the ask could aim correctly and the
 *     detached `run` would still drive the default: the record would be a statement
 *     about a socket no verb obeys.
 *
 * The first case asks the pre-flight over a fixture whose socket is NOT the default
 * and asserts the box default is never named. The second writes a real record, then
 * types the escape hatch — `pibar restore` — and reads the argv the fake ctl was
 * actually handed.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt } from "./brief.mjs";

const REPO = resolve(import.meta.dirname, "..");
const PIBAR = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const PY = process.env.PY || "python3";
const STATE_PY = join(REPO, "lib", "state.py");

const MODEL = "qwen3.8-flash-next-socket-ud-q4_k_xl";
// The delegate row of the same provider. The escape-hatch case needs the port to be
// standing on the DELEGATE's weights when `restore` is typed — that is the only state
// in which the exit rule has a restart to issue rather than "already up".
const SIBLING = "qwen3.8-flash-next-delegate-ud-q4_k_xl";
// The box default. The suite never mounts an engine on it, and the point of the
// second case is that no verb is aimed there.
const DEFAULT_PORT = 8100;

let server, port, root, home, stateDir, calls, modelsFile, bodyFile, tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-em-socket-"));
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

  server = startFakeEngine(stateDir, 0);
  await new Promise((done) => server.once("listening", done));
  port = server.address().port;

  // The declaration names the socket. `PIBAR_PORT` is deliberately NOT set by this
  // suite, so the built-in default is live and the two are different numbers.
  modelsFile = join(root, "models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/strata-ctl key --show 8080",
        models: [
          { id: MODEL, reasoning: true, input: ["text", "image"] },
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
const resetHome = () => {
  tick += 1;
  home = join(root, `home-${tick}`);
  mkdirSync(join(home, "state"), { recursive: true });
  mkdirSync(join(home, "log"), { recursive: true });
  calls = join(root, `calls-${tick}`);
};

beforeEach(() => {
  resetHome();
  for (const junk of ["busy", "pane-seq", "pane-line", `dies-${port}`, `loading-${port}`])
    rmSync(join(stateDir, junk), { force: true });
  serve(MODEL);
});

function env(over = {}) {
  return {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PI_PROVIDER: "Strata",
    PI_MODEL: MODEL,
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
    FAKE_EM_MODEL: MODEL,
    FAKE_DEFAULT_MODEL: MODEL,
    FAKE_PI_PIDS: "4242",
    FAKE_PANE_SEQ: join(stateDir, "pane-seq"),
    FAKE_PANE_LINE: join(stateDir, "pane-line"),
    ...over,
  };
}

function pibar(args, over = {}) {
  const { env: extra, ...rest } = over;
  return new Promise((done, fail) => {
    const child = spawn(PIBAR, args, { stdio: ["ignore", "pipe", "pipe"], ...rest, env: env(extra || {}) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

const recordedCalls = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
const requestId = (text) => {
  const m = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(m, `no request id in:\n${text}`);
  return m[0];
};

test("the pre-flight asks the socket the session declared", async () => {
  const r = await pibar(["ask", "--dry-run", "--role", "reviewer", "--mode", "forward",
                         "--ed-provider", "Strata", "--ed-model", SIBLING]);
  assert.equal(r.status, 0, `the declared socket was refused:\n${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, new RegExp(`:${DEFAULT_PORT}\\b`),
                      "the EM side named the box default, not the declared socket");
  assert.match(r.stdout, new RegExp(`127\\.0\\.0\\.1:${port}`), "no line named the declared socket");
});

test("an explicit PIBAR_PORT stays the operator's seam", async () => {
  const r = await pibar(["ask", "--dry-run", "--role", "reviewer", "--mode", "forward",
                         "--ed-provider", "Strata", "--ed-model", SIBLING],
                        { env: { PIBAR_PORT: String(port) } });
  assert.equal(r.status, 0, `the seam was overridden:\n${r.stdout}${r.stderr}`);
});

test("the escape hatch drives the recorded socket, not the default", async () => {
  const asked = await pibar(["ask", "--role", "reviewer", "--mode", "forward",
                             "--ed-provider", "Strata", "--ed-model", SIBLING,
                             "--task", bodyFile]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const record = JSON.parse(spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)],
                                      { encoding: "utf8" }).stdout);
  assert.equal(record.engine.em.port, port, "the record did not pin the declared socket");

  rmSync(calls, { force: true });
  // The port is left on the delegate's weights: that is the state a swap dies in, and
  // the only one where the exit rule owes a restart rather than "already up".
  serve(SIBLING);
  const restored = await pibar(["restore"]);
  assert.equal(restored.status, 0, `restore refused:\n${restored.stdout}${restored.stderr}`);
  const verbs = recordedCalls().split("\n").filter((line) => line.startsWith("strata-ctl "));
  assert.ok(verbs.length > 0, `restore issued no ctl verb:\n${restored.stdout}`);
  const stray = verbs.filter((line) => new RegExp(` ${DEFAULT_PORT}\\b`).test(line));
  assert.deepEqual(stray, [], "a verb was aimed at the box default");
  assert.ok(verbs.some((line) => new RegExp(`^strata-ctl (restart|up) ${port}\\b`).test(line)),
            `no EM start named the recorded socket:\n${verbs.join("\n")}`);
});
