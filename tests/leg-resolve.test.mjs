/**
 * A leg's triple comes from the DECLARATION, not from the word `Splash`.
 *
 * `lib/leg.py` is the first place pibar reads pi's `models.json`. Two claims hold
 * this up and each has its own cases:
 *
 *   * EVERY declared provider resolves to its OWN triple and its OWN key command,
 *     so "which provider is this leg" is answerable for the five this box declares
 *     and not just for the one whose `*-ctl` the conductor used to hardcode;
 *   * the DEFAULT leg — the one `bin/pibar` still runs — resolves to exactly what
 *     the session's own declaration — `$PI_PROVIDER` / `$PI_MODEL` — says today. That is the regression clause:
 *     a resolver that disagreed with the shell's own defaults would move the swap
 *     through a read-only-looking commit.
 *
 * Refusals are cases of their own because the roadmap names them: `no file`,
 * `no provider`, `no baseUrl`, `key refused`, `resolver missing` are five answers,
 * and collapsing any two of them is the refusal-collapse shape ("refused" read as
 * "nobody home"), which is a bug this file exists to avoid rather than inherit.
 *
 * The box's own `~/.pi/agent/models.json` is read for the five-provider claim —
 * that claim is ABOUT this box, and a fixture that restated it would pass here and
 * mean nothing on the next machine. Every other case brings its own file, so a
 * hand-edit to the box's declarations cannot fail a case that is not about them.
 * MTPLX gets no case of its own: it is this box's spare engine — absent from the
 * declaration, refused by name at the ask — and the one thing this file has to
 * say about it falls out of the generic "no two providers share a key command"
 * check.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const LEG = join(REPO, "lib", "leg.py");
const BIN = join(REPO, "bin", "pibar");
const FAKE_BIN = join(REPO, "tests", "fake-bin");
const FIXTURE_MODELS = join(REPO, "tests", "fixtures", "models.json");
const PY = process.env.PY || "python3";
const HOME = process.env.HOME ?? "";
const BOX_MODELS = join(HOME, ".pi", "agent", "models.json");

// The verdicts, as codes, mirroring lib/leg.py's table. A verdict that changes code
// is a contract change and fails a case here by name, not by a number in a log.
const NO_FILE = 3;
const NO_PROVIDER = 4;
const NO_BASEURL = 5;
const NO_MODEL = 6;
const KEY_REFUSED = 7;
const NO_RESOLVER = 8;
const KEY_TIMEOUT = 9;

const root = mkdtempSync(join(tmpdir(), "pibar-leg-"));
after(() => rmSync(root, { recursive: true, force: true }));

// The env a bare call gets: HOME for the default path, and NEITHER seam — an empty
// `PIBAR_MODELS_JSON` is its own value, and a resolver that fell back through `or`
// would read the box's file from a case that meant its fixture.
const bare = (over = {}) => {
  const e = { ...process.env, PATH: `/bin:/usr/bin:/usr/sbin:/sbin`, HOME };
  delete e.PIBAR_MODELS_JSON;
  delete e.PI_CODING_AGENT_DIR;
  delete e.PIBAR_ENGINES_JSON;
  return { ...e, ...over };
};

const leg = (args, env = {}) => spawnSync(PY, [LEG, ...args], { encoding: "utf8", env: bare(env) });

// `k=v` lines, parsed. The format IS the interface: a shell reads it with `cut`, a
// test reads it here, and neither has to know the file's shape.
const parsed = (stdout) => {
  const out = {};
  for (const line of stdout.trim().split("\n").filter(Boolean)) {
    const i = line.indexOf("=");
    assert.ok(i > 0, `resolve printed a line that is not k=v: ${line}`);
    out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
};

const resolveLeg = (provider, { file, model } = {}) => {
  const args = ["resolve", "--provider", provider];
  if (model) args.push("--model", model);
  if (file) args.push("--file", file);
  const r = leg(args);
  assert.equal(r.status, 0, `resolve ${provider} failed: exit ${r.status} ${r.stderr}`);
  return parsed(r.stdout);
};

let n = 0;
// A declaration file of the caller's own, in a directory of its own. `providers` is
// the object models.json holds, verbatim, so a case can declare a provider with no
// `baseUrl` or a literal key without editing a shared fixture.
const declare = (providers) => {
  const dir = join(root, `f${(n += 1)}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "models.json");
  writeFileSync(file, JSON.stringify({ providers }, null, 2));
  return file;
};

// A key command that answers with a known value and LEAVES EVIDENCE it ran: the
// argv it got, so a case can pin that the DECLARATION was executed and not some
// command the resolver invented on the way.
const keyMaker = (dir, name, prints) => {
  const path = join(dir, name);
  const calls = join(dir, `${name}.calls`);
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${calls}"\nprintf '%s\\n' '${prints}'\n`);
  chmodSync(path, 0o755);
  return { path, calls };
};

// ---------------------------------------------------------------- the box's declared set

const boxDeclared = (() => {
  try {
    return JSON.parse(readFileSync(BOX_MODELS, "utf8")).providers ?? {};
  } catch {
    return null;
  }
})();

const BOX_PROVIDERS = ["Splash", "OMLX", "MTPLX", "MlxVlm", "Kapitsa", "Strata"];

test("the box's six providers each resolve their own triple and key command", {
  skip: boxDeclared ? false : `no models.json at ${BOX_MODELS} to resolve`,
}, () => {
  for (const name of BOX_PROVIDERS) {
    assert.ok(boxDeclared[name], `${name} is not declared in ${BOX_MODELS} — the box changed`);
  }
  const declared = Object.keys(boxDeclared);
  assert.deepEqual(leg(["providers"]).stdout.trim().split("\n"), [...declared].sort(),
    "leg.py providers does not list what the file declares");

  const triples = {};
  for (const name of declared) {
    const row = boxDeclared[name];
    const got = resolveLeg(name);
    const [host, port] = splitBase(row.baseUrl);
    assert.equal(got.provider, name, `${name}: resolve renamed the provider`);
    assert.equal(got.host, host, `${name}: host is not the baseUrl's host`);
    assert.equal(got.port, port, `${name}: port is not the baseUrl's port`);
    assert.equal(got.model, row.models[0].id, `${name}: model is not the declared row`);
    assert.equal(got.api, row.api, `${name}: api is not the declared api`);
    assert.equal(got.key_cmd, row.apiKey.replace(/^!/, ""),
      `${name}: key_cmd is not the declared apiKey command`);
    assert.ok(!got.key_cmd.startsWith("!"), `${name}: key_cmd kept the ! marker`);
    triples[name] = got;
  }

  // The discriminating claim: what every provider DOES own is its key command.
  // Two providers sharing one command string would mean the resolver handed one
  // leg another's credential.
  const byCmd = {};
  for (const [name, got] of Object.entries(triples)) {
    (byCmd[got.key_cmd] ??= []).push(name);
  }
  for (const [cmd, names] of Object.entries(byCmd)) {
    assert.equal(names.length, 1, `${names.join(" and ")} resolved the SAME key command: ${cmd}`);
  }
});

// `http://localhost:8100/v1` -> [`localhost`, `8100`], by hand and on purpose: the
// test that pins a resolver's host parsing must not lean on the same parser.
function splitBase(base) {
  const rest = base.split("://", 2)[1] ?? "";
  const netloc = rest.split("/")[0];
  const i = netloc.lastIndexOf(":");
  return i === -1 ? [netloc, ""] : [netloc.slice(0, i), netloc.slice(i + 1)];
}

// ---------------------------------------------------------------- the default leg

// The defaults `pibar help` prints ARE `bin/pibar`'s defaults — it prints them from
// the same lines that set them — so this is today's shell, read from the shell.
// A declaration to pin against. The suite may run outside a declaring session — a
// bare CI shell, a cron, a fresh checkout — and the test's claim is about the printed
// line, not the session that happened to run it. No ambient coupling: both values are
// pinned explicitly, and the printed lines must carry exactly them.
const HELP_PROVIDER = "Splash";
const HELP_MODEL = "unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_XL";

const pibarHelp = () => {
  const r = spawnSync(BIN, ["help"], {
    encoding: "utf8",
    env: { ...process.env, PATH: "/bin:/usr/bin:/usr/sbin:/sbin", HOME,
           PI_PROVIDER: HELP_PROVIDER, PI_MODEL: HELP_MODEL },
  });
  assert.equal(r.status, 0, `pibar help: exit ${r.status} ${r.stderr}`);
  return r.stdout;
};

const seamDefault = (name, help = pibarHelp()) => {
  // `PI_PROVIDER=… PI_MODEL=…` is ONE printed line,
  // so the seam is found anywhere on a line and its value runs to the next space.
  const m = help.match(new RegExp(`${name}=(\\S+)`));
  assert.ok(m, `pibar help printed no ${name} default:\n${help}`);
  return m[1];
};

test("REGRESSION: the default leg is the SM session's own declaration, not a box default", () => {
  // NO skip clause, and that is on purpose: on a box with no models.json the default
  // leg resolves NOTHING, so the claim this case states is FALSE there and the case
  // must fail. The five-provider case above skips because its claim is about five named
  // providers — a box fact, not a conductor fact.
  const help = pibarHelp();
  const provider = seamDefault("PI_PROVIDER", help);
  const port = seamDefault("PIBAR_PORT", help);
  const emModel = seamDefault("PI_MODEL", help);
  assert.equal(provider, HELP_PROVIDER,
    "pibar help prints the session's own provider — the printed line is the session, not a literal");
  assert.equal(emModel, HELP_MODEL,
    "pibar help prints the session's own EM model — the printed line is the session, not a literal");

  // This is the session's default file on the session's provider: exactly the leg
  // `pibar ask` runs with nothing in the environment. The model is the SESSION's
  // declaration, not leg.py's first row — `ask` refuses an EM the port does not
  // serve, it does not re-derive one.
  const got = resolveLeg(provider);
  assert.equal(got.provider, provider, "the session's default leg resolved a different provider");
  assert.equal(got.port, port, "the session's default leg's port is not $PORT");
  // The HOST is not asserted: `pibar` still connects on `$HOST` (127.0.0.1) while the
  // declaration says `localhost`, and the resolver move touches the key seam only. The next seam map
  // row moves host/port; until then a socket that resolves either is the same engine.
});

test("the shell's default file and the resolver's default file are one resolution", () => {
  // Two defaults, two ways to rot: `port_check` passes `--file "$MODELS_JSON"`, so the
  // shell's value wins in production and leg.py's own is the fallback for a direct
  // call. Both resolve `$PI_CODING_AGENT_DIR/models.json`, and `pibar help` prints the
  // one it actually passes.
  const dir = join(root, "agentdir");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "models.json");
  writeFileSync(file, JSON.stringify({
    providers: { Splash: { baseUrl: "http://localhost:8100/v1", apiKey: "!true", models: [{ id: "m" }] } },
  }));

  const viaEnv = leg(["providers"], { PI_CODING_AGENT_DIR: dir });
  assert.equal(viaEnv.status, 0, `the agent-dir default did not resolve: ${viaEnv.stderr}`);
  assert.equal(viaEnv.stdout.trim(), "Splash");

  const help = spawnSync(BIN, ["help"], {
    encoding: "utf8",
    env: { PATH: "/bin:/usr/bin:/usr/sbin:/sbin", HOME, PI_CODING_AGENT_DIR: dir },
  });
  assert.equal(help.status, 0, `pibar help: exit ${help.status} ${help.stderr}`);
  assert.equal(seamDefault("PIBAR_MODELS_JSON", help.stdout), file,
    "pibar help prints a default file leg.py does not read");

  // And the seam wins over both, which is how the suite stays off the operator's
  // file — and the seam is a FILE in both readers: the shell passes it to `--file`
  // verbatim and `models_path()` returns it verbatim, so there is no directory-valued
  // seam for the two to disagree about.
  const seam = declare({ Splash: { baseUrl: "http://localhost:9999/v1", apiKey: "!true", models: [{ id: "s" }] } });
  const viaSeam = leg(["resolve", "--provider", "Splash"], {
    PIBAR_MODELS_JSON: seam, PI_CODING_AGENT_DIR: dir,
  });
  assert.equal(viaSeam.status, 0, viaSeam.stderr);
  assert.equal(parsed(viaSeam.stdout).port, "9999", "PIBAR_MODELS_JSON did not win");
  const seamHelp = spawnSync(BIN, ["help"], {
    encoding: "utf8",
    env: { PATH: "/bin:/usr/bin:/usr/sbin:/sbin", HOME, PIBAR_MODELS_JSON: seam },
  });
  assert.equal(seamDefault("PIBAR_MODELS_JSON", seamHelp.stdout), seam,
    "the shell and the resolver read the seam differently");
  // And a DIRECTORY in the seam is a file path that is not there, in both readers: the
  // shell hands it to `--file` verbatim and `models_path()` returns it verbatim. A
  // resolver that quietly appended `models.json` would read a different file than the
  // `pibar help` line above names, and the two defaults would drift by behaviour.
  const asDir = leg(["resolve", "--provider", "Splash"], { PIBAR_MODELS_JSON: dir });
  assert.equal(asDir.status, NO_FILE,
    "a directory-valued seam resolved: the resolver appended a filename the shell never passed");
  assert.ok(asDir.stderr.includes(dir), `the verdict does not name the seam as given: ${asDir.stderr}`);

  // And a leading `~` is ONE path, not two. A shell does NOT expand a `~` inside a
  // variable assignment, so `bin/pibar` hands the resolver the raw `~/models.json` and
  // the resolver expands it — for the passed `--file` and for its own default alike.
  // Expand only the default and one seam value becomes two paths: the conductor refuses
  // every key with `no-file` while a direct call works, and the shape of that bug is a
  // file that is plainly there and cannot be read.
  const tildeHome = join(root, "tilde-home");
  mkdirSync(tildeHome, { recursive: true });
  writeFileSync(join(tildeHome, "models.json"), JSON.stringify({
    providers: { Splash: { baseUrl: "http://localhost:7777/v1", apiKey: "!true", models: [{ id: "t" }] } },
  }));
  const tildeSeam = leg(["resolve", "--provider", "Splash"],
    { HOME: tildeHome, PIBAR_MODELS_JSON: "~/models.json" });
  assert.equal(tildeSeam.status, 0, `a ~-valued seam did not resolve: ${tildeSeam.stderr}`);
  assert.equal(parsed(tildeSeam.stdout).port, "7777");
  const tildeFile = leg(["resolve", "--provider", "Splash", "--file", "~/models.json"],
    { HOME: tildeHome });
  assert.equal(tildeFile.status, 0, `a ~-valued --file did not resolve: ${tildeFile.stderr}`);
  assert.equal(parsed(tildeFile.stdout).port, "7777",
    "`--file` and the seam resolved two different paths for one value");
});

// ---------------------------------------------------------------- the host, verbatim

test("localhost and 127.0.0.1 are different answers, and both come back verbatim", () => {
  const file = declare({
    Local: { baseUrl: "http://localhost:8000/v1", apiKey: "!true", models: [{ id: "a" }] },
    Loop: { baseUrl: "http://127.0.0.1:8000/v1", apiKey: "!true", models: [{ id: "b" }] },
    Odd: { baseUrl: "http://LocalHost:8000/v1", apiKey: "!true", models: [{ id: "c" }] },
    Six: { baseUrl: "http://[::1]:8080/v1", apiKey: "!true", models: [{ id: "d" }] },
    Remote: { baseUrl: "https://box.example:8100/v1/chat", apiKey: "!true", models: [{ id: "e" }] },
  });
  assert.equal(resolveLeg("Local", { file }).host, "localhost");
  assert.equal(resolveLeg("Loop", { file }).host, "127.0.0.1");
  assert.equal(resolveLeg("Local", { file }).port, resolveLeg("Loop", { file }).port,
    "two spellings of one port resolved apart — they are the SAME triple but for the host");
  // One socket, two strings: a cache namespace, a CORS check and a log line all read
  // the spelling, so the resolver may not normalise it (and `urlsplit().hostname` does).
  assert.equal(resolveLeg("Odd", { file }).host, "LocalHost", "the host was lowercased");
  assert.equal(resolveLeg("Six", { file }).host, "[::1]", "an IPv6 host lost its brackets");
  assert.equal(resolveLeg("Six", { file }).port, "8080");
  // A path after the host is not part of the host.
  assert.equal(resolveLeg("Remote", { file }).host, "box.example");
  assert.equal(resolveLeg("Remote", { file }).port, "8100");
  // And a URL with NO port is still a leg: the scheme's own port, not a refusal and
  // not a silent 80 on an https endpoint.
  const noPort = declare({
    Secure: { baseUrl: "https://box.example/v1", apiKey: "!true", models: [{ id: "a" }] },
    Plain: { baseUrl: "http://127.0.0.1/v1", apiKey: "!true", models: [{ id: "b" }] },
  });
  assert.equal(resolveLeg("Secure", { file: noPort }).port, "443");
  assert.equal(resolveLeg("Plain", { file: noPort }).port, "80");
});

// ---------------------------------------------------------------- the key command

test("key runs the provider's OWN command, and each provider's is its own", () => {
  const dir = join(root, "keys");
  mkdirSync(dir, { recursive: true });
  const a = keyMaker(dir, "ctl-a", "key-for-a");
  const b = keyMaker(dir, "ctl-b", "key-for-b");
  const file = join(dir, "models.json");
  writeFileSync(file, JSON.stringify({
    providers: {
      A: { baseUrl: "http://localhost:8100/v1", api: "openai-completions",
           apiKey: `!${a.path} key --show 8100`, models: [{ id: "ma" }] },
      B: { baseUrl: "http://127.0.0.1:8000/v1", api: "openai-completions",
           apiKey: `!${b.path} key --show 8000`, models: [{ id: "mb" }] },
    },
  }, null, 2));

  for (const [provider, maker, key] of [["A", a, "key-for-a"], ["B", b, "key-for-b"]]) {
    const r = leg(["key", "--provider", provider, "--file", file]);
    assert.equal(r.status, 0, `key ${provider}: exit ${r.status} ${r.stderr}`);
    assert.equal(r.stdout.trim(), key, `key ${provider} returned the wrong key`);
    // The declaration ran, arguments and all — the resolver did not rebuild the
    // command from the port it parsed (`m2-8100` is a label, not a number).
    assert.equal(readFileSync(maker.calls, "utf8").trim(), "key --show " + (provider === "A" ? "8100" : "8000"));
  }
  assert.notEqual(leg(["key", "--provider", "A", "--file", file]).stdout,
    leg(["key", "--provider", "B", "--file", file]).stdout,
    "two providers got one key: the leg would authenticate with another's credential");
});

test("the key command is run by a shell, so `$HOME` in the declaration expands", () => {
  // pi hands the `!command` to /bin/sh on every request (engine-key's own header says
  // the `$HOME` is expanded by THAT shell), and every declaration on this box is
  // written that way. A resolver that split argv would authenticate with the literal
  // string `$HOME/.local/bin/splash-ctl` and report a live engine as unreachable.
  const dir = join(root, "home-expansion");
  mkdirSync(join(dir, ".pi-fake"), { recursive: true });
  const maker = keyMaker(dir, "ctl", "expanded");
  const file = join(dir, "models.json");
  writeFileSync(file, JSON.stringify({
    providers: { P: { baseUrl: "http://localhost:8100/v1",
                      apiKey: `!\${KEYMAKER} key --show 8100`, models: [{ id: "m" }] } },
  }));
  const r = leg(["key", "--provider", "P", "--file", file], { KEYMAKER: maker.path });
  assert.equal(r.status, 0, `the command did not run through a shell: ${r.stderr}`);
  assert.equal(r.stdout.trim(), "expanded");
});

// ---------------------------------------------------------------- the five refusals

test("no file: a missing declaration is named, and is not a missing provider", () => {
  const missing = join(root, "nothing", "models.json");
  const r = leg(["resolve", "--provider", "Splash", "--file", missing]);
  assert.equal(r.status, NO_FILE);
  assert.match(r.stderr, /no-file/);
  assert.ok(r.stderr.includes(missing), `the verdict does not name the path: ${r.stderr}`);
  assert.doesNotMatch(r.stderr, /no-provider/, "a missing file read as a missing provider");
});

test("no file: a file that is not JSON is the same verdict, with the reason", () => {
  const dir = join(root, "not-json");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "models.json");
  writeFileSync(file, "{ providers: nope,");
  const r = leg(["resolve", "--provider", "Splash", "--file", file]);
  assert.equal(r.status, NO_FILE);
  assert.match(r.stderr, /no-file/);
  assert.match(r.stderr, /not JSON/);
});

test("no provider: refused BY NAME, with the names that are declared", () => {
  const file = declare({
    Splash: { baseUrl: "http://localhost:8100/v1", apiKey: "!true", models: [{ id: "m" }] },
    OMLX: { baseUrl: "http://localhost:8000/v1", apiKey: "!true", models: [{ id: "m" }] },
  });
  for (const verb of ["resolve", "key"]) {
    const r = leg([verb, "--provider", "Splash3", "--file", file]);
    assert.equal(r.status, NO_PROVIDER, `${verb} did not refuse an undeclared provider`);
    assert.match(r.stderr, /no-provider/);
    assert.ok(r.stderr.includes("Splash3"), `${verb} refused without naming what was asked`);
    for (const declared of ["Splash", "OMLX"]) {
      assert.ok(r.stderr.includes(declared), `${verb} did not list the declared ${declared}`);
    }
    assert.equal(r.stdout, "", `${verb} printed a triple for a provider that is not declared`);
  }
  // Case is part of the name: pi looks the key up exactly, and a resolver that
  // matched case-insensitively would resolve a leg pi cannot reach.
  assert.equal(leg(["resolve", "--provider", "splash", "--file", file]).status, NO_PROVIDER);
});

test("no baseUrl: declared, but with nothing to split into host and port", () => {
  const file = declare({
    Bare: { apiKey: "!true", models: [{ id: "m" }] },
    Empty: { baseUrl: "   ", apiKey: "!true", models: [{ id: "m" }] },
    Ftp: { baseUrl: "ftp://localhost:8100/v1", apiKey: "!true", models: [{ id: "m" }] },
    NoHost: { baseUrl: "http://:8100/v1", apiKey: "!true", models: [{ id: "m" }] },
    BadPort: { baseUrl: "http://localhost:notaport/v1", apiKey: "!true", models: [{ id: "m" }] },
  });
  for (const name of ["Bare", "Empty", "Ftp", "NoHost", "BadPort"]) {
    const r = leg(["resolve", "--provider", name, "--file", file]);
    assert.equal(r.status, NO_BASEURL, `${name} did not refuse a baseUrl it cannot split`);
    assert.match(r.stderr, /no-baseUrl/);
    assert.ok(r.stderr.includes(name), `the refusal did not name ${name}`);
  }
});

test("no model: --model names a row the provider does not declare, and the ids are listed", () => {
  const file = declare({
    P: { baseUrl: "http://localhost:8100/v1", apiKey: "!true", models: [{ id: "first" }, { id: "second" }] },
    Empty: { baseUrl: "http://localhost:8100/v1", apiKey: "!true", models: [] },
  });
  // The default is the first declared row; naming a declared row picks it.
  assert.equal(resolveLeg("P", { file }).model, "first");
  assert.equal(resolveLeg("P", { file, model: "second" }).model, "second");
  const r = leg(["resolve", "--provider", "P", "--model", "third", "--file", file]);
  assert.equal(r.status, NO_MODEL);
  assert.match(r.stderr, /no-model/);
  assert.ok(r.stderr.includes("third") && r.stderr.includes("first") && r.stderr.includes("second"),
    `the refusal named neither the asked id nor the declared ones: ${r.stderr}`);
  assert.equal(leg(["resolve", "--provider", "Empty", "--file", file]).status, NO_MODEL);
  // `key` refuses the same way: a leg may not authenticate for a model the provider
  // never declared, which is the boundary the record enforces.
  assert.equal(leg(["key", "--provider", "P", "--model", "third", "--file", file]).status, NO_MODEL);
});

test("key timeout: a key command that never answers is its own verdict", () => {
  // The old `splash-ctl key --show` call had NO ceiling, so a ctl that hung hung the
  // conductor inside `wait_ready`'s loop. The resolver caps the command, and the cap
  // is a verdict of its own — `key-timeout`, not `key-refused` — because "it did not
  // answer" and "it answered no" are the two answers the rule refuses to collapse.
  const dir = join(root, "timeout");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "models.json");
  writeFileSync(file, JSON.stringify({
    providers: { Slow: { baseUrl: "http://localhost:8100/v1", apiKey: "!sleep 5", models: [{ id: "m" }] } },
  }, null, 2));
  const t0 = Date.now();
  const r = leg(["key", "--provider", "Slow", "--file", file, "--timeout", "0.5"]);
  const waited = Date.now() - t0;
  assert.equal(r.status, KEY_TIMEOUT, `a hung key command was not a timeout: exit ${r.status}`);
  assert.match(r.stderr, /key-timeout/);
  assert.doesNotMatch(r.stderr, /key-refused/, "a timeout read as a refusal");
  assert.equal(r.stdout, "");
  assert.ok(waited < 3000, `the ceiling did not cut the call short: ${waited} ms`);
});

test("key refused: the provider's command said no, and its stderr is the reason", () => {
  const dir = join(root, "refused");
  mkdirSync(dir, { recursive: true });
  const loud = join(dir, "loud");
  writeFileSync(loud, "#!/bin/sh\necho \"no key file for this provider\" >&2\nexit 3\n");
  chmodSync(loud, 0o755);
  const silent = join(dir, "silent");
  writeFileSync(silent, "#!/bin/sh\nexit 0\n"); // a key command that prints NOTHING
  chmodSync(silent, 0o755);
  const leaks = join(dir, "leaks");
  writeFileSync(leaks, "#!/bin/sh\necho 'SECRET-ON-STDOUT-MUST-NOT-TRAVEL'\nexit 1\n");
  chmodSync(leaks, 0o755);
  const file = join(dir, "models.json");
  writeFileSync(file, JSON.stringify({
    providers: {
      Loud: { baseUrl: "http://localhost:8100/v1", apiKey: `!${loud}`, models: [{ id: "m" }] },
      Silent: { baseUrl: "http://localhost:8100/v1", apiKey: `!${silent}`, models: [{ id: "m" }] },
      Leaks: { baseUrl: "http://localhost:8100/v1", apiKey: `!${leaks}`, models: [{ id: "m" }] },
    },
  }, null, 2));

  const r = leg(["key", "--provider", "Loud", "--file", file]);
  assert.equal(r.status, KEY_REFUSED);
  assert.match(r.stderr, /key-refused/);
  assert.ok(r.stderr.includes("Loud"), `the refusal did not name the provider: ${r.stderr}`);
  assert.match(r.stderr, /no key file for this provider/, "the command's own reason was dropped");
  assert.match(r.stderr, /exited 3/, "the command's exit code was dropped");
  assert.equal(r.stdout, "", "a refused key printed a key anyway");

  // Exit 0 and no key is a refusal, not an empty credential: an empty bearer token
  // reads as "the engine refused us" one call later, which is the collapse this file
  // is meant to stop.
  const s = leg(["key", "--provider", "Silent", "--file", file]);
  assert.equal(s.status, KEY_REFUSED, "a key command that printed nothing was not a refusal");
  assert.match(s.stderr, /no key/);
  assert.equal(s.stdout, "");

  // And a failing command's STDOUT is where a partial key would have been: the
  // verdict quotes stderr, never stdout.
  const l = leg(["key", "--provider", "Leaks", "--file", file]);
  assert.equal(l.status, KEY_REFUSED);
  assert.ok(!l.stdout.includes("SECRET") && !l.stderr.includes("SECRET"),
    "a refused key command leaked its stdout into the verdict");
});

test("resolver missing: a provider with no `apiKey` is not a provider with an empty key", () => {
  const file = declare({
    None: { baseUrl: "http://localhost:8100/v1", models: [{ id: "m" }] },
    Blank: { baseUrl: "http://localhost:8100/v1", apiKey: "   ", models: [{ id: "m" }] },
    Bang: { baseUrl: "http://localhost:8100/v1", apiKey: "!", models: [{ id: "m" }] },
    Literal: { baseUrl: "http://localhost:8100/v1", apiKey: "hunter2-literal-secret", models: [{ id: "m" }] },
  });
  for (const name of ["None", "Blank", "Bang", "Literal"]) {
    for (const verb of ["resolve", "key"]) {
      const r = leg([verb, "--provider", name, "--file", file]);
      assert.equal(r.status, NO_RESOLVER, `${verb} ${name}: a keyless provider resolved`);
      assert.match(r.stderr, /resolver-missing/);
      assert.ok(r.stderr.includes(name), `the refusal did not name ${name}`);
      assert.equal(r.stdout, "", `${verb} ${name} printed something for a provider with no key command`);
    }
  }
  // The literal is refused rather than printed: `resolve`'s output is quoted into a
  // log line, and a key on this box is a command reference (docs/repo-split.md pins
  // zero literals in models.json), so nothing here is the one that copies a secret.
  const lit = leg(["resolve", "--provider", "Literal", "--file", file]);
  assert.ok(!lit.stdout.includes("hunter2") && !lit.stderr.includes("hunter2"),
    "the literal key was echoed into the verdict");
});

test("the verdicts are five distinct answers, not one word with five spellings", () => {
  const missing = join(root, "nothing", "models.json");
  const declared = declare({ P: { baseUrl: "http://localhost:8100/v1", apiKey: "!true", models: [{ id: "m" }] } });
  const codes = [
    leg(["resolve", "--provider", "P", "--file", missing]).status,
    leg(["resolve", "--provider", "Q", "--file", declared]).status,
    leg(["resolve", "--provider", "P", "--file", declare({ P: { apiKey: "!true", models: [{ id: "m" }] } })]).status,
    leg(["resolve", "--provider", "P", "--model", "nope", "--file", declared]).status,
    leg(["resolve", "--provider", "P", "--file", declare({ P: { baseUrl: "http://localhost:8100/v1", models: [{ id: "m" }] } })]).status,
  ];
  assert.deepEqual(codes, [NO_FILE, NO_PROVIDER, NO_BASEURL, NO_MODEL, NO_RESOLVER],
    `verdict codes collapsed into each other: ${codes.join(",")}`);
  assert.equal(new Set(codes).size, codes.length, "two verdicts share one exit code");
});

// ---------------------------------------------------------------- what did NOT move

// ------------------------------------------------------ the conductor's own key

/**
 * The shell side, end to end. `port_check` is one line deep in `bin/pibar` and every
 * case above calls the resolver directly, so the claim that actually matters in
 * production — the CONDUCTOR asks the provider's own command — gets its own rig:
 * a ctl dir whose `splash-ctl key` answers with a key nothing should send, and a
 * declaration whose `apiKey` is a different program that LEAVES EVIDENCE.
 *
 * The leg is pointed at port 1: nothing listens there, so `ask --dry-run` runs
 * pre-flight's key resolution and then refuses with 3 (no engine answers) without
 * touching an engine. The case is about which command produced the key, and it
 * stops there on purpose.
 */
