/**
 * SU6a — the census harness, tested on the two clauses that need no engine.
 *
 * `tests/live/census.sh` measures a switch, and a switch needs a window with no engine
 * resident, so the third clause of the row's gate ("a run in a no-engine window emits one
 * measured line per family") is dykzei's keystroke. What this file pins is everything the
 * harness can be wrong about BEFORE that window is spent:
 *
 *   1. the dry run names every verb and every port it would touch, and touches none —
 *      no ctl is shelled, no row is written, no table file appears;
 *   2. `--go` refuses while an engine port answers, NAMES the port, and shells nothing —
 *      measured beside a live engine the number is the memory guard under contention,
 *      not the switch, so refusing is the whole point of the harness;
 *   3. a `--go` run over fake engines emits ONE MEASURED LINE per family, and the
 *      verdicts it derives say the right thing in BOTH directions: the family whose
 *      cache dies with the process is `lost`, the one whose cache is restored by `up` is
 *      `survives`. A harness that could only ever print one verdict would pass a run
 *      that measured nothing.
 *
 * The fake ctls are the pair the real twins are: `up` writes the served id, `stop`
 * clears it — and the two differ on exactly one thing, whether the prefix cache survives
 * (`splash` deletes it, `strata` restores it), because that difference is the row's
 * `survives` column. MODEL is recorded with the argv: measure.sh's header names the trap
 * of a MODEL that never reached the server, and a census that forgets it measures the
 * weights that happened to be first in a list.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const CENSUS = join(REPO, "tests", "live", "census.sh");
const SPLASH_ID = "unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL";
const STRATA_ID = "qwen3.8-flash-alpha";

let root, bin, state, runCfg, modelsFile, enginesFile, resultsFile, callsFile;
let servers = [], p1 = 0, p2 = 0, p3 = 0;

/** The fake engine: what it serves is `<state>/<port>`, and its prefix cache is
 *  `<state>/cache-<port>` — files the fake ctls move, so the ctl verb and the served id
 *  (and the cache) can never disagree about which engine is home. */
function startEngine(bindPort) {
  const server = http.createServer((req, res) => {
    // The bound port, not the requested one: the fixture asks for 0 and gets an
    // ephemeral, so the state file is named after what the OS handed out.
    const port = server.address().port;
    const served = () => {
      try {
        return readFileSync(join(state, String(port)), "utf8").trim();
      } catch {
        return "";
      }
    };
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const id = served();
    // A case that wants a server listing MORE THAN ONE id — the dynamic rung's only
    // payer — writes `ids-<port>`. The served id stays first, so readiness still names
    // it and the census switches TO the listed one.
    const extraIds = () => {
      try {
        return readFileSync(join(state, `ids-${port}`), "utf8")
          .split("\n").map((s) => s.trim()).filter(Boolean);
      } catch {
        return [];
      }
    };
    // And `fail-<port>` names the model whose chat request must fail: the model load that
    // does not complete, which is the case a duration must never be invented for.
    const failModel = () => {
      try {
        return readFileSync(join(state, `fail-${port}`), "utf8").trim();
      } catch {
        return "";
      }
    };
    if (req.method === "GET" && req.url === "/v1/models") {
      if (!id) return send(503, { error: "no engine" });
      return send(200, { data: [id, ...extraIds()].map((m) => ({ id: m, max_model_len: 262144 })) });
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      if (!id) return send(503, { error: "no engine" });
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          return send(400, { error: "bad json" });
        }
        const first = ((body.messages || [])[0] || {}).content || "";
        if (failModel() && body.model === failModel()) {
          return send(500, { error: "model load failed" });
        }
        const tag = (first.match(/census-\S+/) || [""])[0];
        const promptTokens = Math.ceil(first.length / 4);
        const cacheFile = join(state, `cache-${port}`);
        let cached = 0;
        try {
          cached = readFileSync(cacheFile, "utf8").includes(tag) ? promptTokens : 0;
        } catch {
          cached = 0;
        }
        // The engine keeps what it has just read: a second ask of the same prefix hits,
        // which is why the census warms TWO prefixes and asks each one only once.
        try {
          writeFileSync(cacheFile, `${readFileSync(cacheFile, "utf8")}\n${tag}`);
        } catch {
          writeFileSync(cacheFile, tag);
        }
        return send(200, {
          id: "cmpl-fake",
          choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: promptTokens, completion_tokens: 1,
                   total_tokens: promptTokens + 1,
                   prompt_tokens_details: { cached_tokens: cached } },
        });
      });
      return undefined;
    }
    return send(404, { error: "no route" });
  });
  server.listen(bindPort, "127.0.0.1");
  return server;
}

