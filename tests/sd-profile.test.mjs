/**
 * The leg's policy source, pinned at its own home.
 *
 * Every case in the conductor shards runs against a FIXTURE profile: `PIBAR_DELEGATOR`
 * is set in the suite env on purpose, so no case can read the operator's own config.
 * That is right for behaviour and blind for the DEFAULT — a default pointing at a file
 * that is not there, or back at the box's `pi-delegator.json`, passes the whole suite.
 * `pibar ask --dry-run` with the seam unset is the only other cover, and that is a
 * command a human has to remember to type, so the default gets cases of its own here.
 *
 * They resolve the default the way `bin/pibar` does — same checkout, `profiles/sd.json`
 * — with `PIBAR_DELEGATOR` removed from the environment, and they read the shipped file
 * rather than the box's `~/.pi`, so a case cannot pass here and fail on the next box.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const PROFILE_PY = join(REPO, "lib", "profile.py");
const SD = join(REPO, "profiles", "sd.json");
const PY = process.env.PY || "python3";

// The env the DEFAULT has to survive on. `delete`, not `""`: an empty seam is its own
// value, and profile.py would fall back to the default only by accident of `or`.
const noSeam = (() => {
  const e = { ...process.env };
  delete e.PIBAR_DELEGATOR;
  return e;
})();

const roles = (args = []) => {
  const r = spawnSync(PY, [PROFILE_PY, "roles", ...args], { encoding: "utf8", env: noSeam });
  assert.equal(r.status, 0, `profile.py roles ${args.join(" ")}: exit ${r.status} ${r.stderr}`);
  return r.stdout.trim().split("\n").filter(Boolean);
};

const doc = JSON.parse(readFileSync(SD, "utf8"));
const profiles = doc.profiles ?? {};

// `pibar help` prints the seam defaults from the header of `bin/pibar`, so the line it
// prints IS the shell default — no engine, no state, nothing to set up.
const seamDefault = (name) => {
  const r = spawnSync(join(REPO, "bin", "pibar"), ["help"], {
    encoding: "utf8",
    env: { PATH: "/bin:/usr/bin:/usr/sbin:/sbin", HOME: process.env.HOME },
  });
  assert.equal(r.status, 0, `pibar help: exit ${r.status} ${r.stderr}`);
  const line = r.stdout.split("\n").find((l) => l.trim().startsWith(`${name}=`));
  assert.ok(line, `pibar help printed no ${name} default:\n${r.stdout}`);
  return line.trim().slice(name.length + 1).split(/\s+/)[0];
};

test("the default profile file is the conductor's own, with the seam unset", () => {
  assert.ok(existsSync(SD), `no shipped profile at ${SD}`);
  // Equality with the explicit path is the pin: a default still aimed at the box's
  // `pi-delegator.json` lists that file's roles and reads different here.
  assert.deepEqual(roles(), roles(["--file", SD]),
    "profile.py's DEFAULT is not profiles/sd.json — the leg's surface would come from per-box config");
  assert.ok(roles().includes("reviewer"), `reviewer is not a runnable role in ${SD}`);
});

test("bin/pibar's own default points at the same file", () => {
  // Two defaults, two ways to rot: `profile.py` is called with `--file "$DELEGATOR"`, so
  // the shell's value wins in production and the Python one is the fallback for a direct
  // call. Both have to land on the shipped file.
  assert.equal(resolve(seamDefault("PIBAR_DELEGATOR")), resolve(SD),
    "bin/pibar's DELEGATOR default is not the conductor's profiles/sd.json");
});

test("no shipped profile names a model, a provider, or a base url", () => {
  for (const [role, prof] of Object.entries(profiles)) {
    for (const key of ["model", "provider", "baseUrl", "apiBase", "base_url"]) {
      assert.ok(prof && !(key in prof),
        `${SD}: ${role} names "${key}" — the leg's model comes off the PORT, and a profile ` +
        "that names a box puts the leg there silently, which is the one failure that makes " +
        "a measured run measure nothing");
    }
  }
});

test("the reviewer leg's surface is the review allowlist, not whatever the box discovers", () => {
  const reviewer = profiles.reviewer;
  assert.ok(reviewer, `${SD} declares no reviewer profile — \`ask\` defaults to that role`);
  // An ALLOWLIST: a tool added here is a tool the leg can call with no conductor change,
  // and `--no-extensions --no-skills --no-mcp` only narrow what the BOX would otherwise
  // hand out, so what the leg gets is exactly this list.
  assert.deepEqual(reviewer.tools, ["read", "grep", "find", "ls", "bash"],
    `${SD}: the reviewer's tool allowlist changed — a wider list is a wider leg surface`);
  // The one thing standing between a reviewer and a cold engine held indefinitely.
  assert.ok((reviewer.extensions ?? []).some((e) => e.includes("session-runaway-guard")),
    `${SD}: no session-runaway-guard — a leg nobody can stop holds ED for its whole budget`);
  // The prompt is relative to the profile file; resolved, it must be the reviewer prompt.
  assert.match(String(reviewer.prompt), /^(profiles\/)?reviewer\.md$/,
    `${SD}: the leg's prompt is not the reviewer delegate prompt`);
  // The deadline is enforced on a run nobody is watching; 0 or absent means no budget.
  assert.ok(Number(reviewer.deadlineMs) > 0, `${SD}: reviewer has no positive deadlineMs`);
});

test("profile.py tools answers the allowlist the chain guard compares — extras merged by argv's own rule", () => {
  // The guard compares what a resumed session DECLARED (`session.py tools`) against
  // what the CURRENT profile names. The two lists must name one surface in one order, so
  // `tools` merges --extra-tool by the same rule `argv` does — a second opinion about one
  // list is how the guard and the launch line would drift apart.
  const plain = spawnSync(PY, [PROFILE_PY, "tools", "--role", "reviewer"], { encoding: "utf8", env: noSeam });
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout.trim(), "read,grep,find,ls,bash");
  const withFinish = spawnSync(PY, [PROFILE_PY, "tools", "--role", "reviewer", "--extra-tool", "finish"],
    { encoding: "utf8", env: noSeam });
  assert.equal(withFinish.status, 0, withFinish.stderr);
  assert.equal(withFinish.stdout.trim(), "read,grep,find,ls,bash,finish",
    "finish is appended by the same rule argv appends it by — the guard and the line agree");
  const dup = spawnSync(PY, [PROFILE_PY, "tools", "--role", "reviewer",
    "--extra-tool", "bash", "--extra-tool", "finish"], { encoding: "utf8", env: noSeam });
  assert.equal(dup.status, 0, dup.stderr);
  assert.equal(dup.stdout.trim(), "read,grep,find,ls,bash,finish", "an extra already on the list is not added twice");
});

test("profile.py run through a symlink still finds the shipped profile", () => {
  // The default is derived from the file's own location, so the one way it can rot
  // silently is a launcher that took the link's directory instead of the checkout —
  // the reason `bin/pibar` resolves `$0` through its links before deriving `$LIB`.
  const dir = mkdtempSync(join(tmpdir(), "pibar-sdlink-"));
  try {
    const link = join(dir, "profile.py");
    symlinkSync(PROFILE_PY, link);
    const r = spawnSync(PY, [link, "roles"], { encoding: "utf8", env: noSeam });
    assert.equal(r.status, 0, `through a symlink: exit ${r.status} ${r.stderr}`);
    assert.match(r.stdout, /^reviewer$/m, `through a symlink, roles read: ${r.stdout}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