const rig = (name, apiKey) => {
  const dir = join(root, name);
  const ctl = join(dir, "ctl");
  mkdirSync(ctl, { recursive: true });
  const ctlCalls = join(dir, "ctl.calls");
  const markerCalls = join(dir, "marker.calls");
  // The ENGINE binary pre-flight looks for on the job's PATH (`command -v splash`).
  writeFileSync(join(ctl, "splash"), "#!/bin/sh\nexit 0\n");
  // The ctl `bin/pibar` used to hardcode. If a key is still asked of THIS program,
  // the seam did not move and the case below fails on its evidence file.
  writeFileSync(join(ctl, "splash-ctl"),
    `#!/bin/sh\nprintf 'ctl %s\\n' "$*" >> "${ctlCalls}"\necho WRONGKEY\n`);
  // The program the DECLARATION names. One key, one argument list, both recorded.
  writeFileSync(join(ctl, "marker"),
    `#!/bin/sh\nprintf 'marker %s\\n' "$*" >> "${markerCalls}"\necho markerkey\n`);
  for (const f of ["splash", "splash-ctl", "marker"]) chmodSync(join(ctl, f), 0o755);
  const models = join(dir, "models.json");
  writeFileSync(models, JSON.stringify({
    providers: {
      Splash: { baseUrl: "http://localhost:8199/v1", api: "openai-completions",
                apiKey, models: [{ id: "em-model" }] },
    },
  }, null, 2));
  return { dir, ctl, models, ctlCalls, markerCalls };
};