const CTL_HEADER = `#!/bin/sh
# fixture ctl: up writes the served id, stop clears it. argv + MODEL are recorded.
cmd="\${1:-status}"; port="\${2:-8100}"
printf '%s %s MODEL=%s STRATA=%s\\n' "$0" "$*" "\${MODEL-}" "\${STRATA_MODEL-}" >> "\${FAKE_CALLS:-/dev/null}"
`;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "pibar-census-"));
  bin = join(root, "bin");
  state = join(root, "state");
  runCfg = join(root, "state", "run");
  for (const d of [bin, state, runCfg]) mkdirSync(d, { recursive: true });
  // The run config whose stem is a suffix of the declared id: the census derives the
  // strata tag from the declaration rather than guessing one.
  writeFileSync(join(runCfg, "strata-alpha.json"), JSON.stringify({ model_name: STRATA_ID }));

  const e1 = startEngine(0);
  await new Promise((d) => e1.once("listening", d));
  p1 = e1.address().port;
  const e2 = startEngine(0);
  await new Promise((d) => e2.once("listening", d));
  p2 = e2.address().port;
  // A third engine, owned by the dynamic-rung cases: its `ids-`/`fail-` markers cannot
  // disturb the measured case, which reads p1 and p2.
  const e3 = startEngine(0);
  await new Promise((d) => e3.once("listening", d));
  p3 = e3.address().port;
  servers = [e1, e2, e3];

  // splash: the cache dies with the process. strata: `up` restores it — a persistent
  // cache. One fixture per direction, or the verdict column is unfalsifiable.
  writeFileSync(join(bin, "splash-ctl"), `${CTL_HEADER}
case "$cmd" in
  up) printf '%s' "\${MODEL:?fixture splash-ctl: MODEL is unset}" > "$FAKE_STATE/$port" ;;
  stop) : > "$FAKE_STATE/$port"; rm -f "$FAKE_STATE/cache-$port" "$FAKE_STATE/cache-$port.saved" ;;
  install-dir) echo "$FAKE_STATE/run" ;;
esac
exit 0
`);
  writeFileSync(join(bin, "strata-ctl"), `${CTL_HEADER}
case "$cmd" in
  up) printf '%s' "qwen3.8-flash-\${STRATA_MODEL:?fixture strata-ctl: STRATA_MODEL is unset}" > "$FAKE_STATE/$port"
      [ -f "$FAKE_STATE/cache-$port.saved" ] && cp "$FAKE_STATE/cache-$port.saved" "$FAKE_STATE/cache-$port" ;;
  stop) : > "$FAKE_STATE/$port"
      [ -f "$FAKE_STATE/cache-$port" ] && cp "$FAKE_STATE/cache-$port" "$FAKE_STATE/cache-$port.saved"
      rm -f "$FAKE_STATE/cache-$port" ;;
  install-dir) echo "$FAKE_STATE/run" ;;
esac
exit 0
`);
  // Residency is the listener, never RSS: the fixture says who listens, and only when
  // the case names a resident port.
  writeFileSync(join(bin, "lsof"), `#!/bin/sh
for a in "$@"; do
  case "$a" in
    -tiTCP:*) port="\${a#-tiTCP:}"
      for p in \${FAKE_RESIDENT:-}; do
        [ "$p" = "$port" ] && { echo 4242; exit 0; }
      done ;;
  esac
done
exit 0
`);
  writeFileSync(join(bin, "ps"), `#!/bin/sh
printf '%s\\n' "\${FAKE_PS:-/Applications/Splash.app/Contents/MacOS/splash serve}"
exit 0
`);
  // A constant table: the settle ends on its own "stopped climbing" rule, not on a purge.
  writeFileSync(join(bin, "vm_stat"), `#!/bin/sh
cat <<'TABLE'
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                             4000000.
Pages speculative:                       500000.
Pages purgeable:                         200000.
TABLE
`);
  for (const f of ["splash-ctl", "strata-ctl", "lsof", "ps", "vm_stat"]) {
    chmod755(join(bin, f));
  }

  modelsFile = join(root, "models.json");
  writeFileSync(modelsFile, JSON.stringify({
    providers: {
      Splash: { baseUrl: `http://127.0.0.1:${p1}/v1`, api: "openai-completions",
                apiKey: "!echo fakekey", models: [{ id: SPLASH_ID }] },
      Strata: { baseUrl: `http://127.0.0.1:${p2}/v1`, api: "openai-completions",
                apiKey: "!echo fakekey", models: [{ id: STRATA_ID }] },
      // The remote arm: same family, another box. The census measures this box.
      Splash2: { baseUrl: "http://10.0.0.9:8100/v1", api: "openai-completions",
                 apiKey: "!echo remotekey", models: [{ id: SPLASH_ID }] },
    },
  }));
  enginesFile = join(root, "engines.json");
  writeFileSync(enginesFile, JSON.stringify({
    engines: {
      Splash: { family: "splash", tier: 3 },
      Strata: { family: "strata", tier: 1 },
      Splash2: { family: "splash", tier: 0 },
    },
  }));
  resultsFile = join(root, "results.tsv");
  callsFile = join(root, "calls.txt");
});

