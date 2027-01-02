/**
 * The leg's policy source, pinned at its own home.
 *
 * Every case in the conductor shards runs against a FIXTURE profile: `PIBAR_DELEGATOR`
 * is set in the suite env on purpose, so no case can read the operator's own config.
 * That is right for behaviour and blind for the DEFAULT — a default pointing at a file
 * that is not there, or back at per-box config, passes the whole suite.
 * `pibar ask --dry-run` with the seam unset is the only other cover, and that is a
 * command a human has to remember to type, so the default gets cases of its own here.
 *
 * They resolve the default the way `bin/pibar` does — same checkout, `profiles/sd.json`
 * — with `PIBAR_DELEGATOR` removed from the environment, and they read the shipped file
 * rather than the box's `~/.pi`, so a case cannot pass here and fail on the next box.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  // Equality with the explicit path is the pin: a default still aimed at per-box
  // config lists that file's roles and reads different here.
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

// --- thinking, per model ---------------------------------------------------
// The role's `thinking` is the default; `thinkingByModel` looks a RESOLVED
// served id up to a level for that role; `--thinking` on the call beats both.
// The map never selects a model: a miss, or no `--model` at all (precheck,
// chained resume), falls through to the role default. Levels outside pi's
// set are refused, not clamped — the clamp is what silently turned a hidden
// `medium` into `high` on NemoChonk.
const LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const NEMOCHONK = "unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF:UD-Q8_K_XL";

const fixtureArgv = (prof, args = []) => {
  const dir = mkdtempSync(join(tmpdir(), "pibar-thinking-"));
  try {
    const file = join(dir, "profiles.json");
    writeFileSync(file, JSON.stringify({ profiles: { reviewer: prof } }));
    return spawnSync(PY, [PROFILE_PY, "argv", "--file", file, "--role", "reviewer", ...args],
      { encoding: "utf8", env: noSeam });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const withMap = { thinking: "medium", thinkingByModel: { "model-a": "low", "model-b": "xhigh" }, tools: ["read"] };
const thinkingOf = (r) => r.stdout.trim().match(/^--thinking (\S+)/)?.[1];

test("thinkingByModel hit beats the role default", () => {
  const r = fixtureArgv(withMap, ["--model", "model-a"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(thinkingOf(r), "low");
});

test("invocation --thinking beats the map", () => {
  const r = fixtureArgv(withMap, ["--model", "model-a", "--thinking", "high"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(thinkingOf(r), "high");
});

test("no --model falls through to the role default — precheck and chained resume", () => {
  const r = fixtureArgv(withMap);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(thinkingOf(r), "medium");
});

test("a model that misses the map falls through silently", () => {
  const r = fixtureArgv(withMap, ["--model", "someone-elses-model"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(thinkingOf(r), "medium");
});

test("an unknown level is refused, not clamped", () => {
  for (const args of [["--thinking", "bogus"], ["--model", "model-a", "--thinking", ""]]) {
    const r = fixtureArgv(withMap, args);
    assert.equal(r.status, 2, `argv ${args.join(" ")}: exit ${r.status} ${r.stdout}`);
    assert.match(r.stderr, /thinking level/);
  }
  const badRole = fixtureArgv({ thinking: "ludicrous", tools: ["read"] });
  assert.equal(badRole.status, 2, badRole.stderr);
});

test("a bad map entry fails even without --model — the precheck sees it", () => {
  const r = fixtureArgv({ thinking: "medium", thinkingByModel: { "model-a": "loud" }, tools: ["read"] });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /thinkingByModel/);
});

test("the shipped reviewer carries the map, not a box-wide low", () => {
  // The interim trial set reviewer low box-wide; with the map, the role goes
  // back to medium and NemoChonk alone keeps low — its `medium` is hidden in
  // models.json's thinkingLevelMap, so medium there would clamp to high.
  assert.equal(profiles.reviewer?.thinking, "medium",
    "reviewer.thinking is not the role default the map exceptions hang off");
  assert.equal(profiles.reviewer?.thinkingByModel?.[NEMOCHONK], "low",
    `reviewer.thinkingByModel has no ${NEMOCHONK} entry`);
  for (const [role, prof] of Object.entries(profiles)) {
    if (prof?.thinking !== undefined) assert.ok(LEVELS.has(prof.thinking),
      `${role}.thinking ${prof.thinking} is not a pi level`);
    for (const [id, level] of Object.entries(prof?.thinkingByModel ?? {})) {
      assert.ok(LEVELS.has(level), `${role}.thinkingByModel[${id}] = ${level} is not a pi level`);
    }
  }
});

test("the launch sites pass the resolved id, the prechecks do not", () => {
  // The map is consulted only where a resolved id exists: `sd_launch` passes
  // --model only on the fresh rung (a chained resume restores its birth model
  // off the session, so the record's id would consult the map against a model
  // the line does not launch) and `sa_open` always; `dry_guards` and
  // `leg_preflight` validate the role default and the invocation instead.
  const src = readFileSync(join(REPO, "bin", "pibar"), "utf8");
  assert.match(src, /\[ -z "\$l_chain" \] && pargs\+=\(--model "\$id"\)/,
    "sd_launch does not pass --model only on the fresh rung");
  assert.match(src, /pargs\+=\(--model "\$id"\)\n  prof=\$\(\"\$PY\" \"\$LIB\/profile\.py\" argv/, 
    "sa_open does not pass --model");
  assert.match(src, /"request\.thinking=\$thinking"/, "ask does not record request.thinking");
  const prechecks = src.match(/dry_guards\(\)[\s\S]*?^}/m)?.[0] ?? "";
  assert.ok(!prechecks.includes("pargs+=(--model"), "dry_guards consults the map without a resolved id");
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
