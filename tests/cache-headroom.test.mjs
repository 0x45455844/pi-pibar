/**
 * The cache-headroom precheck: one number (root headroom) named at ask-time and
 * again at the run seam, so a cold return is CHOSEN rather than discovered at comeback.
 *
 * The mechanism (splash-tel `cache.md` § one quota): quota enforcement deletes only
 * UNHELD identity directories, and SM's namespace is unheld while the delegate's engine
 * runs. So the danger is the MID-LEG splash boot — `restart` (one socket, ED boots on
 * EM's) or `stop` with a splash-family ED on its own port (the cache root is per-install,
 * not per-port). At comeback EM holds its own namespace, so EM's boot cannot delete it:
 * a `none` leg is silent, and so is a `stop` whose ED family is not splash.
 *
 * The surface is a NAME, not a gate (the RAM-floor shape): every case here asserts the
 * warning's words AND that the leg still runs, or asserts silence. The data source is
 * `<family>-ctl hygiene`; the fake answers from `<FAKE_STATE>/hygiene.txt`, and its
 * absence is a ctl with no hygiene verb — silence, never a failure.
 */
import { test } from "node:test";
import {
  assert, writeFileSync, join,
  emPort, stateDir, EM, ED_LOCAL, ED_REMOTE, resetHome,
  pibar, requestId, readLog, ctlCalls, served,
} from "./transition-harness.mjs";

/** The hygiene report the fake ctl will print, built from the two numbers the rule reads. */
const hygiene = (usedG, quotaG) => writeFileSync(join(stateDir, "hygiene.txt"),
  `HELD       f55b0a26e1d86e16ad37418694d11a64  ${usedG}G some/model   KV pages of 800 KiB and states of 33 MiB   /x/serve-8100.log:1  pid 1 (splash)
headroom  quota ${quotaG}G  used ${usedG}G  free ${(quotaG - usedG).toFixed(1)}G  volume 522G free
context   19 generations named in the serve logs; 18 no longer on disk
summary   HELD 1  KEEP 0  CANDIDATE 0  DEAD 0
`);

const WARN = /CACHE  headroom/;

