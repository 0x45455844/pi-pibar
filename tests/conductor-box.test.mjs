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


// --------------------------------------------------------- the handoff boundary

// The boundary is `run` asking the FROZEN linter about the file the leg will read, before
// the first engine verb, and T4b.3b put a waiver in front of it: `ask --no-measure` records
// `request.no_measure=1` on the request, and `run` waives the boundary check for THAT
// request — for the emptiness, and for nothing else. `measure.py waived` decides, reading
// the checker's own reasons, and these four cases are the two directions of that ruling
// plus the two ways it must not leak.

/** A repo under review with NO gate of its own: nothing for the ladder to inherit, so the
 *  boundary is the only thing standing between an empty §4 and a leg. */
function gatelessRepo() {
  const dir = join(root, `repo-${bumpTick()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Fixture\n\nNo gate here.\n");
  // A commit, because §0's `scope:` is the repo's HEAD and the linter refuses an empty one.
  // GATELESS is still the point of the fixture: no `.gate`, so the ladder answers nothing.
  return initRepo(dir);
}

/** A handoff whose §4 is empty and whose §0 has no `gate:` — the artifact the waiver is
 *  for. `cwd: .` and `scope: [HEAD]` keep the checker out of git and out of the fixture's
 *  directory, so the ONLY reasons are the emptiness and the missing key; `extra` adds a
 *  fault the waiver is not allowed to reach. */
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

test("ask --no-measure records the waiver on the request, and §4 is previewed by the ladder", async () => {
  // Two halves of one ruling: the waiver is a FACT ON THE REQUEST rather than a flag the
  // operator re-types at every verb, and the §4 the dry run promises comes from the SAME
  // resolver the pen calls — so a preview cannot advertise a §4 the writer would refuse.
  const repo = gatelessRepo();
  writeFileSync(join(repo, ".gate"), "npm test\n");

  const dry = await pibar(["ask", "--dry-run", "--repo", repo]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(readLog(requestId(dry.stdout), true),
               /§4\s+rung: inherited — §4 will carry `- inherited: \.gate`/);

  const asked = await pibar(["ask", "--repo", repo, "--no-measure"]);
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(readState(requestId(asked.stdout)).request.no_measure, 1,
               "the waiver is not on the record, so nothing downstream can honour it");

  // And a request that waived nothing carries no waiver: the boundary's branch opens on the
  // RECORD, not on a flag some other verb remembered.
  resetHome();
  const plain = await pibar(["ask", "--repo", repo]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(readState(requestId(plain.stdout)).request.no_measure, undefined,
               "a waiver nobody asked for is not assumed");
});

test("run waives an empty §4 for the request that carries the waiver, and says so", async () => {
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, /WAIVED  §4 empty by request \(request\.no_measure=1\)/, log);
  // The waived reasons are printed rather than swallowed: a reader has to be able to see
  // WHAT was let past, or the log says "ok" about a handoff that is not ok.
  assert.match(log, /~ §4 STATE \(line \d+\) is empty/, log);
  assert.doesNotMatch(log, /REFUSED  the handoff/, log);
  assert.deepEqual(swapVerbs(), ["stop", "up", "stop", "up"],
                   "the leg ran — the boundary let the request through");
  assert.equal(readState(id).phase, "done");
});

test("an empty §4 with no recorded waiver is refused at the boundary", async () => {
  // The same file, the same repo, one flag missing: the waiver is on the record or the
  // check stands, and this is the case that says a hole did not open.
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--handoff", emptyHandoffFile()]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /REFUSED  the handoff fails the shape check: /);
  assert.deepEqual(swapVerbs(), [], "no engine verb runs behind a refused handoff");
  assert.equal(readState(id).phase, "failed");
});

test("run refuses a handoff the waiver does not cover, before any engine verb", async () => {
  // Emptiness is detected SEPARATELY from broken: the §4 here is empty and so is waivable,
  // and §1 carries a number with no command beside it, which is not. The waiver covers the
  // first and refuses on the second — a waiver that swallowed the whole check would send a
  // broken brief to a leg with the engine already stopped, and afterwards the emptiness and
  // the breakage are indistinguishable in the log.
  const repo = gatelessRepo();
  const asked = await pibar(["ask", "--repo", repo, "--no-measure",
                             "--handoff", emptyHandoffFile("Twelve findings, 12 unmeasured.")]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 1);
  const log = readLog(id);
  assert.match(log, /REFUSED  the handoff fails the shape check, and the request's --no-measure does not cover it/, log);
  assert.match(log, /number with no command/, log);
  assert.doesNotMatch(log, /WAIVED/, log);
  assert.deepEqual(swapVerbs(), [],
                   "the boundary is before the first verb: a refusal costs a minute, not a swap");
  assert.equal(readState(id).phase, "failed");
});

// ---------------------------------------------------------------- the exit rule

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

test("EM1.d: a restart round driven off the session-driven EM shells the session family's ctl", async () => {
  // The pair of pins this case carries, both from the session's own declaration and
  // nothing else: the record pins the family the ask resolved (engine.em.family=strata),
  // and the verbs shell $CTL/strata-ctl — no splash-ctl anywhere in the round, the same
  // rule the EM1.c test pins for the model. The fake strata-ctl records its argv under
  // its own prefix, so the log is read by shape, not by the cmd= prefix the splash twin uses.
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

test("EM1.e: a cacheless EM is refused `--mode return`, naming the forward arm", async () => {
  // R3: the cache decides the arms. A tier-1 EM (Strata) declares no cache that
  // survives the swap, so `return` — which resumes the SM session on that cache —
  // is refused here, before the record exists and before any probe. Forward is the
  // arm this EM offers.
  const modelsFile = join(root, "strata-models.json");
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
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
  const r = await pibar(["ask", "--mode", "return"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_PROVIDER: "Strata",
    PIBAR_ED_MODEL: "qwen3.8-27b-unsloth-ud-q6_k_xl",
  }});
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /tier 1/);
  assert.match(r.stderr, /no cache that survives the swap/);
  assert.match(r.stderr, /--mode forward/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(callsText().trim(), "", "a refused ask asked no engine verb");
});

test("EM1.e: a cacheless EM's none leg is refused `--mode return` too — forward or none, not the cache arm", async () => {
  // The none transition drives no verb and leaves EM standing, but the mode is the
  // same question everywhere: return needs a cache that survives the swap, and a
  // cacheless EM offers forward-only. The none leg is not an exception.
  const modelsFile = join(root, "strata-models.json");
  const sessionEM = "qwen3.8-flash-next-unsloth-ud-q4_k_xl";
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Strata: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: "openai-completions",
        apiKey: `!$PIBAR_CTL/strata-ctl key --show ${port}`,
        models: [{ id: sessionEM, reasoning: true, input: ["text", "image"] }],
      },
      Splash2: {
        baseUrl: "http://10.0.0.2:8100/v1",
        api: "openai-completions",
        apiKey: "!$PIBAR_CTL/splash-ctl key --show 8100",
        models: [{ id: "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL", reasoning: true, input: ["text", "image"] }],
      },
    },
  }));
  serve(sessionEM);
  const r = await pibar(["ask", "--mode", "return", "--ed-provider", "Splash2"], { env: {
    PI_PROVIDER: "Strata",
    PI_MODEL: sessionEM,
    PIBAR_MODELS_JSON: modelsFile,
    PIBAR_ED_MODEL: "unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL",
  }});
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no cache that survives the swap/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
});

test("SU6c: a tier-0 EM is refused at ask for a verb-needing transition, naming the verbs it cannot shell", async () => {
  // SU6c moved the owner: OMLX stepped up to the tier its shim earns, and the arm that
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

test("SU6c: the step-up — OMLX resolves at the censused tier and the round shells omlx-ctl verb for verb", async () => {
  // R8: tier 0 was a fact about the missing omlx-ctl shim, not the engine. SU6b shipped
  // the shim, SU6a's census measured the restart switch (9.6 s) and refused the family
  // from the dynamic rung (in-process 16.3 s loses) — so the fixture declares the tier
  // the shim earns, and this round pins the loop DRIVING it: the stop leg's verbs and
  // the exit rule's restart, asserted on the fake ctl's recorded argv, not on the prose
  // of a log line. Tier 1 declares no cache that survives the swap, so the arm is
  // `--mode forward` (R3 — the cache decides the arms).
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
  const asked = await pibar(["ask", "--mode", "forward"], { env: {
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
  const asked = await pibar(["ask", "--mode", "forward"], { env: {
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

test("EM1.c: a box whose EM differs from every constant, asked with no env override, pins the record and restores that id", async () => {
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

test("ask refuses a session with no provider — before anything is written", async () => {
  const r = await pibar(["ask"], { env: { PI_PROVIDER: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /declares no provider/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(swapVerbs(), [], "a refused ask asked no engine verb");
});

test("ask refuses a session with no EM model — before anything is written", async () => {
  const r = await pibar(["ask"], { env: { PI_MODEL: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /declares no EM model/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused ask wrote a state file");
  assert.deepEqual(swapVerbs(), [], "a refused ask asked no engine verb");
});

test("run refuses a hand-edited record naming an EM the declaration does not declare", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.provider = "Nope";
  writeState(id, state);
  const r = await pibar(["run", id]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /not drivable/);
  // SU3 changed this row. The exit rule used to PROBE EM, fail to (the provider is
  // unkeyable), and re-assert its stand with a no-op `up` — but a port that could not be
  // read is not a port proven empty, and `up` is the verb that replaces whatever is standing
  // there. A read that could not be made resolves no verb, so the exit rule now says it
  // cannot ask and issues NOTHING. Nothing was stopped either: the run refused before its
  // first verb, so the box keeps whatever engine it had.
  assert.deepEqual(swapVerbs(), [],
    "an unreadable port was `up`-ed anyway — a read that could not be made resolves no verb");
  assert.match(r.stdout + r.stderr, /could not ask/,
                "the exit rule did not say that the port was unreadable");
});

test("run refuses when no record or session names an EM — no engine verb runs", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  const state = readState(id);
  state.engine.em.provider = "";
  state.engine.em.model = "";
  writeState(id, state);
  const r = await pibar(["run", id], { env: { PI_PROVIDER: "", PI_MODEL: "" } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /no EM/);
  assert.deepEqual(swapVerbs(), [], "a refused run stopped no engine");
});

test("doctor finds the stalled request and --fix brings EM back", async () => {
  const id = requestId((await pibar(["ask"])).stdout);
  writeState(id, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: EM }, ed: {} },
  });
  serve("");

  const seen = await pibar(["doctor"]);
  assert.equal(seen.status, 0, seen.stderr);
  assert.match(seen.stdout, new RegExp(`STALLED  ${id}`));

  const fixed = await pibar(["doctor", "--fix"]);
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.equal(served(), EM);
  assert.equal(readState(id).phase, "failed");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1/);
});

test("doctor --fix per record: an earlier record's model never leaks into the next", async () => {
  // The reader writes the EM/ED globals and keeps the earlier value when a field
  // is empty — so without a per-iteration reset, the second stale record's
  // restore would treat the first one's recorded leg as its own.
  const OTHER_EM = "unsloth/Other-Q4_K_XL:q4";
  const idA = "r-2026-01-01-000001";
  const idB = "r-2026-01-01-000002";
  writeState(idA, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idA, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: OTHER_EM }, ed: {} },
  });
  writeState(idB, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idB, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", port: port, model: "" }, ed: {} },
  });
  serve("");

  const fixed = await pibar(["doctor", "--fix"], { brief: false });
  assert.equal(fixed.status, 0, fixed.stderr);
  // The first record fixes against its own record; the second record's restore
  // must read the ENV DEFAULT, not the first record's model. With the default
  // kept, an engine standing on the first record's weights is neither the
  // default nor the delegate leg, so the honest answer is NOT MINE TO STOP.
  const logB = readLog(idB);
  assert.match(logB, /NOT MINE TO STOP/,
    "the empty-field record must not restore the earlier record's model");
  assert.doesNotMatch(logB, /already up on the main leg/,
    "the leak printed the earlier record's model as its own main leg");
});

test("doctor --fix per record: an earlier record's socket never leaks into the next", async () => {
  // The socket travels in the record (EM1.e): the restore must read the record's own
  // socket. A reset that restores the models but not the socket leaves the second
  // record's restore aimed at the first record's host and port — a stale pin that
  // speaks for a machine the second record never named. The env default must win.
  const idA = "r-2026-01-01-000005";
  const idB = "r-2026-01-01-000006";
  writeState(idA, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idA, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", host: "127.0.0.1", port: String(port + 42), model: EM }, ed: {} },
  });
  writeState(idB, {
    phase: "em_stopped", phase_at: 0, history: [], lease: { holder: "run/999999", expires_at: 1 },
    timing: {}, log: "", request: { id: idB, role: "reviewer", deadline_s: 60 },
    parent: { session_id: "sess-parent-1", cwd: REPO, tmux: "" },
    engine: { em: { provider: "Splash", model: EM }, ed: {} },
  });
  serve(EM);

  const fixed = await pibar(["doctor", "--fix"], { brief: false });
  assert.equal(fixed.status, 0, fixed.stderr);
  // Record B carries no socket: the env default must win, the fake engine is reachable
  // on it, and EM stands — instead of the earlier record's host and port, which is
  // unreachable (nothing listens on the closed port).
  const logB = readLog(idB);
  assert.match(logB, /already up on the main leg/,
    "the empty-socket record probed the earlier record's socket instead of the env default");
});

// ---------------------------------------------------------------- preconditions

test("pre-flight refuses before touching anything, and says why", async () => {
  const cases = [
    { name: "engine down", env: {}, seed: () => serve(""), code: 3, why: /no engine answers/ },
    { name: "EM on the wrong weights", env: {}, seed: () => serve(ED), code: 3, why: /not the main leg/ },
    { name: "engine busy, stranger", env: { PI_SESSION_ID: "" }, seed: () => writeFileSync(join(stateDir, "busy"), "1"), code: 4, why: /not idle/ },
    { name: "another live session", env: { FAKE_PI_PIDS: "4242 5150" }, seed: () => {}, code: 5, why: /exactly one live pi session/ },
  ];
  for (const row of cases) {
    row.seed();
    const r = await pibar(["ask"], { env: row.env });
    assert.equal(r.status, row.code, `${row.name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, row.why, row.name);
    assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
      `${row.name}: a refused ask must not have stopped anything`);
    assert.deepEqual(readdirSync(join(home, "state")), [], `${row.name}: a refused ask writes no state`);
    rmSync(join(stateDir, "busy"), { force: true });
    serve(EM);
  }
});