function chmod755(path) {
  // spawnSync of a script needs the bit; chmod keeps the fixture honest about it.
  const r = spawnSync("/bin/chmod", ["755", path]);
  assert.equal(r.status, 0, `chmod failed: ${r.stderr}`);
}

after(() => {
  for (const s of servers) s.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  for (const f of ["results.tsv", "calls.txt"]) rmSync(join(root, f), { force: true });
  for (const name of ["splash", "strata"]) {
    const port = name === "splash" ? p1 : p2;
    rmSync(join(state, String(port)), { force: true });
    rmSync(join(state, `cache-${port}`), { force: true });
    rmSync(join(state, `cache-${port}.saved`), { force: true });
  }
});

/** ASYNC on purpose: the fake engine lives in this process, and spawnSync would park
 *  the event loop that answers it — the census would wait on a server its own test had
 *  frozen, and every family would read "up never ready". */
function census(args, extra = {}) {
  return new Promise((done, fail) => {
    const child = spawn("bash", [CENSUS, ...args], { env: censusEnv(extra) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const kill = setTimeout(() => child.kill("SIGKILL"), 120000);
    child.on("error", fail);
    child.on("close", (status) => {
      clearTimeout(kill);
      done({ status, stdout, stderr });
    });
  });
}

function censusEnv(extra) {
  return {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      CTL: bin,
      PIBAR_MODELS_JSON: modelsFile,
      PIBAR_ENGINES_JSON: enginesFile,
      RESULTS: resultsFile,
      FAKE_STATE: state,
      FAKE_CALLS: callsFile,
      POLL_S: "0.05",
      SETTLE_S: "0.05",
      READY_S: "30",
      WARM_TOKENS: "64",
    ...extra,
  };
}
const out = (r) => `${r.stdout || ""}${r.stderr || ""}`;
const rows = () =>
  readFileSync(resultsFile, "utf8").trim().split("\n").filter(Boolean).map((line) => {
    const [date, family, phase, metric, value, unit, ...note] = line.split("\t");
    return { date, family, phase, metric, value, unit, note: note.join("\t") };
  });
const find = (family, metric) => rows().find((r) => r.family === family && r.metric === metric);
/** One row of a fixture's OWN results file — a rung case must not read the shared one. */
const rowIn = (file, family, metric) =>
  text(file).trim().split("\n").filter(Boolean).map((l) => l.split("\t"))
    .filter((c) => c[1] === family && c[3] === metric)
    .map((c) => ({ value: c[4], unit: c[5], note: c.slice(6).join("\t") }))[0];
const calls = () => (existsSync(callsFile) ? readFileSync(callsFile, "utf8") : "");

test("the dry run names every verb and every port, and touches none", async () => {
  const r = await census([]);
  assert.equal(r.status, 0, out(r));
  const o = out(r);
  // Every verb, with the weights that would ride on it and the port it would land on.
  assert.match(o, new RegExp(`would run: MODEL=\\S+ .*splash-ctl" up ${p1}`));
  assert.match(o, new RegExp(`would run: .*splash-ctl" stop ${p1}`));
  assert.match(o, new RegExp(`STRATA_MODEL=alpha .*strata-ctl" up ${p2}`));
  assert.match(o, new RegExp(`port it would touch: 127.0.0.1:${p1} — GET /v1/models`));
  assert.match(o, new RegExp(`port it would touch: 127.0.0.1:${p2}`));
  // And nothing ran: no switch verb shelled, no row written, no table left behind. (A
  // read-only ctl call — install-dir — is not a verb and is not refused.)
  assert.doesNotMatch(calls(), / (up|restart|stop) /, "a dry run shelled a switch verb");
  assert.ok(!existsSync(resultsFile), "a dry run wrote results.tsv");
  assert.match(o, /rows written this run: 0/);
  // R1-F2: the tally must not count what it only WOULD measure — a line saying
  // "measured 3" above a table of "unmeasured" is a message that lies by default.
  assert.match(o, /would measure \d+, would refuse \d+, would fail \d+/);
  assert.doesNotMatch(o, /^ {2}measured \d+, refused/m, "a dry run tallied families as measured");
  // R1-F3: it stopped nothing, so it must not claim an empty box or ask for a bring-up.
  assert.match(o, /Nothing was stopped and nothing was started/);
  assert.doesNotMatch(o, /The census leaves the box with NO engine/);
  // The remote arm is answered, not measured.
  assert.match(o, /Splash2\) is a remote arm/);
  assert.match(o, /refused: remote arm/);
});

test("--check reads the box, writes nothing, and does not claim it emptied it", async () => {
  // R1-F5: the read-only mode had no case at all. Its whole promise is that a GET is not
  // a verb — and R1-F3: that it never tells the operator to bring an engine back it did
  // not stop.
  const r = await census(["--check"],
    { FAKE_RESIDENT: String(p1), FAKE_PS: "/sbin/splash serve --port 8100" });
  assert.equal(r.status, 0, out(r));
  const o = out(r);
  assert.match(o, /residency gate: REFUSED/);
  assert.match(o, new RegExp(`:${p1} answers`));
  assert.doesNotMatch(calls(), / (up|restart|stop) /, "--check shelled a switch verb");
  assert.ok(!existsSync(resultsFile), "--check wrote rows");
  assert.match(o, /Nothing was stopped and nothing was started/);
  assert.doesNotMatch(o, /The census leaves the box with NO engine/);
});

/** A one-family fixture on the rung engine (p3): its ctl serves `two-a`, and the case
 *  decides whether the server lists a second id and whether that id's load fails. */
function rungFixture(name) {
  return fixtureEnv(name, {
    providers: { Two: { baseUrl: `http://127.0.0.1:${p3}/v1`, apiKey: "!echo fakekey",
                        models: [{ id: "two-a" }] } },
    engines: { Two: { family: "twofam", tier: 1 } },
    ctls: { "twofam-ctl": `case "$1" in
  up)   printf '%s' two-a > "$FAKE_STATE/$2" ;;
  stop) : > "$FAKE_STATE/$2"; rm -f "$FAKE_STATE/cache-$2" ;;
esac
exit 0` },
  });
}

test("the dynamic rung is timed when the server lists two ids, and its verdict follows its own numbers", async () => {
  // The beats/loses path had no case at all (R1-F5), which is how R1-F1 slipped through.
  writeFileSync(join(state, `ids-${p3}`), "two-b\n");
  try {
    const env = rungFixture("rung-ok");
    const r = await census(["--go"], env);
    assert.equal(r.status, 0, out(r));
    const ip = rowIn(env.RESULTS, "twofam", "inproc_s");
    const rung = rowIn(env.RESULTS, "twofam", "dynamic_rung");
    const sw = rowIn(env.RESULTS, "twofam", "switch_s");
    assert.ok(ip, `no inproc_s row.\n${out(r)}`);
    assert.match(ip.value, /^\d+(\.\d+)?$/, `the rung was not timed: ${ip.value}`);
    assert.match(rung.value, /^(beats|loses)$/, `no verdict: ${rung.value}`);
    const expect = Number(ip.value) < Number(sw.value) ? "beats" : "loses";
    assert.equal(rung.value, expect,
      `the verdict does not follow its own two numbers: inproc ${ip.value} vs restart ${sw.value}`);
  } finally {
    rmSync(join(state, `ids-${p3}`), { force: true });
  }
});

test("a failed in-process switch is n-a: a switch that never happened never 'beats' the restart", async () => {
  // R1-F1, the major. The to2 request fails (the second model's load does not complete)
  // and the back direction is fast. max() over the two used to take the fast one and
  // print `beats` — a win for a switch that never happened, in the row SU6e carries into
  // docs/engines.md. A failed request has no seconds, so there is no verdict to compute.
  writeFileSync(join(state, `ids-${p3}`), "two-b\n");
  writeFileSync(join(state, `fail-${p3}`), "two-b\n");
  try {
    const env = rungFixture("rung-fail");
    const r = await census(["--go"], env);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /in-process switch: FAILED/);
    assert.equal(rowIn(env.RESULTS, "twofam", "inproc_s").value, "n-a");
    assert.equal(rowIn(env.RESULTS, "twofam", "dynamic_rung").value, "n-a");
    // The lie this pins, in any row of the file the ladder reads.
    assert.doesNotMatch(text(env.RESULTS), /beats/, "a failed switch was reported as a win");
    // The failure is the rung's, not the family's: the switch cost is still measured.
    assert.match(rowIn(env.RESULTS, "twofam", "switch_s").value, /^\d+(\.\d+)?$/);
    assert.match(rowIn(env.RESULTS, "twofam", "served_id").value, /^same$/);
  } finally {
    rmSync(join(state, `ids-${p3}`), { force: true });
    rmSync(join(state, `fail-${p3}`), { force: true });
  }
});

