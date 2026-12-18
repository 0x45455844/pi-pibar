/**
 * the leg's failure modes, first half: dead ED, wrong weights, forwards and returns — and the RAM floor, now an observation.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, spawn, spawnSync, existsSync, readFileSync, readdirSync, mkdirSync, rmSync, utimesSync,
  writeFileSync, join, resolve,
  REPO, PIBAR, FAKE_BIN, EM, ED, home, root, stateDir, port, calls, taskFile,
  paneSeq, sdEnv, piArgv, expectArgv, engineFile, serve, served, callsText, verbs,
  env, pibar, spawnPibar, requestId, STATE_PY, PY, readState, writeState, readLog,
  waitFor, phaseIs, resetHome, bumpTick, re, stateRun, deadPid, initRepo, bodyAt, withBrief,
} from "./conductor-harness.mjs";
function seedChain({ sid, role = "reviewer", edProvider = "Splash", edModel = ED, sessionFile }) {
  const rid = `r-seed-${String(bumpTick()).padStart(6, "0")}`;
  const dir = join(home, "state");
  mkdirSync(dir, { recursive: true });
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE_PY, "new", rec, `request.id=${rid}`, `request.role=${role}`,
    `engine.ed.provider=${edProvider}`, `engine.ed.model=${edModel}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  const facts = spawnSync(PY, [STATE_PY, "set", rec, "--as", "run",
    `sd.session_id=${sid}`, `sd.session_file=${sessionFile ?? "/nonexistent.jsonl"}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(facts.status, 0, facts.stderr);
  return { rid, rec };
}
function seedSessionFile(tools = "read,grep,find,ls,bash,finish", sid = "seed-session") {
  const dir = join(root, `agent-seed-${bumpTick()}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "2026-12-14T00-00-00Z_seed0001.jsonl");
  const section = "<tools>\n" + tools.split(",").map((t) => `- ${t}: ${t}`).join("\n") + "\n</tools>";
  writeFileSync(file, [
    JSON.stringify({ type: "session", version: 3, id: sid, timestamp: "2026-12-14T00-00-00.000Z", cwd: REPO }),
    JSON.stringify({ type: "session_info", id: "seedinfo", timestamp: "2026-12-14T00-00-00.000Z", name: "pibar-r-seed" }),
    JSON.stringify({ type: "message", id: "seedmsg", timestamp: "2026-12-14T00-00-00.000Z",
      message: { role: "system", sections: { tools: section } } }),
  ].join("\n") + "\n");
  return file;
}

test("the leg's line carries the stop agent and the conductor's home", async () => {
  // SD's departure rides the same stop protocol SM's does — the agent loads by
  // explicit -e path (--no-extensions drops discovery, never -e), and PIBAR_HOME
  // rides the env so the agent's stop dir is THIS conductor's state tree, not the
  // default the extension would otherwise derive.
  const envFile = join(stateDir, `pi-env-stop-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv({ FAKE_PI_ENV: envFile }) })).status, 0, readLog(id));
  const argv = piArgv();
  assert.ok(argv.some((a, i) => a === "-e" && /extensions\/pibar-stop\.js$/.test(argv[i + 1] || "")),
    `the stop agent rides the leg's line by explicit -e path: ${argv.join(" ")}`);
  const envLines = readFileSync(envFile, "utf8").split("\n");
  assert.ok(envLines.includes(`PIBAR_HOME=${home}`),
    `the leg's process got the conductor's home — the stop agent's dir is this conductor's: ${envLines.join(", ")}`);
});
test("the engine waits for the departure: the restore comes after the pane walk, not after the file", async () => {
  // RESULT landing is not departure: `finish`'s shutdown is deferred until the turn
  // settles, and the turn may still need the engine (measured: r-2026-12-15-144524 —
  // ED stopped under a delegate at 99.2% context, the pane showed ECONNREFUSED retries,
  // and pi exited on error instead of its own exit). The walk models it: SM closes
  // (pi -> zsh), the leg runs and RESULT lands while the pane is STILL pi, then the
  // delegate departs (pi -> pi -> zsh). The swap must not touch the engine until that
  // walk is done.
  paneSeq("pi", "zsh", "pi", "pi", "zsh");
  const id = requestId((await pibar(["ask"])).stdout);
  assert.equal((await pibar(["run", id], { env: sdEnv() })).status, 0, readLog(id));
  const log = readLog(id);

  assert.match(log, /the delegate's pi exited .* after its RESULT — the pane is a shell/);
  assert.match(log, /RESULT  state=valid mode=return findings=2 end=finished/);
  // The count IS the ordering: before the exit rule's engine stop — the first `stop`
  // after the leg's ED came up — the pane was queried exactly 5 times: sm_close's two
  // (pi, zsh) and the exit wait's three (pi, pi, zsh). A conductor that stopped the
  // engine on the file alone shows two, and the reopen's walk lands AFTER the stop —
  // which is the race this wait exists to close.
  const calls = callsText();
  const edUpAt = calls.indexOf("cmd=up");
  assert.ok(edUpAt > 0, "the leg's ED never came up");
  const edStopAt = calls.indexOf("cmd=stop", edUpAt);
  assert.ok(edStopAt > edUpAt, "the exit rule never stopped the engine");
  const queriesBefore = calls.slice(0, edStopAt).split("pane_current_command").length - 1;
  assert.equal(queriesBefore, 5,
    "the exit wait's pane queries did not all land before the engine was stopped");
  assert.equal(readState(id).sd.end, "finished");
  assert.equal(readState(id).phase, "done");
  assert.equal(served(), EM);
});
test("a delegate that will not depart: the wait spends its bound and the swap proceeds anyway", async () => {
  // The bound is a NAME, not a gate: the RESULT is the verdict, and a standing
  // delegate must not strand the box. The pane never walks back; the wait names the
  // delegate and the exit rule restores EM as always — the resume line is shown,
  // not typed, because the pane is not a shell (the bare-resume discipline, unchanged).
  paneSeq("pi", "zsh", "pi"); // sticky pi after the close: the delegate never leaves
  const id = requestId((await pibar(["ask"])).stdout);
  const started = Date.now();
  const ran = await pibar(["run", id], { env: sdEnv({ PIBAR_SD_EXIT_S: "1" }) });
  const elapsed = Date.now() - started;
  assert.equal(ran.status, 0, readLog(id));
  assert.ok(elapsed >= 1000, `the wait spent its bound (${elapsed} ms) — a 1 s bound that returns instantly is no wait`);
  const log = readLog(id);
  assert.match(log, /the delegate is still standing 1s after its RESULT/);
  assert.match(log, /RESULT  state=valid mode=return findings=2 end=finished/);
  assert.equal(readState(id).sd.end, "finished");
  assert.equal(readState(id).phase, "done", "EM stands and the record is terminal — the box is not stranded");
  assert.equal(served(), EM, "EM is back on the main leg even under a standing delegate");
});
