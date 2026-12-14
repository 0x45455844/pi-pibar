/**
 * C14 T1 — find-session: WHERE the leg's session is, by the name the launch line gave it.
 *
 * The chain id is the SD session's own id: a later round resumes the session the first
 * one ran so the engine warm-prefills across the round boundary. pi assigns the id
 * itself and the pane shows nothing, so the conductor reads it back off the session FILE
 * — the header's first line carries the id, and the `session_info` entry pi appends at
 * startup (from `--name`) is the key that makes the file THE LEG'S and not some other
 * session in the same project dir.
 *
 * What these cases pin:
 *
 *   * the NAME is the key, exactly: a prefix of another name is not the name, and a file
 *     with no `session_info` at all is not found — an inspector that guesses a session is
 *     worse than the absence it replaced;
 *   * the header's id is the answer: a file that carries the name but no readable header
 *     id cannot answer — `pi --session` needs an id, and a path to an unreadable header
 *     is not one;
 *   * `--since` narrows the scan and does not decide: a file untouched during the leg is
 *     not the leg's, and the same file with the clock moved is;
 *   * not found is exit 1 with NOTHING on stdout — the honest absence the record's missing
 *     sd.session_id reads as — and a bad call is exit 2, never the absence;
 *   * the root rule: --root beats the environment, and the environment is
 *     $PI_CODING_AGENT_DIR/sessions else ~/.pi/agent/sessions — the same agent-dir rule
 *     lib/leg.py and lib/engines.py carry, pinned here so the conductor and the fake pi
 *     cannot drift into two different trees.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const SESSION_PY = join(REPO, "lib", "session.py");
const PY = process.env.PY || "python3";

const dir = () => mkdtempSync(join(tmpdir(), "pibar-find-"));

/** A clean environment: no agent-dir variable leaks in from the box running the suite. */
const cleanEnv = (over = {}) => ({
  PATH: process.env.PATH,
  HOME: over.HOME ?? dir(),
  ...("PI_CODING_AGENT_DIR" in over ? { PI_CODING_AGENT_DIR: over.PI_CODING_AGENT_DIR } : {}),
});
const run = (args, env) =>
  spawnSync(PY, [SESSION_PY, ...args], { encoding: "utf8", env: cleanEnv(env) });

// ---------------------------------------------------------------- the fixtures

/** One session file under <root>/<subdir>, with the header + optional `session_info`. */
const session = (root, subdir, fname, { id, name, mtime } = {}) => {
  const d = join(root, subdir);
  mkdirSync(d, { recursive: true });
  const path = join(d, fname);
  const lines = [];
  if (id !== undefined) {
    lines.push(JSON.stringify({
      type: "session", version: 3, id,
      timestamp: "2026-12-14T00:00:00.000Z", cwd: "/Users/dykzei/repo",
    }));
  }
  if (name !== undefined) {
    lines.push(JSON.stringify({
      type: "session_info", id: "n1", parentId: null,
      timestamp: "2026-12-14T00:00:00.100Z", name,
    }));
  }
  writeFileSync(path, `${lines.join("\n")}\n`);
  if (mtime !== undefined) utimesSync(path, mtime, mtime);
  return path;
};

const UUID_A = "01a26def-d1e9-7478-b295-ba81eb9890b5";
const UUID_B = "01a26abc-d1e9-7478-b295-ba81eb9890b6";

// ------------------------------------------------------------------ the happy path

