/**
 * The spawn ratchet — one happy-path `run` may not grow more process boots.
 *
 * The batched-read work measured the happy path at 152 python3+tmux spawns per run
 * and brought it to 97. A number measured once is a number that drifts back: every
 * `$(st one_key)` a later row adds is invisible until someone measures again. This
 * file is the permanent gate: a PATH shim logs every `python3` and `tmux` the
 * conductor's `run` execs (attributed by walking the parent chain — the `ask`'s
 * spawns and the harness's own reads are not counted), and the total must stay
 * under the CAP below.
 *
 * The CAP is the measured census plus the poll variance: the leg's watch loop
 * renews the lease once per poll, and polls are timing-dependent, so the count is
 * not constant — it is bounded. A change that ADDS a per-poll or per-phase spawn
 * must move the CAP consciously, in the commit message, the way a timing row's
 * number moves when the work grows.
 *
 * The shims wrap only the two counted binaries; everything else on PATH resolves
 * exactly as it does in every other shard (fake-bin first). The wrappers exec the
 * binary the suite would have found — `tmux` lands on the suite's fake, `python3`
 * on the interpreter — so the run under census IS the happy path, instrumented,
 * not a different path.
 */
import { test, before, after } from "node:test";
import { spawnSync } from "node:child_process";
import {
  assert, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, join,
  REPO, FAKE_BIN, pibar, requestId, readState, env,
} from "./conductor-harness.mjs";

const CAP = 110;
const COUNTED = new Set(["python3", "tmux"]);

let shimDir = null;

function makeShim(cmd) {
  // Resolve the REAL target the way the suite's PATH would (fake-bin first, then
  // the system), with the shim dir itself absent — a shim that finds itself is a
  // loop. Attribution walks the parent chain with absolute /bin/ps and tags the
  // line `run` or `ask`; the ratchet counts only `run`.
  const resolvePath = `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`;
  const found = spawnSync("/usr/bin/env", [`PATH=${resolvePath}`, "command", "-v", cmd],
    { encoding: "utf8" });
  const real = found.stdout.trim();
  assert.ok(real, `the suite's PATH must carry ${cmd} for the census to wrap it`);
  writeFileSync(join(shimDir, cmd),
    `#!/bin/sh\np=$PPID; tag=other; i=0\nwhile [ "$p" -gt 1 ] && [ "$i" -lt 8 ]; do\n  i=$((i+1))\n  a=$(/bin/ps -o command= -p "$p" 2>/dev/null)\n  case "$a" in\n    *"pibar run "*) tag=run; break ;;\n    *"pibar ask "*) tag=ask; break ;;\n  esac\n  q=$(/bin/ps -o ppid= -p "$p" 2>/dev/null); p=\${q//[!0-9]/}\ndone\nprintf '%s\\t%s\\t%s\\n' ${cmd} "$*" "$tag" >> "${shimDir}/exec.log"\nexec ${real} "$@"\n`,
    { mode: 0o755 });
}

before(() => {
  shimDir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "pibar-ratchet-shim.XXXXXX"));
  writeFileSync(join(shimDir, "exec.log"), "");
  for (const cmd of COUNTED) makeShim(cmd);
  process.env.PIBAR_SPAWN_CENSUS = shimDir;
});

after(() => {
  delete process.env.PIBAR_SPAWN_CENSUS;
  if (shimDir) rmSync(shimDir, { recursive: true, force: true });
});

test(`one happy-path run boots python3+tmux at most ${CAP} times (measured 97; polls vary)`, async () => {
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);
  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readState(id).phase, "done", "the counted run must BE the happy path, not a broken one");

  const log = readFileSync(join(shimDir, "exec.log"), "utf8");
  let total = 0;
  const byCmd = {};
  for (const line of log.split("\n")) {
    if (!line) continue;
    const [cmd, , tag] = line.split("\t");
    if (tag !== "run" || !COUNTED.has(cmd)) continue;
    total += 1;
    byCmd[cmd] = (byCmd[cmd] || 0) + 1;
  }
  assert.ok(total > 0, "the census logged nothing — the seam is broken, not fast");
  assert.ok(total <= CAP,
    `happy-path run booted ${total} python3+tmux processes (CAP ${CAP}): ` +
    `${JSON.stringify(byCmd)} — batch new reads (state.py gets) or move the CAP ` +
    `consciously with the commit message that grew the work`);
});