test("a near-quota root on a `restart` pair names the cold return at ask, and the ask still succeeds", async () => {
  hygiene(188, 192); // 97.9%
  const r = await pibar(["ask"]);
  assert.equal(r.status, 0, r.stderr);
  const id = requestId(r.stdout);
  const log = readLog(id);
  assert.match(log, WARN, log);
  assert.match(log, /188G\/192G = 97\.9%/, log);
  assert.match(log, /SM's namespace is unheld[\s\S]*return COLD/, log);
  // The reclaim command is named with the ctl the box actually drives, and the doctrine
  // is the cheap-first one: free the siblings, keep SM's own namespace warm.
  assert.match(log, /hygiene --delete <hash>/, log);
  assert.match(log, /free DEAD\/CANDIDATE siblings first \(keeps SM warm\)/, log);
  // A name, not a gate: the dry run composed its handoff like any other.
  assert.match(log, /wrote /, log);
});

test("headroom with room says nothing", async () => {
  hygiene(52.2, 192); // this box's real number: 27.2%
  const r = await pibar(["ask"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(readLog(requestId(r.stdout)), WARN);
});

test("the warn bound is a knob, and 0 turns the precheck off", async () => {
  hygiene(173, 192); // 90.1% — at the default bound
  const at = await pibar(["ask"]);
  assert.match(readLog(requestId(at.stdout)), WARN);

  resetHome();
  const raised = await pibar(["ask"], { env: { PIBAR_CACHE_WARN_PCT: "95" } });
  assert.doesNotMatch(readLog(requestId(raised.stdout)), WARN);

  resetHome();
  const off = await pibar(["ask"], { env: { PIBAR_CACHE_WARN_PCT: "0" } });
  assert.doesNotMatch(readLog(requestId(off.stdout)), WARN);
});

test("a ctl with no hygiene verb, and a quota hygiene cannot name, are silence — not failures", async () => {
  // No hygiene.txt: the fake exits 2, the way a family without the verb does.
  const noVerb = await pibar(["ask"]);
  assert.equal(noVerb.status, 0, noVerb.stderr);
  assert.doesNotMatch(readLog(requestId(noVerb.stdout)), WARN);

  // `quota unset (engine default)`: no number to compare against, so no verdict.
  resetHome();
  writeFileSync(join(stateDir, "hygiene.txt"),
    "headroom  quota unset (engine default)  used 188.0G  volume 522G free\nsummary   HELD 1  KEEP 0  CANDIDATE 0  DEAD 0\n");
  const noQuota = await pibar(["ask"]);
  assert.equal(noQuota.status, 0, noQuota.stderr);
  assert.doesNotMatch(readLog(requestId(noQuota.stdout)), WARN);
});

test("a `none` leg is silent: no splash boot runs mid-leg, so nothing can evict SM", async () => {
  hygiene(188, 192);
  const r = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE],
                        { env: { PIBAR_LOCAL_HOSTS: "127.0.0.1" } });
  assert.equal(r.status, 0, r.stderr);
  const log = readLog(requestId(r.stdout));
  assert.match(log, /transition  none/, log);
  assert.doesNotMatch(log, WARN);
});

test("a `stop` leg with a non-splash ED is silent; the same leg with a splash-family ED warns", async () => {
  hygiene(188, 192);
  // Local27B is declared family mlx-vlm: its boot enforces no splash root.
  const mlx = await pibar(["ask", "--ed-provider", "Local27B", "--ed-model", ED_LOCAL]);
  assert.equal(mlx.status, 0, mlx.stderr);
  const mlxLog = readLog(requestId(mlx.stdout));
  assert.match(mlxLog, /transition  stop/, mlxLog);
  assert.doesNotMatch(mlxLog, WARN, mlxLog);

  // Remote27B is declared family splash on a port of its own: the cache root is
  // per-install, not per-port, so its boot enforces the same quota while SM is unheld.
  resetHome();
  const splash = await pibar(["ask", "--ed-provider", "Remote27B", "--ed-model", ED_REMOTE]);
  assert.equal(splash.status, 0, splash.stderr);
  const splashLog = readLog(requestId(splash.stdout));
  assert.match(splashLog, /transition  stop/, splashLog);
  assert.match(splashLog, WARN, splashLog);
});

test("the warn boundary is the unrounded quotient — the same root state reads the same in both surfaces", async () => {
  // The dash compares the full-precision percentage; a pibar that compared its own
  // one-decimal DISPLAY rounding would call 89.98% a 90.0% warning — the same box
  // reading COLD in the log and ok in the footer. Rounding is for the print, never
  // for the decision.
  hygiene(172.76, 192); // 89.979% — rounds to 90.0 for display, sits under the bound
  const r = await pibar(["ask"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(readLog(requestId(r.stdout)), WARN);

  // And the inclusive boundary itself: exactly 90.0% warns.
  resetHome();
  hygiene(172.8, 192); // 90.0%
  const at = await pibar(["ask"]);
  assert.equal(at.status, 0, at.stderr);
  assert.match(readLog(requestId(at.stdout)), WARN);
});

test("a refused leg stays silent: the precheck answers after the ask-time refusals", async () => {
  // Remote27B is family splash on a socket of its own, so its pair derives `restart`
  // and the precheck WOULD fire — but an EM at tier 0 is refused (the leg needs ctl
  // verbs the family does not offer), and a leg that will not happen earns no
  // cold-return warning.
  hygiene(188, 192);
  const r = await pibar(["ask", "--mode", "forward"],
                        { env: { PI_PROVIDER: "Remote27B", PI_MODEL: ED_REMOTE } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /tier 0/);
  assert.doesNotMatch(readLog(requestId(r.stdout)), WARN);
});

test("run names it again before the first verb, and the swap runs anyway — the warning gates nothing", async () => {
  hygiene(188, 192);
  const asked = await pibar(["ask"]);
  assert.equal(asked.status, 0, asked.stderr);
  const id = requestId(asked.stdout);

  const ran = await pibar(["run", id]);
  assert.equal(ran.status, 0, ran.stderr);
  const log = readLog(id);
  assert.match(log, WARN);
  // The verbs are the row-1 swap, untouched by the precheck: stop, up, stop, up — and
  // the box ends on the main leg. The precheck named the cold return and moved nothing.
  assert.deepEqual(ctlCalls(), [
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${ED_REMOTE}`,
    `cmd=stop port=${emPort} MODEL=`,
    `cmd=up port=${emPort} MODEL=${EM}`,
  ], "the precheck changed the swap's verbs");
  assert.equal(served(emPort), EM, "the box ends on the main leg — the warning stopped nothing");
});
