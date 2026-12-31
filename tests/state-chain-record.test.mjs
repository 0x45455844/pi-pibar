/**
 * WHERE the chain id was stamped: `state.py find-session-record`.
 *
 * The chain guard reads a prior leg's record to judge a `--sd-session` ask, and the
 * lookup is the record's own reader's business: the scan is the RUN facts and nothing
 * else (the `sd.` subtree is the run writer's, so a stamp can only come from there),
 * torn lines are skipped, and the NEWEST record carrying the id wins — a chained leg
 * re-stamps the same id, and the newest is the live end of the chain.
 *
 * Nothing here starts an engine; `state.py` is a file writer and reader.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const STATE = join(REPO, "lib", "state.py");
const PY = process.env.PY || "python3";

let root;
let tick = 0;

before(() => {
  root = mkdtempSync(join(tmpdir(), "pibar-chain-record-"));
});

after(() => rmSync(root, { recursive: true, force: true }));

/** A state dir of the case's own. */
function stateDir() {
  tick += 1;
  const dir = join(root, `state-${tick}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A record that STAMPS the chain id the way a prior leg's run writer would: the base
 *  carries the request's own fields, the run facts carry the sd.* stamp. */
function stamped(dir, rid, { sid, file = "/somewhere.jsonl", role = "reviewer" }) {
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE, "new", rec, `request.id=${rid}`, `request.role=${role}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  const facts = spawnSync(PY, [STATE, "set", rec, "--as", "run",
    `sd.session_id=${sid}`, `sd.session_file=${file}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(facts.status, 0, facts.stderr);
  return rec;
}

const find = (dir, sid) => spawnSync(PY, [STATE, "find-session-record", dir, "--session", sid],
  { cwd: REPO, encoding: "utf8", env: process.env });

test("the record whose run facts stamped the id is the one that answers", () => {
  const dir = stateDir();
  stamped(dir, "r-2026-12-14-000001", { sid: "abc-123" });
  const r = find(dir, "abc-123");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "r-2026-12-14-000001");
});

test("the newest record carrying the id wins — a chained leg re-stamps the same id", () => {
  const dir = stateDir();
  stamped(dir, "r-2026-12-14-000001", { sid: "same-sid" });
  stamped(dir, "r-2026-12-14-000002", { sid: "same-sid" });
  const r = find(dir, "same-sid");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "r-2026-12-14-000002",
    "the live end of the chain is the newest stamp, not the birth");
});

test("not found is exit 1 with nothing on stdout — the honest absence", () => {
  const dir = stateDir();
  stamped(dir, "r-2026-12-14-000001", { sid: "abc-123" });
  const r = find(dir, "no-such-sid");
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
});

test("a torn line is skipped, not fatal: the stamp after it still answers", () => {
  const dir = stateDir();
  const rid = "r-2026-12-14-000004";
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE, "new", rec, `request.id=${rid}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  // Two torn shapes ahead of the stamp: one the substring gate never lets reach the
  // parser (the sid is not whole in it), one the gate lets through and JSON refuses
  // (trailing garbage). The file is an artifact being appended to WHILE it is read —
  // a half line names no session and costs the record nothing.
  mkdirSync(join(dir, `${rid}.facts`), { recursive: true });
  writeFileSync(join(dir, `${rid}.facts`, "run.ndjson"),
    `{"at": 1, "pid": 1, "set": {"sd.session_id": "torn-12\n` +
    `{"at": 2, "pid": 1, "set": {"sd.session_id": "torn-123"}} GARBAGE\n` +
    `{"at": 3, "pid": 1, "set": {"sd.session_id": "torn-123"}}\n`);
  const r = find(dir, "torn-123");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), rid);
});

