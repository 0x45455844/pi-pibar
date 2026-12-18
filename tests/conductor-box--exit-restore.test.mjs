/**
 * the handoff boundary, the exit rule, and the box preconditions.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, re, stateRun, deadPid, initRepo, bodyAt, withBrief, bumpTick,
} from "./conductor-harness.mjs";
function gatelessRepo() {
  const dir = join(root, `repo-${bumpTick()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Fixture\n\nNo gate here.\n");
  // A commit, because §0's `scope:` is the repo's HEAD and the linter refuses an empty one.
  // GATELESS is still the point of the fixture: no `.gate`, so the ladder answers nothing.
  return initRepo(dir);
}
function emptyHandoffFile(extra = "") {
  const file = join(root, `handoff-${bumpTick()}.md`);
  writeFileSync(file, `---
id: r-boundary
role: reviewer
engine: ED/Splash:8100
parent_session: sess-parent-1
cwd: .
scope: [HEAD]
deadline_s: 60
---

## 1. TASK

Review the conductor in the repo named in the front matter.${extra ? ` ${extra}` : ""}

## 2. REASONING

- One implementation per rule, and the drift is invisible until one side decides differently.

## 3. JOB

- Read the boundary against the pins.

## 4. STATE

## 5. RULINGS

- A hand-typed §4 stays refused.

## 6. NEXT

1. Fix every finding and re-run the gate named in §3.
`);
  return file;
}
const swapVerbs = () => verbs().filter((v) => ["up", "stop", "restart"].includes(v));


test("restore from a box left on the delegate weights uses restart, not up", async () => {
  serve(ED);
  const id = requestId((await pibar(["ask"])).stdout);
  // `ask` refuses to swap away from a wrong-model EM, so pin the state by hand:
  writeState(id, {
    phase: "ed_ready", phase_at: 0, history: [], lease: {}, timing: {}, log: "",
    request: { id, role: "reviewer", repo: REPO, deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: EM }, ed: { provider: "Splash", port: port, model: ED } },
  });

  const r = await pibar(["restore"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(verbs().includes("restart"),
    "`up` no-ops on a ready server: printing 'restoring EM' over a 27B would be a lie");
  assert.equal(served(), EM);
  assert.match(readLog(id), /ACCEPT  leg=EM .*restored/);
});
test("restore over a BUSY delegate port proceeds by ruling 22 — the rude stop runs, the drop is logged", async () => {
  // The gate fixture: the engine reports busy at restore time. The exit rule is rude by
  // contract — pibar does not cater for the concurrency ED gets into while SD runs, and
  // ruling 9 makes the restore non-negotiable — so the verb runs (restart, no wait) and
  // the line that says why names the ruling. Both are pinned here.
  serve(ED);
  writeFileSync(join(stateDir, "busy"), "x");
  const id = requestId((await pibar(["ask"])).stdout);
  // `ask` refuses to swap away from a wrong-model EM, so pin the state by hand (the case
  // above does the same):
  writeState(id, {
    phase: "ed_ready", phase_at: 0, history: [], lease: {}, timing: {}, log: "",
    request: { id, role: "reviewer", repo: REPO, deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: EM }, ed: { provider: "Splash", port: port, model: ED } },
  });

  const r = await pibar(["restore"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(verbs().includes("restart"),
    "the exit rule waited on or stood down from a busy port — ruling 22 says it is rude by contract");
  assert.equal(served(), EM);
  const log = readLog(id);
  assert.match(log, /idle=no/, "restore must answer `idle=` — the liveness column is read, not `skipped`");
  assert.match(log, /mid-turn/);
  assert.match(log, /ruling 22/);
});
test("restore reads the recorded EM back, not the session default", async () => {
  // A record whose main leg is not the session's — the box whose EM is not the
  // session's declaration, which is exactly what a submitter that named one leaves
  // behind. A launchd one-shot inherits none of that shell's environment, so the
  // restore has to come off the record or it brings the box back on the wrong weights.
  const RECORDED_EM = "unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_XL";
  // Ask for the request id, then pin the state by hand: `ask` refuses to swap
  // away from a wrong-model EM, so a record whose EM is anything but the session's
  // declaration is written, not asked for.
  const id = requestId((await pibar(["ask"])).stdout);
  serve("");
  writeState(id, {
    phase: "ed_ready", phase_at: 0, history: [], lease: {}, timing: {}, log: "",
    request: { id, role: "reviewer", repo: REPO, deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: RECORDED_EM },
              ed: { provider: "Splash", port: port, model: ED } },
  });

  const r = await pibar(["restore"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(callsText(), new RegExp(`cmd=up port=${port} MODEL=${re(RECORDED_EM)} `),
    "the restore must start the recorded main leg, not the box default");
  assert.equal(served(), RECORDED_EM, "the box ends on the recorded main leg");
  assert.match(readLog(id), /ACCEPT  leg=EM .*restored/);
});
test("a restart round driven off the session-driven EM shells the session family's ctl", async () => {
  // The pair of pins this case carries, both from the session's own declaration and
  // nothing else: the record pins the family the ask resolved (engine.em.family=strata),
  // and the verbs shell $CTL/strata-ctl — no splash-ctl anywhere in the round, the same
  // rule the record-pinning case pins for the model. The fake strata-ctl records its
  // argv under its own prefix, so the log is read by shape, not by the cmd= prefix the
  // splash twin uses.
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  const edModel = "qwen3.8-27b-unsloth-ud-q6_k_xl";
  // The per-test declaration: the Strata row on the suite's own socket, with the engine's
  // own model so the record pins a port whose id it really serves. The shared fixture's
  // Strata row points at :8080, which this box does not own.
  const modelsFile = join(root, "strata-models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const asked = await pibar(["ask", "--mode", "forward"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_PROVIDER: "Strata",
    PIBAR_ED_MODEL: edModel,
  }});
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const rec = readState(id);
  assert.equal(rec.engine.em.provider, "Strata", "the record pins the session's provider");
  assert.equal(rec.engine.em.family, "strata", "the record pins the family the ask resolved");
  assert.equal(rec.engine.em.model, sessionEM, "the record pins the port's answer");
  const ran = await pibar(["run", id], { env: { PIBAR_ED_MODEL: edModel } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const text = callsText();
  assert.equal(text.includes("splash-ctl"), false,
    `no verb shelled the splash ctl — the family table did not move:\n${text}`);
  assert.match(text, /strata-ctl key \--show /,
    `the EM key came through strata-ctl:\n${text}`);
  assert.match(text, /strata-ctl stop /, "the restart leg stopped EM through strata-ctl");
  assert.match(text, /strata-ctl up /, "the restore started EM through strata-ctl");
  assert.equal(served(), sessionEM, "the box ends on the session's EM");
});
