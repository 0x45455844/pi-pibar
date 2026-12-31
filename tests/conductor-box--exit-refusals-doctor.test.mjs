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
  // The refusal rule changed this row. The exit rule used to PROBE EM, fail to (the provider is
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
  // The socket travels in the record: the restore must read the record's own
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

test("B4: doctor and main on an empty agent dir exit named-and-clean, never crash", async () => {
  // The probe: PI_CODING_AGENT_DIR with no models.json/engines.json/ed-menu.json
  // and a fresh PIBAR_HOME. The harness's declaration seams are pointed at the
  // empty dir (the same resolution PI_CODING_AGENT_DIR would give), the port
  // answers nothing, and the session declares no EM.
  const agentDir = join(root, `b4-empty-${bumpTick()}`);
  mkdirSync(agentDir, { recursive: true });
  const freshHome = join(root, `b4-home-${bumpTick()}`);
  mkdirSync(freshHome, { recursive: true });
  const emptySeams = {
    PI_CODING_AGENT_DIR: agentDir, PIBAR_HOME: freshHome,
    PIBAR_MODELS_JSON: join(agentDir, "models.json"),
    PIBAR_ENGINES_JSON: join(agentDir, "engines.json"),
    PIBAR_ED_MENU_JSON: join(agentDir, "ed-menu.json"),
    PI_PROVIDER: "", PI_MODEL: "",
  };
  serve("");
  const d = await pibar(["doctor"], { brief: false, env: emptySeams });
  assert.equal(d.status, 0, `${d.stdout}${d.stderr}`);
  const m = await pibar(["main", "--print"], { brief: false, env: emptySeams });
  assert.equal(m.status, 2, `${m.stdout}${m.stderr}`);
  assert.match(`${m.stdout}${m.stderr}`, /no EM model/);
  assert.doesNotMatch(`${m.stdout}${m.stderr}`, /unbound variable|Traceback|command not found/);
});