const askPreview = (r, over = {}) => spawnSync(BIN, ["ask", "--dry-run"], {
  encoding: "utf8",
  env: bare({
    PATH: `${r.ctl}:/bin:/usr/bin:/usr/sbin:/sbin`,
    PIBAR_HOME: join(r.dir, "home"),
    PIBAR_CTL: r.ctl,
    PIBAR_MODELS_JSON: r.models,
    // The capabilities file the ask reads (EM1.d): the shared fixture — the rig's
    // declared provider is the fixture's own Splash row.
    PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
    PI_PROVIDER: "Splash",
    PIBAR_ED_PROVIDER: "Splash",
    PI_MODEL: "em-model",
    PIBAR_PORT: "1", // nothing listens here, and a closed port answers at once
    PIBAR_HOST: "127.0.0.1",
    ...over,
  }),
});

test("the conductor's key comes from the declaration, not from the ctl it hardcoded", () => {
  const r = rig("shell-key", "!$PIBAR_CTL/marker key --show 8100");
  const res = askPreview(r, { CALLS_CTL: r.ctlCalls, CALLS_MARKER: r.markerCalls });
  assert.equal(res.status, 3, `pre-flight should still refuse an unanswered port:\n${res.stdout}${res.stderr}`);
  const declared = existsSync(r.markerCalls) ? readFileSync(r.markerCalls, "utf8") : "";
  assert.match(declared, /key --show 8100/,
    "the provider's own apiKey command never ran — the credential read skipped the declaration");
  const hardcoded = existsSync(r.ctlCalls) ? readFileSync(r.ctlCalls, "utf8") : "";
  assert.doesNotMatch(hardcoded, /key/,
    `splash-ctl was asked for a key again — the seam did not move: ${hardcoded}`);
});

