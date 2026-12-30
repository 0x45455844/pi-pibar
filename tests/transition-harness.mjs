/**
 * The transition: how EM gets out of ED's way, DERIVED per pair.
 *
 * The design is docs/transition.md and the gate is its last section, all three clauses:
 *
 *   1. a `none` leg logs ZERO engine verbs and leaves EM untouched; a `stop` leg issues
 *      exactly the EM verbs the restart path drives — stop EM, then up EM — against the
 *      box's port and never against ED's — asserted on the fake ctl's call log (`cmd=`
 *      lines), not on the prose of a log line;
 *   2. the row-1 swap is pinned VERB FOR VERB identical to today, so a regression there is a
 *      test failure and not a dead engine;
 *   3. a pair whose EM pibar cannot stop is refused naming `stop`, before any engine verb.
 *
 * THREE ENGINES, ONE MACHINE. `Splash` is EM, on the box's port. `Local27B` is a second engine
 * on a second port of the same host, which is what derives `stop`. `Remote27B` is declared on
 * `localhost` while the box's own socket is `127.0.0.1`: same machine, same socket, two
 * spellings — and `PIBAR_LOCAL_HOSTS` is the seam that says which spelling names this box,
 * which is the only way the remote arm is testable on one machine. A URL cannot tell you, and a
 * rule that guessed from the URL is the bug the seam exists to prevent.
 *
 * The declaration file is GENERATED from those three rows rather than read from the fixture:
 * the fixture's `OMLX` row names `:8000`, a fixed port this suite does not own (oMLX runs
 * there), and the transition gates a leg on ED's DECLARED triple — so the declared port has to be a
 * socket the suite answers.
 *
 * What the fake engine adds for this file: /status, and the knobs `busy-<port>` (one engine
 * mid-turn while another sits idle). The release door is retired; nothing here reads
 * weights or releases.
 *
 * The suite runs as TWO shards (transition-pairs: the derived pair's verbs and the cold-start
 * contract; transition-refusals: a refusal is not an empty port, and the record-shaped refusals), because
 * `node --test` gives one process per FILE and runs files in parallel. This module holds
 * the setup and the helpers; each shard holds its cases, unchanged.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";
import { bodyAt } from "./brief.mjs";

export const REPO = resolve(import.meta.dirname, "..");
export const PIBAR = join(REPO, "bin", "pibar");
export const FAKE_BIN = join(REPO, "tests", "fake-bin");
export const PY = process.env.PY || "python3";

export const EM = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
// ED's ids. The local one is the oMLX-family row: `sig()` gives it `27b/?`, so the identity
// half of the leg gate is a warning and not a refusal (the per-provider matcher owns that).
export const ED_LOCAL = "Qwen3.8-27B-oQ6e-fp16-mtp";
export const ED_REMOTE = "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL";

export let emServer, emPort;
export let edLocalServer, edLocalPort;
export let edRemoteServer, edRemotePort;
export let edHttpServer, edHttpPort;
export let edNowhereServer, edNowherePort;
export let root, stateDir, home, calls, bodyFile, modelsFile, enginesFile, tick = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-transition-"));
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
  edRemoteServer = startFakeEngine(stateDir);
  edRemotePort = await bind(edRemoteServer);
  // The two refusal arms of the cold-start contract: a tier-0 row and a tier-1 row whose family ships no
  // ctl at all. Both ports stay dead — the booking branch asks the declaration, and
  // the refusal must name the missing verb or ctl. The tier-0 arm is synthetic since
  // the step-up: OMLX stepped up to the tier its shim earns, and the fixture's only tier-0
  // row (Splash2) is remote — a remote ED derives `none` before the booking gate, so
  // no real provider reaches this refusal on this box. The row is a declaration, not
  // a box: it pins the rule (tier 0 answers nothing pibar could start).
  edHttpServer = startFakeEngine(stateDir);
  edHttpPort = await bind(edHttpServer);
  edNowhereServer = startFakeEngine(stateDir);
  edNowherePort = await bind(edNowhereServer);

  // The declarations. `Splash` is the box's socket, spelled the way `$HOST` spells it;
  // `Local27B` is a second socket on the SAME host, which is the whole of what makes a pair
  // `stop`; `Remote27B` is spelled `localhost`, which the seam can rule non-local while the
  // socket underneath is the same machine's.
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
      Remote27B: {
        baseUrl: `http://localhost:${edRemotePort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show m2-8100",
        models: [{ id: ED_REMOTE, reasoning: true, input: ["image", "text"] }],
      },
      HttpOnly27B: {
        baseUrl: `http://127.0.0.1:${edHttpPort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show 8100",
        models: [{ id: "httponly-27b-dead", reasoning: true, input: ["text"] }],
      },
      Local57B: {
        baseUrl: `http://127.0.0.1:${edNowherePort}/v1`,
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/omlx-ctl key --show 8000",
        models: [{ id: "nowhere-57b-dead", reasoning: true, input: ["text"] }],
      },
    },
  }));

  // The declaration file is GENERATED from these rows, not read from the fixture (the
  // header says so): the fixture's rows mirror tests/fixtures/models.json, and this
  // suite's providers are its own. Local27B carries the family the cold-start contract
  // spends — mlx-vlm, tier 1, the twin in tests/fake-bin answers its verbs.
  enginesFile = join(root, "engines.json");
  writeFileSync(enginesFile, JSON.stringify({
    engines: {
      Splash: { family: "splash", tier: 3 },
      Local27B: { family: "mlx-vlm", tier: 1 },
      Remote27B: { family: "splash", tier: 0 },
      HttpOnly27B: { family: "httponly", tier: 0 },
      Local57B: { family: "nowhere", tier: 1 },
    },
  }));
});

after(() => {
  emServer.close();
  edLocalServer.close();
  edRemoteServer.close();
  edHttpServer.close();
  edNowhereServer.close();
  rmSync(root, { recursive: true, force: true });
});

export function resetHome() {
  tick += 1;
  home = join(root, `home-${tick}`);
  mkdirSync(join(home, "state"), { recursive: true });
  mkdirSync(join(home, "log"), { recursive: true });
  calls = join(root, `calls-${tick}`);
}

beforeEach(() => {
  resetHome();
  for (const junk of ["busy", "pane-seq", "pane-line", "hygiene.txt"])
    rmSync(join(stateDir, junk), { force: true });
  for (const p of [emPort, edLocalPort, edRemotePort, edHttpPort, edNowherePort]) {
    for (const junk of ["busy", "dies", "foreign-key", "no-status", "flagged", "loading"])
      rmSync(join(stateDir, `${junk}-${p}`), { force: true });
  }
  serve(emPort, EM);
  serve(edLocalPort, ED_LOCAL);
  serve(edRemotePort, ED_REMOTE);
});

export function env(over = {}) {
  const merged = {
    PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
    HOME: process.env.HOME,
    PIBAR_HOME: home,
    PIBAR_CTL: FAKE_BIN,
    PIBAR_MODELS_JSON: modelsFile,
    // The capabilities file — the same hermeticity the models file carries, and
    // GENERATED beside it: this suite's providers, its own tiers.
    PIBAR_ENGINES_JSON: enginesFile,
    PIBAR_PORT: String(emPort),
    PIBAR_HOST: "127.0.0.1",
    PI_PROVIDER: "Splash",
    PI_MODEL: EM,
    PIBAR_ED_PROVIDER: "Splash",
    PIBAR_ED_MODEL: ED_REMOTE,
    PIBAR_POLL_S: "0.05",
    // The fake engine has no SSD to drain — the production drain wait is a per-test opt-in.
    PIBAR_STOP_DRAIN_S: "0",
    PIBAR_BUSY_WAIT_S: "2",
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
    FAKE_DEFAULT_MODEL: ED_REMOTE,
    FAKE_PI_PIDS: "4242",
    FAKE_PANE_SEQ: join(stateDir, "pane-seq"),
    FAKE_PANE_LINE: join(stateDir, "pane-line"),
    ...over,
  };
  // The box default decoupled ED from the session's provider (the ED menu's
  // default pair — bin/pibar's ED_PROVIDER default, resolved from ed-menu.json),
  // so the suite pins the pair explicitly: a case overriding PI_PROVIDER drags
  // ED along, unless it names its own.
  if (!("PIBAR_ED_PROVIDER" in over) && merged.PI_PROVIDER) {
    merged.PIBAR_ED_PROVIDER = merged.PI_PROVIDER;
  }
  return merged;
}

// Async for the same reason every other pibar suite is async: the fake engines are
// in-process servers, and a synchronous spawn blocks the event loop that answers them.
export function pibar(args, over = {}) {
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

export const run = (args, over = {}) => pibar(args, { brief: false, ...over });

export const requestId = (text) => {
  const m = /r-\d{4}-\d{2}-\d{2}-\d{6}/.exec(text);
  assert.ok(m, `no request id in:\n${text}`);
  return m[0];
};
export const STATE_PY = join(REPO, "lib", "state.py");
export const readState = (id) => {
  const r = spawnSync(PY, [STATE_PY, "view", join(home, "state", `${id}.json`)], { encoding: "utf8" });
  assert.equal(r.status, 0, `state.py view failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
};
export const readLog = (id) => readFileSync(join(home, "log", `${id}.log`), "utf8");
export const recorded = () => (existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : []);
export const callsText = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");

// THE CONTROL THAT MATTERS. Every `$CTL/splash-ctl` invocation lands one `cmd=… port=… MODEL=…`
// line in the fake ctl's log, so "pibar touched no engine" is a fact about a file rather than a
// reading of a sentence. The port and the model are kept in the string: a leg that stopped the
// WRONG engine is exactly as bad as one that stopped an engine, and dropping the arguments
// would let that pass.
export const ctlCalls = () => callsText().split("\n")
  .filter((line) => /^cmd=(up|stop|restart)\b/.test(line))
  .map((line) => line.split(" TEMPERATURE=")[0]);
export const served = (p) => (existsSync(join(stateDir, String(p)))
  ? readFileSync(join(stateDir, String(p)), "utf8").trim() : "");
export const serve = (p, id) => writeFileSync(join(stateDir, String(p)), id);
// Poll a predicate until it holds or the window closes — the contract test needs
// to act DURING a leg (the owner's keystroke lands inside the wait), and the
// leg is a child process whose verb log is a file.
export const waitFor = async (pred, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("waitFor: condition never met within " + ms + "ms");
};
// A HAND AT THE RECORD. Both safety nets below fire on a record `ask` did not write — one from
// before the transition field, one from a hand — so the test does what the fiction says and edits the file.
// `state.py set` is deliberately not used: its writer gate is the thing that stops a stray
// process editing a record, and a test that went through the gate would not be a hand.
export const editTransition = (id, value) => {
  const p = join(home, "state", `${id}.json`);
  const rec = JSON.parse(readFileSync(p, "utf8"));
  if (value === null) delete rec.engine.em.transition;
  else rec.engine.em.transition = value;
  writeFileSync(p, JSON.stringify(rec));
};


// The shards import the toolkit through here, one source for both halves.
export { assert, spawn, spawnSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
         readdirSync, rmSync, writeFileSync, tmpdir, join, resolve };
export { startFakeEngine, bodyAt };
