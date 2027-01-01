// Run: npm test  (or: node --experimental-strip-types --no-warnings --test ~/.pi/tests/cache-headroom-dash.test.mjs)
// The cache-headroom dash: the footer string pinned from fixture `splash-ctl hygiene`
// output. The mechanism (splash-tel `cache.md` § one quota): quota enforcement deletes
// only UNHELD identity directories, and SM's namespace is unheld while a delegate engine
// runs — so a root near the quota means the mid-leg boot will likely evict it and the
// swap's return is cold. The dash names that BEFORE the leg; the reclaim doctrine (free
// DEAD/CANDIDATE siblings first, keep the current namespace warm) is the same one the
// pibar precheck prints. The conductor side is pinned in pibar's tests/cache-headroom.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import dash, { parseHygiene, statusLine, isWarn, resolveEngine, enginesPath }
  from "../extensions/cache-headroom.ts";

// A hygiene report verbatim in shape, with the headroom line's numbers as the variable.
const report = (usedG, quotaG) => `HELD       f55b0a26e1d86e16ad37418694d11a64  ${usedG}G some/model   KV pages of 800 KiB and states of 33 MiB   /x/serve-8100.log:1  pid 1 (splash)
headroom  quota ${quotaG}G  used ${usedG}G  free ${(quotaG - usedG).toFixed(1)}G  volume 522G free
context   19 generations named in the serve logs; 18 no longer on disk
attribution: serve-log only — engine version and KV format per run are not logged; the fingerprint is inferred, the directory hash is closed
summary   HELD 1  KEEP 0  CANDIDATE 0  DEAD 0
`;

test("the status string, from the fixture report to the footer bytes", () => {
  const ok = parseHygiene(report(49, 192));
  assert.deepEqual(ok, { used: 49, quota: 192 });
  assert.equal(statusLine(ok.used, ok.quota), "cache 49/192G ok");

  const warn = parseHygiene(report(188, 192));
  assert.equal(statusLine(warn.used, warn.quota), "cache 188/192G ▲ swap-return cold");

  // The bound is inclusive at exactly 90%, and one notch under is ok.
  assert.equal(statusLine(172.8, 192), "cache 172.8/192G ▲ swap-return cold"); // 90.0%
  assert.equal(statusLine(172.7, 192), "cache 172.7/192G ok");                 // 89.95%

  // Over-committed (the engine bulk-deletes to fit): still the warn string.
  assert.match(statusLine(200, 192), /swap-return cold$/);
});

test("the color role follows the string: one boundary, decided once", () => {
  assert.equal(isWarn(188, 192), true);   // the ▲ line is the warning-colored one
  assert.equal(isWarn(49, 192), false);   // the ok line is the dim one
  assert.equal(isWarn(172.8, 192), true); // the bound is inclusive, same as the string
});

test("a report hygiene cannot name a quota in is no number to print", () => {
  assert.equal(parseHygiene("headroom  quota unset (engine default)  used 188.0G  volume 522G free"), null);
  assert.equal(parseHygiene("no headroom line here"), null);
  assert.equal(parseHygiene(""), null);
});