test("a leg declared on a SECOND provider keys with THAT provider's ctl, not splash-ctl's", () => {
  // The fixture's Strata row and `tests/fake-bin/strata-ctl` exist to be ASKED here.
  // The shell once had one key reader, for one ctl and one port; the whole claim of
  // the resolver is that a leg's credential comes from the row ITS provider declares, so the
  // proof is a conductor run whose provider is not Splash, read off which ctl was
  // called and with what. Port 1 again: pre-flight resolves the key, then refuses an
  // unanswered port with 3, and no engine verb runs. The session declares Strata — and
  // the ask carries `--mode forward`: a Strata EM is cacheless (tier 1), and the cache rule refuses
  // the default `--mode return` (forward-only is the arm this EM offers).
  const dir = join(root, "shell-strata");
  mkdirSync(dir, { recursive: true });
  const calls = join(dir, "calls");
  const res = spawnSync(BIN, ["ask", "--dry-run", "--mode", "forward"], {
    encoding: "utf8",
    env: bare({
      PATH: `${FAKE_BIN}:/bin:/usr/bin:/usr/sbin:/sbin`,
      PIBAR_HOME: join(dir, "home"),
      PIBAR_CTL: FAKE_BIN,
      PIBAR_MODELS_JSON: FIXTURE_MODELS,
      PIBAR_ENGINES_JSON: join(REPO, "tests", "fixtures", "engines.json"),
      PI_PROVIDER: "Strata",
      PIBAR_ED_PROVIDER: "Strata",
      PI_MODEL: "qwen3.8-flash-next-unsloth-ud-q4_k_xl",
      PIBAR_PORT: "1",
      PIBAR_HOST: "127.0.0.1",
      FAKE_CALLS: calls,
    }),
  });
  assert.equal(res.status, 3, `pre-flight should refuse an unanswered port:\n${res.stdout}${res.stderr}`);
  const asked = existsSync(calls) ? readFileSync(calls, "utf8") : "";
  assert.match(asked, /^strata-ctl key --show 8080$/m,
    `the declared provider's own ctl was never asked for the key: ${asked}`);
  assert.doesNotMatch(asked, /^cmd=key /m,
    `splash-ctl was asked for a Strata leg's key — the seam is still hardcoded:\n${asked}`);
});