// ---------------------------------------------------------------- PM3.a: the self-busy wait

test("a busy port whose mid-turn is the recorded launcher's own gets a wait — the leg proceeds when the turn ends", async () => {
  // The evidence (PM3.a): the launching session calls `ask` mid-turn; the EM serves that
  // session, so the port reports the launcher's OWN in-flight generation and the precheck
  // stands down — the swap refusing the session that ordered it. The fix's shape is
  // patience, not override: the ask carries the session's declaration, so the wait runs to
  // the turn's end and the leg proceeds.
  writeFileSync(join(stateDir, "busy"), "1");
  const child = pibar(["ask"], { env: { PIBAR_BUSY_WAIT_S: "10" } });
  // SU7's doctrine: the release waits on an OBSERVED quantity, not a fixed sleep. The
  // log line that names the wait is the proof the pin's premise — the busy read
  // happened and the wait began — is in the tree before the turn ends, so the case
  // cannot pass on a machine too slow to have observed the busy at all.
  const logDir = join(home, "log");
  await waitFor("the pre-flight to name the wait",
    () => readdirSync(logDir).some((f) => readFileSync(join(logDir, f), "utf8")
      .includes("waiting for the turn to end")), 10000);
  rmSync(join(stateDir, "busy"), { force: true }); // the turn ends
  const r = await child;
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = requestId(r.stdout);
  const log = readLog(id);
  assert.match(log, /waiting for the turn to end/);
  assert.match(log, /turn ended after/);
  assert.match(log, /PRECHECK  ok/);
  assert.ok(existsSync(join(home, "state", `${id}.json`)),
    "the wait must end in an asked-for leg, not a refusal");
});