test("a stamp under another writer's ndjson is not the run's stamp — the scan is run facts", () => {
  const dir = stateDir();
  const rid = "r-2026-12-14-000003";
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE, "new", rec, `request.id=${rid}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  // A guard fact that merely MENTIONS the field name: the substring gate passes, the
  // parsed fact does not carry `set.sd.session_id`, and the scan moves on.
  mkdirSync(join(dir, `${rid}.facts`), { recursive: true });
  writeFileSync(join(dir, `${rid}.facts`, "guard.ndjson"),
    `{"at": 1, "pid": 1, "set": {"guard.note": "sd.session_id=elsewhere"}}\n`);
  const r = find(dir, "elsewhere");
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
});

/** A record stamped the way a prior leg's run writer would, carrying the request and
 *  ED pair the warn matches on. The session file is written when `live` is set, so
 *  the file-existence gate is exercised, not assumed. */
function candidateSeed(dir, rid, { sid, role = "reviewer", repo = "/repo", edProvider = "Splash", edModel = "ED", live = true, standalone = false }) {
  const rec = join(dir, `${rid}.json`);
  const base = spawnSync(PY, [STATE, "new", rec, `request.id=${rid}`, `request.role=${role}`,
    `request.repo=${repo}`, `engine.ed.provider=${edProvider}`, `engine.ed.model=${edModel}`,
    ...(standalone ? ["request.standalone=1"] : [])],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  const file = join(dir, `${rid}.jsonl`);
  if (live) writeFileSync(file, "{}\\n");
  const facts = spawnSync(PY, [STATE, "set", rec, "--as", "run",
    `sd.session_id=${sid}`, `sd.session_file=${file}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(facts.status, 0, facts.stderr);
  return rec;
}

const candidate = (dir, { role = "reviewer", repo = "/repo", edProvider = "Splash", edModel = "ED" } = {}) =>
  spawnSync(PY, [STATE, "last-chain-candidate", dir, "--role", role, "--repo", repo,
    "--ed-provider", edProvider, "--ed-model", edModel],
    { cwd: REPO, encoding: "utf8", env: process.env });

test("last-chain-candidate names the newest matching record and its chain id", () => {
  const dir = stateDir();
  candidateSeed(dir, "r-2026-12-14-000001", { sid: "old-sid" });
  candidateSeed(dir, "r-2026-12-14-000002", { sid: "new-sid" });
  const r = candidate(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "r-2026-12-14-000002\tnew-sid");
});

test("last-chain-candidate skips role, repo and ED-pair mismatches", () => {
  const dir = stateDir();
  candidateSeed(dir, "r-2026-12-14-000001", { sid: "right" });
  candidateSeed(dir, "r-2026-12-14-000002", { sid: "wrong-role", role: "worker" });
  candidateSeed(dir, "r-2026-12-14-000003", { sid: "wrong-repo", repo: "/other" });
  candidateSeed(dir, "r-2026-12-14-000004", { sid: "wrong-ed", edModel: "OTHER" });
  const r = candidate(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "r-2026-12-14-000001\tright");
});

test("last-chain-candidate skips a stamp whose session file is gone", () => {
  const dir = stateDir();
  candidateSeed(dir, "r-2026-12-14-000001", { sid: "dead", live: false });
  const r = candidate(dir);
  assert.equal(r.status, 1, "a chain onto a missing file warns nothing");
  assert.equal(r.stdout, "");
});

test("last-chain-candidate skips standalone records — their stamps are archaeology", () => {
  const dir = stateDir();
  candidateSeed(dir, "r-2026-12-14-000001", { sid: "sa-stamp", standalone: true });
  const r = candidate(dir);
  assert.equal(r.status, 1, "a one-shot leg's session is never a resume target");
  assert.equal(r.stdout, "");
});

test("last-chain-candidate requires the run-facts stamp — a base-planted sd.* names no chain", () => {
  const dir = stateDir();
  const rid = "r-2026-12-14-000001";
  const file = join(dir, `${rid}.jsonl`);
  writeFileSync(file, "{}\n");
  const base = spawnSync(PY, [STATE, "new", join(dir, `${rid}.json`),
    `request.id=${rid}`, "request.role=reviewer", "request.repo=/repo",
    "engine.ed.provider=Splash", "engine.ed.model=ED",
    `sd.session_id=base-stamp`, `sd.session_file=${file}`],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(base.status, 0, base.stderr);
  const r = candidate(dir);
  assert.equal(r.status, 1, "chain_guard's find-session-record reads run facts only");
  assert.equal(r.stdout, "");
});

test("last-chain-candidate with no match is exit 1 with nothing on stdout", () => {
  const dir = stateDir();
  const r = candidate(dir);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
});

test("a missing --session is a bad call, and a missing state dir says so", () => {
  const dir = stateDir();
  const noSid = spawnSync(PY, [STATE, "find-session-record", dir],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(noSid.status, 2);
  assert.match(noSid.stderr, /needs --session/);
  const noDir = spawnSync(PY, [STATE, "find-session-record", join(root, "nope"), "--session", "x"],
    { cwd: REPO, encoding: "utf8", env: process.env });
  assert.equal(noDir.status, 2);
  assert.match(noDir.stderr, /no state dir/);
});