test("an undeclared $PI_PROVIDER is refused by name at the leg boundary, before a key is asked", () => {
  const r = rig("shell-nokey", "!$PIBAR_CTL/marker key --show 8100");
  const res = askPreview(r, { PI_PROVIDER: "Nope", CALLS_CTL: r.ctlCalls, CALLS_MARKER: r.markerCalls });
  // This refusal moved EARLIER. `ask` now resolves each leg's declaration before it
  // writes, keys, or probes, so an undeclared provider is a bad call (2) and no longer a
  // pre-flight failure (3) — the name is wrong at the keyboard, and answering it before the
  // box is touched is the whole point of the boundary. The verdict WORD is still `leg.py`'s.
  assert.equal(res.status, 2, `an undeclared provider is not a bad call:\n${res.stdout}${res.stderr}`);
  assert.match(res.stderr, /Nope is not a provider/,
    `the refusal did not name the provider on stderr:\n${res.stderr}`);
  assert.match(res.stderr, /\$PI_PROVIDER/,
    "a name the session supplied was refused as if a flag had typed it");
  assert.match(res.stderr, /no-provider/);
  // `leg_resolve`'s stdout IS the triple, and it is called inside `$( )` — a verdict printed
  // there would be captured AS data. So it goes to stderr, never to stdout.
  assert.doesNotMatch(res.stdout, /no-provider|no key for provider/,
    "the verdict travelled on stdout, where a command substitution reads it as a value");
  // Nothing is written: a bad call leaves no request, no handoff, and no log behind. The
  // verdict lives on stderr, which is where every other bad call in `ask` answers too.
  assert.equal(existsSync(join(r.dir, "home", "state")), false,
    "a refused provider name left a state directory behind");
  assert.ok(!existsSync(r.markerCalls) || readFileSync(r.markerCalls, "utf8").trim() === "",
    "a key command ran for a provider that is not declared");
});