test("a stranger's busy turn still stands down — no declaration, no wait (ruling 22)", async () => {
  // Ruling 22's column: the wait is the launcher's, and the declaration is what makes an
  // ask the launcher's. No declaration, the turn is not the launcher's own to wait through.
  writeFileSync(join(stateDir, "busy"), "1");
  const r = await pibar(["ask"], { env: { PI_SESSION_ID: "", PIBAR_BUSY_WAIT_S: "5" } });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /not idle/);
  assert.match(r.stdout, /no session declaration/);
  assert.match(r.stdout, /ruling 22/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a stood-down ask writes no state");
});

test("the wait is bounded — a turn that never ends refuses with the bound named", async () => {
  writeFileSync(join(stateDir, "busy"), "1");
  const r = await pibar(["ask"], { env: { PIBAR_BUSY_WAIT_S: "1" } });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /did not end within 1s/);
  assert.match(r.stdout, /still mid-turn/);
  assert.deepEqual(readdirSync(join(home, "state")), [], "a refused wait writes no state");
});

test("a live unrelated port does not refuse the leg — the box gates read the needs, not the bystanders", async () => {
  // The bystander refusal (a swap over OTHER_PORTS) was inverted: a restart leg was
  // refused because an engine that owns none of the leg's ports was resident, even when
  // EM and ED both fit the box. The gates now read what the leg needs — EM live and
  // serving the main leg, one session, the engine idle — and a port the leg does not own
  // is never a refusal. The fake lsof reports 8080 as listening; the ask must pass.
  const asked = await pibar(["ask"], { env: { FAKE_BYSTANDERS: "8080" } });
  assert.equal(asked.status, 0, asked.stdout + asked.stderr);
  const id = requestId(asked.stdout);
  assert.match(readLog(id), /PRECHECK  ok/);
  assert.deepEqual(verbs().filter((v) => ["up", "stop", "restart"].includes(v)), [],
    "the ask itself must not have touched an engine — the swap runs detached");
});

test("the sampling knobs a stray shell left behind never reach the server", async () => {
  const stray = { TEMPERATURE: "0.9", TOP_P: "0.8", TOP_K: "40", SEED: "7", CTX: "128K" };
  const id = requestId((await pibar(["ask"], { env: stray })).stdout);
  assert.equal((await pibar(["run", id], { env: stray })).status, 0);

  const ups = callsText().split("\n").filter((line) => line.startsWith("cmd=up"));
  assert.ok(ups.length >= 2, "expected both legs to be started");
  for (const line of ups) {
    for (const knob of ["TEMPERATURE", "TOP_P", "TOP_K", "SEED", "CTX"]) {
      assert.match(line, new RegExp(`${knob}=( |$)`), `a stray ${knob} reached the shared settings: ${line}`);
    }
  }
  assert.match(ups.join("\n"), new RegExp(`cmd=up port=${port} MODEL=${ED}`));
  assert.match(ups.join("\n"), new RegExp(`cmd=up port=${port} MODEL=${EM}`));
});

