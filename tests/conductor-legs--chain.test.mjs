/**
 * the leg's failure modes, first half: dead ED, wrong weights, the returns — and the RAM floor, now an observation.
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
function seedChain({ sid, role = "reviewer", repo = REPO, edProvider = "Splash", edModel = ED, sessionFile }) {
  const rid = `r-seed-${String(bumpTick()).padStart(6, "0")}`;
  const dir = join(home, "state");
  mkdirSync(dir, { recursive: true });
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE_PY, "new", rec, `request.id=${rid}`, `request.role=${role}`,
    `request.repo=${repo}`, `engine.ed.provider=${edProvider}`, `engine.ed.model=${edModel}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  const facts = spawnSync(PY, [STATE_PY, "set", rec, "--as", "run",
    `sd.session_id=${sid}`, `sd.session_file=${sessionFile ?? "/nonexistent.jsonl"}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(facts.status, 0, facts.stderr);
  // A prior leg FINISHED: the record is terminal, so an unchained ask is not
  // refused as a stalled swap on the seed itself.
  const done = spawnSync(PY, [STATE_PY, "phase", rec, "done", "--as", "exit"],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(done.status, 0, done.stderr);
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

test("a chained ask at tier 1 is refused by name — the cold prefill is not paid for nothing", async () => {
  // The chain is an above-tier-1 privilege. OMLX declares tier 1 and no
  // model_tiers override, so the pair the ask resolves is tier 1 and the ask refuses at
  // the keyboard — before the held check, the gates, the record: nothing written.
  const before = readdirSync(join(home, "state")).filter((f) => f.endsWith(".json")).length;
  const r = await pibar(["ask", "--sd-session", "sess-tier", "--ed-provider", "OMLX"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /above-tier-1 privilege/);
  assert.match(r.stderr, /OMLX/, "the refusal names the pair it judged");
  assert.match(r.stderr, /fresh start/, "and what the lower tier means: every SDn is fresh");
  const after = readdirSync(join(home, "state")).filter((f) => f.endsWith(".json")).length;
  assert.equal(after, before, "nothing was written");
});
test("a tier-1 provider's model_tiers:3 model PASSES the tier gate — the refusal is the record's", async () => {
  // The pair reading, end to end: Strata declares tier 1, and its one declared model
  // carries the fixture's model_tiers override. The ask names no model, so the provider's
  // own declared model is the pair — tier 3 by the override — and the tier gate lets it
  // through. The refusal that follows is the NEXT gate's (no record stamped the id), which
  // is the proof the first gate read the pair and not the provider.
  const r = await pibar(["ask", "--sd-session", "sess-permodel", "--ed-provider", "Strata"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no session any leg stamped/);
  assert.doesNotMatch(r.stderr, /above-tier-1 privilege/);
});
test("a model_tiers:2 model PASSES the tier gate too — above tier 1 is the privilege", async () => {
  // The revived rung, end to end: Strata's second declared model carries a tier-2
  // override, so the pair sits above tier 1 and the chain gate lets it through. The
  // refusal that follows is the record gate's — the proof the tier gate read the
  // pair's rung, not the provider's name.
  const r = await pibar(["ask", "--sd-session", "sess-tier2", "--ed-provider", "Strata",
                         "--ed-model", "qwen3.8-flash-next-ud-q4_k_xl-t2"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no session any leg stamped/);
  assert.doesNotMatch(r.stderr, /above-tier-1 privilege/);
});
test("a chain id no record stamped is refused — the chain is a record-to-record fact", async () => {
  const r = await pibar(["ask", "--sd-session", "sess-never"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no session any leg stamped/);
  assert.match(r.stderr, /sd\.session_id/, "the refusal says where the id comes from");
  // The guard runs on the dry run too: a fact about the call and the records, answered
  // while the box is still yours.
  const dry = await pibar(["ask", "--dry-run", "--sd-session", "sess-never"]);
  assert.equal(dry.status, 2, dry.stdout + dry.stderr);
  assert.match(dry.stderr, /names no session any leg stamped/);
});
test("a chain across roles is refused — the leg runs under the surface the prior round chose", async () => {
  seedChain({ sid: "seed-role", role: "reviewer", sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--role", "worker", "--sd-session", "seed-role"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /born under role reviewer/);
});
test("a chain across ED pairs is refused — the bare resume restores the BIRTH engine", async () => {
  // The record was born on Splash/ED; this ask's ED is Splash/EM. Both are tier 3, so the
  // tier gate passes and the engine gate names the mismatch: a flag-free resume brings the
  // session up on the engine it was born on, and the record would name another.
  seedChain({ sid: "seed-engine", edProvider: "Splash", edModel: ED, sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--sd-session", "seed-engine", "--ed-model", EM]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /born on Splash\//);
  assert.match(r.stderr, new RegExp(EM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "the refusal names the pair the session was born on");
});
test("a chain whose session file is gone is refused — there is nothing to warm-prefill", async () => {
  seedChain({ sid: "seed-gone", sessionFile: join(root, "no-such-session.jsonl") });
  const r = await pibar(["ask", "--sd-session", "seed-gone"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /session file is gone/);
});
test("a chain whose profile moved since birth is refused — the head would render new", async () => {
  // The session declared read,grep,find,ls,bash,finish; the profile for reviewer now
  // names a different allowlist. The resume would re-render a head the birth never
  // rendered, so the ask refuses before the box moves.
  seedChain({ sid: "seed-drift", sessionFile: seedSessionFile("read,grep,find,ls,bash,finish") });
  const profilesFile = join(root, `profiles-drift-${bumpTick()}.json`);
  writeFileSync(profilesFile, JSON.stringify({
    profiles: {
      reviewer: {
        description: "drifted",
        thinking: "medium",
        deadlineMs: 9000000,
        tools: ["read", "bash", "write"],
        extensions: ["/fake/session-runaway-guard.ts"],
        skills: [],
        prompt: join(root, "reviewer-prompt.md"),
      },
    },
  }));
  const r = await pibar(["ask", "--sd-session", "seed-drift"],
    { env: { PIBAR_DELEGATOR: profilesFile } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /declared the surface \[read,grep,find,ls,bash,finish\]/);
  assert.match(r.stderr, /read,bash,write,finish/, "and names what the profile now says");
});
test("the chain: R2 resumes R1's session — the line is bare, the brief rides the file", async () => {
  // The end-to-end proof of the chain — stamp, then resume: leg 1 stamps the chain id
  // off the session file the fake pi wrote; leg 2's ask resumes THAT id, and the guard
  // reads leg 1's record. What the pane runs is a bare `pi --session <sid>` — no name, no engine flags,
  // no message on the line — the brief rides state/return/msg.<sid> for
  // pibar-return.js, loaded by the line's explicit -e path, and the record names the
  // session it resumed, not a new one.
  const agentDir = join(root, `agent-chain-e2e-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const id1 = requestId((await pibar(["ask"])).stdout);
  const ran1 = await pibar(["run", id1], {
    env: sdEnv({ PI_CODING_AGENT_DIR: agentDir, FAKE_SESSIONS_ROOT: join(agentDir, "sessions") }),
  });
  assert.equal(ran1.status, 0, readLog(id1));
  const st1 = readState(id1);
  const sid = st1.sd?.session_id;
  assert.ok(sid, "leg 1 stamped the chain id — the id leg 2 resumes");

  const envFile = join(stateDir, `pi-env-chain-${bumpTick()}`);
  paneSeq("pi", "zsh");
  const asked2 = await pibar(["ask", "--sd-session", sid]);
  assert.equal(asked2.status, 0, asked2.stderr);
  const id2 = requestId(asked2.stdout);
  const ran2 = await pibar(["run", id2], { env: sdEnv({ FAKE_PI_ENV: envFile }) });
  assert.equal(ran2.status, 0, readLog(id2));

  const st2 = readState(id2);
  // The record names the resumed session — the same id and file leg 1 stamped.
  assert.equal(st2.request.sd_session, sid);
  assert.equal(st2.sd.session_id, sid, "the record names the session it resumed");
  assert.equal(st2.sd.session_file, st1.sd.session_file);
  assert.equal(st2.sd.end, "finished");
  assert.equal(st2.phase, "done");

  // The argv is a BARE resume: the session id, the conductor's flags, the profile's
  // surface, the return extension by explicit path — and nothing else. No --name (the
  // session keeps its birth name), no --provider/--model (pi restores the birth engine;
  // a flag would override the restore), and no message on the line.
  const argv = piArgv();
  assert.equal(argv[argv.indexOf("--session") + 1], sid, "the line resumes the chain id");
  assert.ok(!argv.includes("--name"), "no --name: the session keeps its birth name");
  assert.ok(!argv.includes("--provider") && !argv.includes("--model"),
    "no engine flags: pi restores the birth engine off the session file");
  assert.ok(argv.includes("--no-extensions") && argv.includes("--no-skills") && argv.includes("--no-mcp"),
    "the conductor's flags still ride");
  assert.ok(argv.some((a, i) => a === "-e" && /extensions\/pibar-return\.js$/.test(argv[i + 1] || "")),
    `the return extension rides by explicit -e path: ${argv.join(" ")}`);
  assert.ok(argv.some((a, i) => a === "-e" && /extensions\/pibar-stop\.js$/.test(argv[i + 1] || "")),
    `the stop agent rides the chained line by explicit -e path too: ${argv.join(" ")}`);
  assert.ok(argv.includes("--tools"), "the profile's surface still rides");
  assert.ok(!argv.some((a) => a.startsWith("Read ")), "the brief does not ride the line");

  // The brief rides the file, keyed by the session id, with the SAME sentence the fresh
  // line carries — and PIBAR_HOME rode the env, so the extension's returnDir is this
  // conductor's.
  const msgFile = join(home, "state", "return", `msg.${sid}`);
  assert.ok(existsSync(msgFile), "the chained brief is on disk at the key the extension reads");
  const msg = readFileSync(msgFile, "utf8");
  assert.match(msg, new RegExp(`Read .*handoff/${id2}\\.md and do the job it describes`));
  assert.match(msg, /Call finish with the RESULT when it is done\./);
  const envLines = readFileSync(envFile, "utf8").split("\n");
  assert.ok(envLines.includes(`PIBAR_HOME=${home}`),
    `the leg's process got the conductor's home: ${envLines.join(", ")}`);

  // The log says the leg chained, and the record's own end is the resumed session's.
  assert.match(readLog(id2), /chained \(resumed, not relaunched\)/);
  assert.match(readLog(id2), /chained brief ->/);
  assert.equal(served(), EM, "EM is back on the main leg");
  assert.match(readLog(id2), /RESUME  pi --session sess-parent-1/, "the parent still returns");
});

test("an unchained ask on a tier-3 pair warns loudly and names the chain id — and still proceeds", async () => {
  // The drop this guards: every round of a loop minting a fresh SD session on a
  // pair whose cache survives the boundary. The warn is a warning, not a refusal:
  // the ask submits, and stderr names the id a chained ask would resume.
  seedChain({ sid: "warn-chain", sessionFile: seedSessionFile() });
  const r = await pibar(["ask"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /unchained ask on a tier-3 ED pair/);
  assert.match(r.stderr, /--sd-session warn-chain/, "the warn names the resume command");
  assert.match(r.stderr, /cold prefill/);
});

test("an unchained ask on a tier-1 pair stays silent — a chain buys nothing there", async () => {
  // The loudness gate is the pair's tier, exactly 3: OMLX declares tier 1, so a
  // prior stamped record for the same role/repo/pair earns no warn at all.
  seedChain({ sid: "tier1-silent", edProvider: "OMLX", edModel: "Qwen3.8-27B-oQ6e-fp16-mtp",
    sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--ed-provider", "OMLX"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /unchained ask/);
});

test("a chained ask does not warn — the guard already judged the chain", async () => {
  seedChain({ sid: "chained-quiet", sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--sd-session", "chained-quiet"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /unchained ask/);
});

test("a profile-drifted chain target stays silent — the recommended resume would be refused", async () => {
  // The session was born under a surface the reviewer profile no longer names;
  // chain_guard refuses such a resume, so the warn must not recommend it.
  seedChain({ sid: "drifted-quiet", sessionFile: seedSessionFile("read,grep") });
  const r = await pibar(["ask"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /unchained ask/);
});

test("a standalone ask does not warn — the shape refuses --sd-session outright", async () => {
  rmSync(engineFile(), { force: true }); // the box is idle: the standalone premise
  // The standalone leg's declaration names the suite's own socket, so its
  // idleness probe answers the fake engine, not the box's real port.
  const models = join(root, `models-sa-${bumpTick()}.json`);
  writeFileSync(models, JSON.stringify({ providers: { Splash: {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    api: "openai-completions",
    apiKey: `!$PIBAR_CTL/splash-ctl key --show ${port}`,
    models: [{ id: EM }, { id: ED }],
  } } }));
  seedChain({ sid: "standalone-quiet", sessionFile: seedSessionFile() });
  const r = await pibar(["ask", "--standalone"], { env: { PIBAR_MODELS_JSON: models } });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /unchained ask/);
});