test("an ask with NO declaration is refused by name — pibar will not guess the session's engine", () => {
  // The refusal half: the declaration is the session's SELF-description — pi is
  // launched --provider/--model, so a session's env CARRIES it, and an outside launcher
  // (a terminal, a script) must carry it too. The case above pins a name that is wrong;
  // this one pins the absence — the contract the outside launcher can drift through.
  const r = rig("shell-nodecl", "!$PIBAR_CTL/marker key --show 8100");
  const res = askPreview(r, { PI_PROVIDER: "", CALLS_CTL: r.ctlCalls, CALLS_MARKER: r.markerCalls });
  assert.equal(res.status, 2, `an undeclared ask is not a bad call:\n${res.stdout}${res.stderr}`);
  assert.match(res.stderr, /declares no provider \(\$PI_PROVIDER\)/,
    `the refusal did not name the seam the caller was supposed to carry:\n${res.stderr}`);
  assert.match(res.stderr, /will not guess/);
  assert.match(res.stderr, /Nothing was written/);
  assert.equal(existsSync(join(r.dir, "home", "state")), false,
    "a refused ask left a state directory behind");
  assert.ok(!existsSync(r.markerCalls) || readFileSync(r.markerCalls, "utf8").trim() === "",
    "a key command ran for an ask that named no provider");
});