test("a failed warm ask is not a 0-second warm: the survival arms answer unknown, not lost", async () => {
  // The sibling of R1-F1 at the same root: the served id's own ask fails, so the prefix
  // was never served. `lost` would blame the switch for a cache that was never written.
  writeFileSync(join(state, `fail-${p3}`), "two-a\n");
  try {
    const env = rungFixture("warm-fail");
    const r = await census(["--go"], env);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /warm: FAILED/);
    assert.equal(rowIn(env.RESULTS, "twofam", "warm_s").value, "failed");
    assert.equal(rowIn(env.RESULTS, "twofam", "cache_survives").value, "unknown");
    assert.equal(rowIn(env.RESULTS, "twofam", "resume_survives").value, "unknown");
    assert.doesNotMatch(text(env.RESULTS), /\tsurvives\t/, "a cache that was never written was reported as surviving");
  } finally {
    rmSync(join(state, `fail-${p3}`), { force: true });
  }
});

test("--go refuses while an engine port answers, and names the port", async () => {
  const r = await census(["--go"], { FAKE_RESIDENT: String(p1), FAKE_PS: "/sbin/splash serve --port 8100" });
  assert.equal(r.status, 3, out(r));
  const o = out(r);
  assert.match(o, /residency gate: REFUSED/);
  assert.match(o, new RegExp(`:${p1} answers \\(splash, pid \\d+\\)`));
  // The line names the process as well as the port: a family with no ctl has no ctl to
  // ask, so the operator needs the pid to stop it at all.
  assert.match(o, /or: kill \d+/);
  // The refusal is the whole point: nothing was stopped and nothing was measured.
  assert.doesNotMatch(calls(), / (up|restart|stop) /, "the refused run shelled a switch verb");
  assert.ok(!existsSync(resultsFile), "the refused run wrote rows");
  assert.match(o, /Nothing was stopped and no row was written/);
});