test("the name the launch line gave is the key; the header's id is the answer", () => {
  const root = dir();
  const path = session(root, "--Users-dykzei-repo--", `2026-12-14T00-00-00Z_${UUID_A}.jsonl`,
    { id: UUID_A, name: "pibar-r-2026-12-14-000000" });
  const r = run(["find-session", "--root", root, "--name", "pibar-r-2026-12-14-000000"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${UUID_A}\t${path}\n`);
});

test("the scan is recursive and the subdirectory name is none of its business", () => {
  // The conductor does not encode the cwd to find the file — the name is the key — so a
  // tree shaped any way under the root answers the same.
  const root = dir();
  const path = session(root, "some/other/shape", `f_${UUID_B}.jsonl`, { id: UUID_B, name: "chain-9" });
  const r = run(["find-session", "--root", root, "--name", "chain-9"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${UUID_B}\t${path}\n`);
});

// ------------------------------------------------------- the name is exact, or nothing

test("a prefix of another name is not the name", () => {
  const root = dir();
  session(root, "--repo--", "a.jsonl", { id: UUID_A, name: "pibar-r-12" });
  const r = run(["find-session", "--root", root, "--name", "pibar-r-1"]);
  assert.equal(r.status, 1, `a prefix answered: ${r.stdout}`);
  assert.equal(r.stdout, "", "it printed an answer anyway");
});

test("no session_info, a different name, a torn line: all absences, all exit 1", () => {
  const root = dir();
  session(root, "--repo--", "no-name.jsonl", { id: UUID_A });
  session(root, "--repo--", "other.jsonl", { id: UUID_B, name: "someone-else" });
  // A torn `session_info` line is skipped, not fatal — and the file still answers if a
  // readable entry follows it.
  const torn = join(root, "--repo--", "torn.jsonl");
  mkdirSync(join(root, "--repo--"), { recursive: true });
  writeFileSync(torn, [
    JSON.stringify({ type: "session", version: 3, id: UUID_B, timestamp: "t", cwd: "/x" }),
    '{"type":"session_info","id":"n1","name":"chai',
    JSON.stringify({ type: "session_info", id: "n2", name: "torn-ok" }),
    "",
  ].join("\n") + "\n");
  for (const [what, name] of [["no session_info", "anything"], ["a different name", "chain-9"]]) {
    const r = run(["find-session", "--root", root, "--name", name]);
    assert.equal(r.status, 1, `${what}: exit ${r.status} (${r.stderr})`);
    assert.equal(r.stdout, "", `${what}: invented an answer`);
  }
  const hit = run(["find-session", "--root", root, "--name", "torn-ok"]);
  assert.equal(hit.status, 0, hit.stderr);
  assert.equal(hit.stdout, `${UUID_B}\t${torn}\n`);
});

test("a name with no readable header id cannot answer — pi --session needs an id", () => {
  const root = dir();
  session(root, "--repo--", "no-header.jsonl", { name: "chain-9" });
  const r = run(["find-session", "--root", root, "--name", "chain-9"]);
  assert.equal(r.status, 1, `it answered with a path and no id: ${r.stdout}`);
});

test("a dot-file is not a session file", () => {
  const root = dir();
  session(root, "--repo--", ".hidden.jsonl", { id: UUID_A, name: "chain-9" });
  const r = run(["find-session", "--root", root, "--name", "chain-9"]);
  assert.equal(r.status, 1, r.stdout);
});

// ------------------------------------------------------------------ the since filter

test("--since narrows the scan: a file untouched during the leg is not the leg's", () => {
  const root = dir();
  const old = Date.now() / 1000 - 3600;
  const path = session(root, "--repo--", "leg.jsonl",
    { id: UUID_A, name: "chain-9", mtime: old });
  const stale = run(["find-session", "--root", root, "--name", "chain-9", "--since", String(Date.now() * 1000)]);
  assert.equal(stale.status, 1, `a file from an hour ago answered a leg that just started: ${stale.stdout}`);
  // The same file, the clock moved into the leg: found. And no --since at all: found.
  const fresh = run(["find-session", "--root", root, "--name", "chain-9", "--since", String(old * 1e6 - 500)]);
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.equal(fresh.stdout, `${UUID_A}\t${path}\n`);
  assert.equal(run(["find-session", "--root", root, "--name", "chain-9"]).status, 0);
});

test("two files carry the name: the newest wins and the stderr says so", () => {
  const root = dir();
  const now = Date.now() / 1000;
  session(root, "--repo--", "older.jsonl", { id: UUID_A, name: "chain-9", mtime: now - 60 });
  const newer = session(root, "--repo--", "newer.jsonl", { id: UUID_B, name: "chain-9", mtime: now });
  const r = run(["find-session", "--root", root, "--name", "chain-9"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${UUID_B}\t${newer}\n`);
  assert.match(r.stderr, /2 files carry the name/);
});

// ------------------------------------------------------------------------ the root rule

test("the root is --root, else PI_CODING_AGENT_DIR/sessions, else ~/.pi/agent/sessions", () => {
  const agent = dir();
  session(join(agent, "sessions"), "--repo--", "env.jsonl", { id: UUID_A, name: "chain-9" });
  const viaEnv = run(["find-session", "--name", "chain-9"], { PI_CODING_AGENT_DIR: agent });
  assert.equal(viaEnv.status, 0, viaEnv.stderr);
  assert.match(viaEnv.stdout, new RegExp(`^${UUID_A}\\t`));

  // --root beats the environment: pointed at an empty tree, the env's file is not found.
  const empty = dir();
  const overridden = run(["find-session", "--root", empty, "--name", "chain-9"],
    { PI_CODING_AGENT_DIR: agent });
  assert.equal(overridden.status, 1, overridden.stdout);

  // The default is HOME's own agent dir — the same rule lib/leg.py carries.
  const home = dir();
  session(join(home, ".pi", "agent", "sessions"), "--repo--", "home.jsonl",
    { id: UUID_B, name: "chain-9" });
  const viaHome = run(["find-session", "--name", "chain-9"], { HOME: home });
  assert.equal(viaHome.status, 0, viaHome.stderr);
  assert.match(viaHome.stdout, new RegExp(`^${UUID_B}\\t`));
});

test("a root that is not there is absence, not a bad call", () => {
  const r = run(["find-session", "--root", join(dir(), "no-such-tree"), "--name", "chain-9"]);
  assert.equal(r.status, 1, `a missing root is the honest absence: exit ${r.status} (${r.stderr})`);
  assert.equal(r.stdout, "");
});

// ------------------------------------------------------------------------ the bad calls

test("a bad call is exit 2, never the absence the record reads", () => {
  const root = dir();
  session(root, "--repo--", "a.jsonl", { id: UUID_A, name: "chain-9" });
  const cases = [
    ["no --name", ["find-session", "--root", root]],
    ["--name with no value", ["find-session", "--root", root, "--name"]],
    ["an empty --name", ["find-session", "--root", root, "--name", ""]],
    ["--since that is not a number", ["find-session", "--root", root, "--name", "chain-9", "--since", "now"]],
    ["--since with no value", ["find-session", "--root", root, "--name", "chain-9", "--since"]],
    ["an unexpected argument", ["find-session", "--root", root, "--name", "chain-9", "extra"]],
  ];
  for (const [what, args] of cases) {
    const r = run(args);
    assert.equal(r.status, 2, `${what}: exit ${r.status} — a bad call is not the verdict`);
    assert.equal(r.stdout, "", `${what}: printed an answer`);
  }
});