test("a declaration with no EM model is refused by name at the same door", () => {
  // The provider without the model: one door, two halves — the refusal names WHICH
  // half of the declaration is missing, because the caller carries both or neither.
  const r = rig("shell-nomodel", "!$PIBAR_CTL/marker key --show 8100");
  const res = askPreview(r, { PI_MODEL: "", CALLS_CTL: r.ctlCalls, CALLS_MARKER: r.markerCalls });
  assert.equal(res.status, 2, `a model-less ask is not a bad call:\n${res.stdout}${res.stderr}`);
  assert.match(res.stderr, /declares no EM model \(\$PI_MODEL\)/,
    `the refusal did not name the missing half of the declaration:\n${res.stderr}`);
  assert.match(res.stderr, /Nothing was written/);
  assert.equal(existsSync(join(r.dir, "home", "state")), false,
    "a refused ask left a state directory behind");
});

test("a DECLARED provider whose key command fails: a verdict about the credential, not a new verdict for the verb", () => {
  // The half the case above could no longer reach once the undeclared-name
  // refusal in front of it: a provider that IS declared, whose own key command says no.
  // The rule gives that event a verdict of its own: with no credential to ask with we cannot
  // prove nobody is home, so it is `refused` — the same word a 401 answers, exactly as
  // `splash-ctl served_model` rules it. Two things this case still pins, both unchanged:
  // the VERB's answer is pre-flight's own refusal (3), because a credential is not a new
  // verdict for the verb; and the credential's word is SAID in the log file, not swallowed.
  // What replaced "not on stdout" is the stronger shape the authority gives: the answer
  // arrives as fields, so the credential's reason can only ever be a `reason=` field — it
  // cannot be captured as the id, which is the failure this case used to fear.
  const r = rig("shell-keyrefused", "!false");
  const res = askPreview(r, { CALLS_CTL: r.ctlCalls, CALLS_MARKER: r.markerCalls });
  assert.equal(res.status, 3, `pre-flight should still refuse with its own code:\n${res.stdout}${res.stderr}`);
  assert.match(res.stdout, /verdict=refused/, "the refusal never reached the log line");
  assert.match(res.stdout, /key-refused/, "the credential's own verdict was swallowed");
  assert.doesNotMatch(res.stdout, /ACCEPT  leg=EM/,
    "a port that refused our key was accepted as the main leg");
  const logs = join(r.dir, "home", "log");
  const lines = readdirSync(logs).map((f) => readFileSync(join(logs, f), "utf8")).join("\n");
  assert.match(lines, /key-refused/, "the log file lost the credential verdict");
});

test("the resolver: no verb here writes, mints, or starts anything", () => {
  // The clause the task carries is READ-ONLY: `leg.py` resolves and prints. A writer
  // in this file is a swap behaviour that moved inside a resolver.
  const src = readFileSync(LEG, "utf8");
  assert.equal((src.match(/open\(/g) ?? []).length, 1,
    "more than one open() in a resolver: which one reads, and which one writes?");
  assert.match(src, /with open\(path, encoding="utf-8"\) as fh:/,
    "the one open is not the read of models.json");
  assert.match(src, /json\.load\(fh\)/, "the read is not a parse");
  // The only subprocess is the provider's key command, run from ONE place, and the
  // only path opened is the declaration read. A second `open(` or a second `run(` in
  // a resolver is a swap behaviour that moved in wearing a read-only coat.
  assert.equal((src.match(/subprocess\.run/g) ?? []).length, 1);
  assert.match(src, /subprocess\.run\(\["\/bin\/sh", "-c", cmd\]/,
    "the one subprocess is not the declared key command run through a shell");
  for (const banned of ["os.makedirs", "os.remove", "os.unlink", "Popen", "check_call", "check_output"]) {
    assert.ok(!src.includes(banned), `leg.py contains ${banned} — a resolver that acts`);
  }
});