test("a --go run over empty ports emits one measured line per family", async () => {
  const r = await census(["--go"]);
  assert.equal(r.status, 0, out(r));
  const all = rows();
  const line = (family) => find(family, "switch_s");
  assert.deepEqual(all.filter((x) => x.metric === "switch_s").map((x) => x.family).sort(),
    ["splash", "strata"], `one measured switch_s line per family, and no more.\n${out(r)}`);
  for (const family of ["splash", "strata"]) {
    const sw = line(family);
    assert.match(sw.value, /^\d+(\.\d+)?$/, `${family}: switch_s is not a number`);
    assert.equal(sw.phase, "SU6a");
    // the parts the sum is made of, each its own row
    for (const m of ["stop_s", "ram_settle_s", "up_s", "first_up_s", "warm_s", "served_id"]) {
      assert.ok(find(family, m), `${family}: no ${m} row`);
    }
    assert.equal(find(family, "served_id").value, "same");
    // one id listed: there is nothing to switch to, so the rung says n-a rather than 0
    assert.equal(find(family, "inproc_s").value, "n-a");
    assert.equal(find(family, "dynamic_rung").value, "n-a");
  }
  // Both directions of the survives column, or the column measures nothing.
  assert.equal(find("splash", "cache_survives").value, "lost");
  assert.equal(find("splash", "resume_survives").value, "lost");
  assert.equal(find("strata", "cache_survives").value, "survives");
  assert.equal(find("strata", "resume_survives").value, "survives");
  // The remote arm wrote no row: this box only.
  assert.ok(!all.some((x) => x.family.toLowerCase().includes("2")), "a remote arm was measured");
  // MODEL reached the ctl on every up — the trap measure.sh's header names.
  assert.match(calls(), new RegExp(`splash-ctl up ${p1} MODEL=${SPLASH_ID.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} `));
  assert.match(calls(), /strata-ctl up \d+ MODEL= STRATA=alpha/);
  // The box is left empty: the last verb of the run is a stop, per family.
  assert.equal(find("splash", "final_stop_s").unit, "s");
  assert.equal(find("strata", "final_stop_s").unit, "s");
  // The engines.md lines carry the numbers, not placeholders.
  assert.match(out(r), new RegExp(`\\| splash \\| 3 \\| ctl \\| \\d+(\\.\\d+)?s \\(`));
  assert.match(out(r), /\| strata \| 1 \| ctl \| \d+(\.\d+)?s \(/);
});

test("a family with no shim is a refusal naming the verbs, not a zero", async () => {
  // The census shells the twin in $CTL; with no twin there the family cannot be
  // switched at all, and "0 s" would be a lie in the file every session reads.
  const empty = join(root, "no-ctl");
  mkdirSync(empty, { recursive: true });
  writeFileSync(join(empty, "lsof"), readFileSync(join(bin, "lsof")));
  writeFileSync(join(empty, "ps"), readFileSync(join(bin, "ps")));
  writeFileSync(join(empty, "vm_stat"), readFileSync(join(bin, "vm_stat")));
  for (const f of ["lsof", "ps", "vm_stat"]) chmod755(join(empty, f));
  const r = await census(["--go"], { CTL: empty, PATH: `${empty}:${process.env.PATH}` });
  assert.equal(r.status, 0, out(r));
  const o = out(r);
  assert.match(o, /refused: the verbs it cannot shell — up, stop, restart/);
  assert.match(o, /refused: no shim/);
  assert.ok(!existsSync(resultsFile), "a family that cannot be switched wrote a measured row");
});

/** A one-family fixture of the author's own: its own bin, declarations, results and
 *  call log, so a case about a refusal cannot disturb the measured case. */
function fixtureEnv(name, { providers, engines, ctls = {} }) {
  const dir = join(root, name);
  const b = join(dir, "bin");
  mkdirSync(b, { recursive: true });
  for (const f of ["lsof", "ps", "vm_stat"]) {
    writeFileSync(join(b, f), readFileSync(join(bin, f)));
    chmod755(join(b, f));
  }
  for (const [ctl, body] of Object.entries(ctls)) {
    writeFileSync(join(b, ctl), `#!/bin/sh\nprintf '%s %s\\n' "$0" "$*" >> "\${FAKE_CALLS:-/dev/null}"\n${body}\n`);
    chmod755(join(b, ctl));
  }
  const m = join(dir, "models.json");
  const e = join(dir, "engines.json");
  writeFileSync(m, JSON.stringify({ providers }));
  writeFileSync(e, JSON.stringify({ engines }));
  return {
    CTL: b,
    PATH: `${b}:${process.env.PATH}`,
    PIBAR_MODELS_JSON: m,
    PIBAR_ENGINES_JSON: e,
    RESULTS: join(dir, "results.tsv"),
    FAKE_CALLS: join(dir, "calls.txt"),
    FAKE_STATE: state,
  };
}
// A refusal that shells nothing leaves no call log behind, so "no calls" is read as the
// empty string rather than as an ENOENT the case has to dodge.
const text = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const readRows = text;

test("weights that are not named refuse the family: an empty MODEL is the ctl's own list", async () => {
  const env = fixtureEnv("unnamed", {
    providers: { NoName: { baseUrl: `http://127.0.0.1:${p1}/v1`, apiKey: "!echo fakekey", models: [] } },
    engines: { NoName: { family: "noname", tier: 1 } },
    ctls: { "noname-ctl": "exit 0" },
  });
  const r = await census(["--go"], env);
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /refused: weights not named/);
  // The census never asked the ctl to start an engine it could not name.
  assert.doesNotMatch(text(env.FAKE_CALLS), / up /);
  assert.equal(readRows(env.RESULTS), "");
});

