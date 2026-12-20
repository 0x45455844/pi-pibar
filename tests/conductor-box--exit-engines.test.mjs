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


test("a cacheless EM is not refused — the cold return is NAMED, a name not a gate", async () => {
  // The cache names, it does not gate (ruling 20). A Strata model nobody moved — no
  // model_tiers entry — answers the provider's tier 1: no cache that survives the
  // swap, so the return is COLD — the ask says so at the keyboard and proceeds; the
  // warm-return gate verdicts it after the fact. The tier is read as the PAIR's now
  // (ask-em-tier.test.mjs pins the reading), so the cacheless fixture is the model the
  // declaration moves for nobody.
  const modelsFile = join(root, "strata-models.json");
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl-nomove";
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
  const r = await pibar(["ask", "--dry-run"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_PROVIDER: "Strata",
    PIBAR_ED_MODEL: "qwen3.8-27b-unsloth-ud-q6_k_xl",
  }});
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /tier 1/);
  assert.match(r.stdout, /no cache that survives the swap/);
  assert.match(r.stdout, /the return is COLD/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a dry-run ask wrote a state file");
});
test("a cacheless EM's none leg is named too — the name is not scoped to the transition", async () => {
  // The none transition drives no verb and leaves EM standing, but the cache is the
  // same question everywhere: a cacheless EM's return is cold, and the name fires on
  // every non-standalone shape. The remote arm is testable on one machine through the
  // documented seam (lib/leg.py: PIBAR_LOCAL_HOSTS says which host string names this
  // box) — `localhost` verbatim is not `nowhere`, so the pair derives `none`, and the
  // leg gate still reaches a local ED that answers.
  const modelsFile = join(root, "strata-models.json");
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl-nomove";
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
      Splash2: {
        baseUrl: `http://localhost:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/splash-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const r = await pibar(["ask", "--dry-run"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_PROVIDER: "Splash2",
    PIBAR_ED_MODEL: sessionEM,
    PIBAR_LOCAL_HOSTS: "nowhere",
  }});
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /transition  none/);
  assert.match(r.stdout, /no cache that survives the swap/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a dry-run ask wrote a state file");
});
test("a tier-0 EM is refused at ask for a verb-needing transition, naming the verbs it cannot shell", async () => {
  // The owner moved: OMLX stepped up to the tier its shim earns, and the arm that
  // genuinely is tier 0 is the remote one. Splash2 as the session's EM: the pair derives
  // `restart` (EM and ED are one declared socket), and the tier gate refuses before the
  // record exists — naming stop, up and restart, the verbs a remote engine cannot be
  // shelled for (engines.md: the transition is derived from the declarations, and the
  // tier says what this box can do with the pair).
  const r = await pibar(["ask"], { env: {
    PI_PROVIDER: "Splash2",
    PI_MODEL: "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL",
  }});
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /tier 0/);
  assert.match(r.stderr, /needs stop, up and restart/);
  assert.match(r.stderr, /Splash2/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(callsText().trim(), "", "a refused ask asked no engine verb");
});
test("the step-up — OMLX resolves at the censused tier and the round shells omlx-ctl verb for verb", async () => {
  // Tier 0 was a fact about the missing omlx-ctl shim, not the engine. The shim shipped
  // and the census measured the restart switch (9.6 s) and refused the family
  // from the dynamic rung (in-process 16.3 s loses) — so the fixture declares the tier
  // the shim earns, and this round pins the loop DRIVING it: the stop leg's verbs and
  // the exit rule's restart, asserted on the fake ctl's recorded argv, not on the prose
  // of a log line. Tier 1 declares no cache that survives the swap — the ask NAMES
  // the cold return and proceeds (a name, not a gate).
  const omlxEM = "Qwen3.8-27B-oQ6e-fp16-mtp";
  const modelsFile = join(root, "omlx-models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      OMLX: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/omlx-ctl key --show ${port}`,
        models: [{ id: omlxEM, reasoning: true, input: ["text"] }],
      },
    },
  }));
  serve(omlxEM);
  const asked = await pibar(["ask"], { env: {
    PI_PROVIDER: "OMLX",
    PI_MODEL: omlxEM,
    PIBAR_MODELS_JSON: modelsFile,
  }});
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const rec = readState(id);
  assert.equal(rec.engine.em.provider, "OMLX", "the record pins the session's provider");
  assert.equal(rec.engine.em.family, "omlx", "the record pins the censused family");
  assert.equal(rec.engine.em.model, omlxEM, "the record pins the port's answer");
  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const text = callsText();
  assert.equal(text.includes("splash-ctl"), false,
    `no verb shelled the splash ctl — the family table did not move:\n${text}`);
  assert.ok(text.includes(`omlx-ctl stop ${port}`), `the round stopped EM through omlx-ctl:\n${text}`);
  assert.ok(text.includes(`omlx-env MODEL=${ED}`), `the ED load carried the delegate model:\n${text}`);
  assert.ok(text.includes(`omlx-env MODEL=${omlxEM}`), `the restore carried the EM model:\n${text}`);
  assert.equal(served(), omlxEM, "the box ends on the session's EM");

  // The third verb, `restart`: the exit rule's restore on a box LEFT on the delegate
  // weights — the one state where `up` would no-op over a 27B. A record `ask` did not
  // write (the hand the suite's splash restore cases use), the delegate serving, and
  // the restore must shell restart, not up.
  writeState(id, {
    phase: "ed_ready", phase_at: 0, history: [], lease: {}, timing: {}, log: "",
    request: { id, role: "reviewer", repo: REPO, deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "OMLX", port: port, model: omlxEM },
              ed: { provider: "OMLX", port: port, model: ED } },
  });
  serve(ED);
  const r = await pibar(["restore"]);
  assert.equal(r.status, 0, r.stderr);
  const after = callsText();
  assert.ok(after.includes(`omlx-ctl restart ${port}`),
    `the restore on delegate weights shelled restart, not up:\n${after}`);
  assert.equal(served(), omlxEM, "the box ends on the session's EM after the restore");
});
test("SPLASH_CMD is exported for a splash EM, from the record's pin", async () => {
  // The job's SPLASH_CMD contract is splash-only: job_path_from_state reads engine.bin
  // from the record and exports it ONLY when the family is splash — a non-splash family's
  // ctl resolves no bare binary, so it gets no export (bin/pibar job_path_from_state).
  // Asserted on the ctl's recorded env, not on the shell: every EM-side ctl call that
  // recorded its env must see the record's own pin.
  const asked = await pibar(["ask"], { env: { SPLASH_CMD: "" } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const bin = readState(id).engine.bin;
  assert.ok(bin, "the splash record pins engine.bin");
  const ran = await pibar(["run", id], { env: { SPLASH_CMD: "" } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const texts = [...callsText().matchAll(/cmd=\w+ port=\d+ .* SPLASH_CMD=([^\s]+)/g)].map((m) => m[1]);
  assert.ok(texts.length > 0, `no EM-side ctl recorded its env:\n${callsText()}`);
  assert.ok(texts.every((v) => v === bin),
    `every EM-side ctl saw the record's pin: ${texts.join(", ")}`);
});
test("SPLASH_CMD is NOT exported for a non-splash family", async () => {
  // The other half of the contract: a family whose ctl resolves no bare binary carries no
  // export — the record pins no engine.bin for it, so nothing is exported.
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  const edModel = "qwen3.8-27b-unsloth-ud-q6_k_xl";
  const modelsFile = join(root, "strata-models-env.json");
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
  const asked = await pibar(["ask"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_PROVIDER: "Strata",
    PIBAR_ED_MODEL: edModel,
    SPLASH_CMD: "",
  }});
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.bin, "", "a non-splash record pins no engine.bin");
  const ran = await pibar(["run", id], { env: { SPLASH_CMD: "" } });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const texts = [...callsText().matchAll(/strata-env SPLASH_CMD=([^\s]*)/g)].map((m) => m[1]);
  assert.ok(texts.length > 0, `strata-ctl was never asked:\n${callsText()}`);
  assert.ok(texts.every((v) => v === ""),
    `nothing exported SPLASH_CMD into strata-ctl: ${texts.join(", ")}`);
});
test("a box whose EM differs from every constant, asked with no env override, pins the record and restores that id", async () => {
  // The session declares an EM that is neither the old Flash-Next default nor the
  // built-in delegate model — the box whose EM is not a constant. Nothing in the
  // environment overrides it: the session is the only EM source.
  const sessionEM = "unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_XL";
  serve(sessionEM);
  const asked = await pibar(["ask"], { env: { PI_MODEL: sessionEM } });
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  assert.equal(readState(id).engine.em.model, sessionEM,
    "the record pins the port's answer, never a default");
  assert.equal(readState(id).engine.em.provider, "Splash", "the record pins the session's provider");
  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(callsText(), new RegExp(`cmd=(up|restart) port=${port} MODEL=${re(sessionEM)} `),
    "the EM-restore boots the recorded id, not a default");
  assert.equal(served(), sessionEM, "the box ends on the session's EM");
});