test("the session guard: the session's own engine resolves to family splash, and nothing else", () => {
  const dir = mkdtempSync(join(tmpdir(), "cache-dash-"));
  try {
    writeFileSync(join(dir, "engines.json"), JSON.stringify({
      engines: {
        Alpha: { family: "splash", tier: 3 },
        Beta: { family: "other", tier: 1, model_tiers: { "beta-model-2": 3 } },
      },
    }));
    // An Alpha session's engine IS the splash-family engine: the dash speaks for it.
    assert.deepEqual(
      resolveEngine(join(dir, "engines.json"), "Alpha", "alpha-model"),
      { family: "splash", tier: 3 });

    // A Beta session resolves to Beta's engine — provider-level family, and the
    // pair's tier answers through model_tiers when the model is declared there.
    assert.deepEqual(resolveEngine(join(dir, "engines.json"), "Beta", "beta-model"), { family: "other", tier: 1 });
    assert.equal(resolveEngine(join(dir, "engines.json"), "Beta", "beta-model-2").tier, 3);

    // A provider the declarations do not name, or no provider at all: silence, never
    // a guess.
    assert.equal(resolveEngine(join(dir, "engines.json"), "Gamma", "single-model"), null);
    assert.equal(resolveEngine(join(dir, "engines.json"), undefined), null);

    // A row without a numeric tier is a row the box's own resolver refuses.
    writeFileSync(join(dir, "engines.json"), JSON.stringify({ engines: { Alpha: { family: "splash" } } }));
    assert.equal(resolveEngine(join(dir, "engines.json"), "Alpha"), null);

    // Missing or broken declarations answer null, never throw.
    rmSync(join(dir, "engines.json"));
    assert.equal(resolveEngine(join(dir, "engines.json"), "Alpha"), null);
    assert.equal(resolveEngine(join(dir, "nowhere.json"), "Alpha"), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("enginesPath follows the pibar declaration home, never the agent dir", () => {
  const saved = { seam: process.env.PIBAR_ENGINES_JSON, home: process.env.PIBAR_HOME, agent: process.env.PI_CODING_AGENT_DIR };
  try {
    // The seam is a FILE: its basename is part of the declaration and is
    // never discarded for the directory it sits in.
    process.env.PIBAR_ENGINES_JSON = "/scratch/custom-capabilities.json";
    assert.equal(enginesPath(), "/scratch/custom-capabilities.json");

    delete process.env.PIBAR_ENGINES_JSON;
    process.env.PIBAR_HOME = "/scratch/pibar";
    assert.equal(enginesPath(), "/scratch/pibar/config/engines.json");

    // A declaration in the agent dir is not consulted: the default is pibar's
    // home under HOME, whatever PI_CODING_AGENT_DIR says.
    process.env.PI_CODING_AGENT_DIR = "/scratch/agent";
    delete process.env.PIBAR_HOME;
    assert.equal(enginesPath(), join(process.env.HOME, "Library", "Application Support", "pibar", "config", "engines.json"));

    // A custom-basename seam is READ, not just resolved: the dash sees the
    // file the seam names, not an engines.json in the same directory.
    const dir = mkdtempSync(join(tmpdir(), "cache-dash-custom-"));
    try {
      writeFileSync(join(dir, "custom-capabilities.json"), JSON.stringify({
        engines: { Alpha: { family: "splash", tier: 3 } },
      }));
      process.env.PIBAR_ENGINES_JSON = join(dir, "custom-capabilities.json");
      assert.deepEqual(resolveEngine(enginesPath(), "Alpha"), { family: "splash", tier: 3 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    for (const [k, v] of [["PIBAR_ENGINES_JSON", saved.seam], ["PIBAR_HOME", saved.home], ["PI_CODING_AGENT_DIR", saved.agent]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

test("the extension wires session_start and model_select to the footer, and shutdown clears the timer", async () => {
  const handlers = {};
  const statuses = [];
  const pi = { on: (event, handler) => { handlers[event] = handler; } };
  dash(pi);
  assert.deepEqual(Object.keys(handlers).sort(), ["model_select", "session_shutdown", "session_start"]);

  // A fake splash-ctl on PATH answering from a fixture — the fake-ctl shape the
  // pibar suite uses; the dash never shells for a real engine inside a test.
  const bin = mkdtempSync(join(tmpdir(), "cache-dash-bin-"));
  const fixture = join(bin, "hygiene.txt");
  writeFileSync(fixture, report(49, 192));
  writeFileSync(join(bin, "splash-ctl"), `#!/bin/sh\ncat ${fixture}\n`, { mode: 0o755 });

  const dir = mkdtempSync(join(tmpdir(), "cache-dash-wire-"));
  try {
    writeFileSync(join(dir, "engines.json"), JSON.stringify({
      engines: {
        Alpha: { family: "splash", tier: 3 },
        Beta: { family: "other", tier: 1 },
      },
    }));
    const ctxFor = (provider, id) => ({
      hasUI: true,
      model: { provider, id },
      ui: {
        setStatus: (id, text) => statuses.push([id, text]),
        theme: { fg: (_role, text) => text },
      },
    });
    const prev = { seam: process.env.PIBAR_ENGINES_JSON, path: process.env.PATH };
    process.env.PIBAR_ENGINES_JSON = join(dir, "engines.json");
    process.env.PATH = `${bin}:${process.env.PATH}`;
    try {
      // A Beta session: no setStatus call at all, and no interval to leak — the
      // dash has nothing to say about another engine's cache.
      await handlers.session_start({}, ctxFor("Beta", "beta-model"));
      assert.deepEqual(statuses, [], "a Beta session gets no footer line");

      // The session switches to the splash-family engine: the footer appears, from
      // the fixture's numbers.
      const alpha = { provider: "Alpha", id: "alpha-model" };
      await handlers.model_select({ model: alpha }, ctxFor(alpha.provider, alpha.id));
      assert.deepEqual(statuses, [["cache-headroom", "cache 49/192G ok"]]);

      // And back: the stale number is cleared, not kept.
      await handlers.model_select({ model: { provider: "Beta", id: "beta-model" } },
        ctxFor("Beta", "beta-model"));
      assert.deepEqual(statuses.at(-1), ["cache-headroom", undefined]);

      await handlers.session_shutdown({});
    } finally {
      if (prev.seam === undefined) delete process.env.PIBAR_ENGINES_JSON;
      else process.env.PIBAR_ENGINES_JSON = prev.seam;
      process.env.PATH = prev.path;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});
