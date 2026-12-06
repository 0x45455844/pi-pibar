/**
 * validation falls to the declared default: garbage and too-wide are absence, in both readers.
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



test("a garbage deadline_s falls to the declared default in the leg timer too", async () => {
  // The other half of one validation: garbage is not budget, it is absence — the same
  // answer the guard gives the same field, and the fallback is the declared default
  // (PIBAR_DEADLINE_S), not zero and not a broken sum.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "soon" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi");
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "1", PIBAR_DEADLINE_S: "2", PIBAR_SD_WARN_S: "0" }),
  });
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /the leg's deadline \(2s\) passed/);
  assert.equal(String(readState(id).sd.deadline_s), "2", "the record names the fallback it ran");
});

test("a 24-digit deadline_s is too wide to be a budget — the leg timer falls to the default", async () => {
  // SU14: `is_num` checks shape, not width — a 24-digit integer rides through and the µs
  // sum is garbage (bash 3.2 wraps silently; awk loses low digits past 2^53), a backstop
  // that fires at once or never. Too wide to sum is too wide to be budget: the reader
  // refuses it and falls to the declared default, the same answer garbage gets.
  const id = requestId((await pibar(["ask", "--deadline", "300"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "123456789012345678901234" };
  writeState(id, record);
  paneSeq("pi", "zsh", "pi");
  const ran = await pibar(["run", id], {
    env: sdEnv({ FAKE_SD_RESULT: "none", PIBAR_POLL_S: "1", PIBAR_DEADLINE_S: "2", PIBAR_SD_WARN_S: "0" }),
  });
  assert.equal(ran.status, 1);
  assert.match(readLog(id), /the leg's deadline \(2s\) passed/);
  assert.equal(String(readState(id).sd.deadline_s), "2", "the record names the fallback it ran");
});

test("a garbage GRACE_S falls back to the declared default, never to zero", async () => {
  // awk reads "abc" as 0, and a zero backstop would take the box over at once — so the
  // validation refuses before the arithmetic, and the fallback is the default the env
  // would have brought anyway.
  const id = requestId((await pibar(["ask", "--deadline", "1"])).stdout);
  const guard = await pibar(["guard", id], {
    env: { PIBAR_GRACE_S: "1.2.3" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 901s from the leg start/);
});

test("a 24-digit deadline_s is too wide to be a budget — the guard's backstop falls to the default", async () => {
  // SU14, the guard's arm of the same cap: the record carries the wide field, the reader
  // refuses it, and the backstop is the declared default plus the grace — not a sum of
  // garbage that fires at once or never.
  const id = requestId((await pibar(["ask", "--deadline", "1"])).stdout);
  const record = readState(id);
  record.request = { ...(record.request || {}), deadline_s: "123456789012345678901234" };
  writeState(id, record);
  const guard = await pibar(["guard", id], {
    env: { PIBAR_DEADLINE_S: "5", PIBAR_GRACE_S: "1" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 6s from the leg start/);
});

test("a too-wide GRACE_S is not a budget either — it falls to the declared default", async () => {
  // The cap rides the shared validation, so the grace is refused on width the same way
  // the deadline is — garbage and too-wide get one answer.
  const id = requestId((await pibar(["ask", "--deadline", "1"])).stdout);
  const guard = await pibar(["guard", id], {
    env: { PIBAR_GRACE_S: "123456789012345678901234" }, timeout: 2500,
  });
  assert.match(guard.stdout, /guard up \(lease ttl \d+s, backstop 901s from the leg start/);
});