test("no credential refuses the family instead of waiting READY_S for a read it cannot make", async () => {
  const env = fixtureEnv("nokey", {
    providers: { NoKey: { baseUrl: `http://127.0.0.1:${p1}/v1`, apiKey: "!false", models: [{ id: "x" }] } },
    engines: { NoKey: { family: "nokey", tier: 1 } },
    ctls: { "nokey-ctl": "exit 0" },
  });
  const t0 = Date.now();
  const r = await census(["--go"], env);
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /refused: no credential/);
  assert.doesNotMatch(text(env.FAKE_CALLS), / (up|stop) /);
  assert.ok(Date.now() - t0 < 5000, "it waited for a readiness read the missing key made impossible");
});

test("an engine that never comes back is a FAILED run, not a zero exit", async () => {
  // The census stopped nothing and started something that never served. It must say so
  // in its exit code, clean the box with the stop it owes, and put the failure in the
  // table instead of a row of zeros.
  const env = fixtureEnv("dead", {
    providers: { Dead: { baseUrl: `http://127.0.0.1:${p1}/v1`, apiKey: "!echo fakekey", models: [{ id: "dead-id" }] } },
    engines: { Dead: { family: "dead", tier: 1 } },
    ctls: { "dead-ctl": "exit 0" }, // records the verb, serves nothing
  });
  const r = await census(["--go", "--results", env.RESULTS], { ...env, READY_S: "2", POLL_S: "0.05" });
  assert.equal(r.status, 4, out(r));
  assert.match(out(r), /NEVER READY/);
  assert.match(out(r), /up never ready/);
  assert.match(out(r), /the run is INCOMPLETE/);
  assert.match(readRows(env.RESULTS), /dead\tSU6a\tup_failed_s/);
  // The cleanup stop ran: the box is left empty for whatever comes next.
  assert.match(text(env.FAKE_CALLS), / stop /);
});
