/**
 * role-temperature harness — the map is the product; the handler is its delivery.
 *
 * What this suite pins, in order of what breaks silently in the real world:
 * the provider-first DEFAULT itself (a role the map omits must pass the
 * provider's number through, SILENTLY — absence is the normal state, and a
 * reimplementation that dials a default on absence fails the gate), a shim bound
 * to the WRONG role (every delegate served at another role's number, and the run
 * looks fine), a map that stopped being readable (the dial reverts to the
 * provider's and nobody says so), a rewrite that drops a sibling field (sampling
 * changes twice over), and this package's manifest starting to declare these
 * files (pibar IS declared in the box's `settings.json`, so the manifest is what
 * would load a file into every PARENT session — and a parent has no role).
 *
 * The wire claim — that a `before_provider_request` rewrite reaches the socket at
 * all — was proven once against a fake `openai-completions` endpoint (provider
 * declared 0.66; without the extension the body carried 0.66, with it 0.23). It needs a real `pi`
 * and a socket, so it is not repeated here; what IS repeatable is every quiet way
 * the dial stops working.
 *
 * Run: node --experimental-strip-types --no-warnings tests/role-temperature.test.mjs
 * (from the package root — the suite drives THIS package's files)
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { roleTemperature, temperatureFor } from "../extensions/role-temperature.ts";

let fails = 0;
const ok = (name, cond, extra = "") => {
	console.log(`${cond ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
	if (!cond) fails++;
};

/** A fixture map + a factory bound to it, with the warnings captured. */
function fixture(map, role = "reviewer") {
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-"));
	const path = join(dir, "delegate-temperature.json");
	writeFileSync(path, JSON.stringify(map));
	const said = [];
	const ext = roleTemperature(role, { mapPath: () => path, warn: (m) => said.push(m) });
	return { path, said, ...load(ext) };
}

/** Load an extension against a fake `pi` and hand back its handler. */
function load(ext) {
	const names = [];
	let handler;
	ext({ on: (name, fn) => { names.push(name); if (name === "before_provider_request") handler = fn; } });
	return { names, handler };
}

const PROVIDER_PAYLOAD = () => ({
	model: "probe-model",
	temperature: 0.66,
	top_p: 0.95,
	messages: [{ role: "user", content: "hi" }],
	stream: true,
});

// ------------------------------------------------------- the rule alone -----

ok("a number in range is the role's answer", temperatureFor({ reviewer: 0.23 }, "reviewer") === 0.23);
ok("0 and 2 are in range (a provider's bounds, not ours invented ones)",
	temperatureFor({ a: 0, b: 2 }, "a") === 0 && temperatureFor({ a: 0, b: 2 }, "b") === 2);
for (const [label, map] of [
	["role absent", { scout: 0.3 }],
	["null map", null],
	["array map", [0.2]],
	["string value", { reviewer: "0.23" }],
	["null value", { reviewer: null }],
	["NaN", { reviewer: NaN }],
	["Infinity", { reviewer: Infinity }],
	["out of range low", { reviewer: -0.1 }],
	["out of range high", { reviewer: 2.5 }],
]) ok(`"${label}" says nothing — the provider keeps its own dial`, temperatureFor(map, "reviewer") === undefined);

// ------------------------------------------------------- the handler --------

{
	const { names, handler } = load(roleTemperature("reviewer", {
		mapPath: () => "unused", warn: () => {},
	}));
	ok("it hooks the request the provider is about to send", names.join(",") === "before_provider_request", names.join(","));
}
{
	const { handler } = fixture({ reviewer: 0.23 });
	const payload = PROVIDER_PAYLOAD();
	const out = handler({ payload });
	ok("the temperature is the role's, not the provider's", out.temperature === 0.23, String(out.temperature));
	ok("top_p survives — a rewrite that drops it changes sampling twice over", out.top_p === 0.95);
	ok("model survives", out.model === "probe-model");
	ok("stream survives", out.stream === true);
	ok("messages survive", JSON.stringify(out.messages) === JSON.stringify(payload.messages));
	ok("the caller's payload object is not replaced in place", out !== payload);
	ok("…and the original keeps what the provider put in it", payload.temperature === 0.66);
	ok("an already-correct payload is left alone (returning a value replaces it for later handlers)",
		handler({ payload: { temperature: 0.23, top_p: 0.95 } }) === undefined);
}
{
	const { handler } = fixture({ reviewer: 0.23 });
	ok("no payload, no opinion", handler({}) === undefined);
	ok("null payload, no opinion", handler({ payload: null }) === undefined);
	ok("a payload that is not an object, no opinion", handler({ payload: "nope" }) === undefined);
}

// --------------------------------------- provider-first is the default ----

// The flip dykzei ruled: `models.json` samplingParams is the authoritative
// per-model number and a role line is an OPTIONAL delta. One map, two shims:
// the named role's delta reaches the payload, the omitted role's payload passes
// through with the provider's number intact — and silence, because absence is
// normal. A reimplementation that dials a default on absence fails here.
{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-"));
	const path = join(dir, "delegate-temperature.json");
	writeFileSync(path, JSON.stringify({ reviewer: 0.23 }));
	const said = [];
	const opts = { mapPath: () => path, warn: (m) => said.push(m) };
	const payload = PROVIDER_PAYLOAD(); // the provider declares 0.66
	const named = load(roleTemperature("reviewer", opts)).handler({ payload });
	ok("a named role still wins — the delta reaches the payload",
		named?.temperature === 0.23, String(named?.temperature));
	const omitted = load(roleTemperature("scout", opts)).handler({ payload });
	ok("a role the map omits sends the provider's number — no rewrite, the provider's payload is what leaves",
		omitted === undefined, String(omitted?.temperature));
	ok("…the provider's number is the one that stands", payload.temperature === 0.66);
	ok("…and absence is SILENT — the provider-first default is not a gap to announce",
		said.length === 0, said.join(" | "));
}

// ----------------------------------- the invocation's number wins, and dies --

// dykzei keeps the right to ask for ONE delegate run at his own number without
// editing the map or any other permanent setup. The carrier is the child's env:
// it dies with the run, so non-stickiness is structural, not enforced. The gate:
// the invocation number beats a named role line on the wire, the role line still
// beats the provider's number, and nothing on disk moves.
{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-invocation-"));
	const path = join(dir, "delegate-temperature.json");
	writeFileSync(path, JSON.stringify({ reviewer: 0.23 }));
	const before = readFileSync(path, "utf8");
	const said = [];
	const opts = { mapPath: () => path, warn: (m) => said.push(m) };
	process.env.DELEGATE_TEMPERATURE = "0.9";
	try {
		const named = load(roleTemperature("reviewer", opts)).handler({ payload: PROVIDER_PAYLOAD() });
		ok("the invocation's number beats the named role line", named?.temperature === 0.9, String(named?.temperature));
		ok("…and the rest of the payload survives the rewrite — sampling changes once, not twice",
			named?.top_p === 0.95 && named?.model === "probe-model" && named?.stream === true);
		const omitted = load(roleTemperature("scout", opts)).handler({ payload: PROVIDER_PAYLOAD() });
		ok("…and beats an absent role line too — it is the run's number, not a role's",
			omitted?.temperature === 0.9, String(omitted?.temperature));
		ok("…and nothing on disk moved — the number dies with the run, that is the whole shape",
			readFileSync(path, "utf8") === before && said.length === 0, said.join(" | "));
	} finally {
		delete process.env.DELEGATE_TEMPERATURE;
	}
	const fallback = load(roleTemperature("reviewer", opts)).handler({ payload: PROVIDER_PAYLOAD() });
	ok("…and with the env gone the role line still beats the provider's number",
		fallback?.temperature === 0.23, String(fallback?.temperature));
}
{
	// A broken invocation number is refused like a broken delta: said once, and
	// the fall-through stands — never a throw, never a killed run.
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-invocation-bad-"));
	const path = join(dir, "delegate-temperature.json");
	writeFileSync(path, JSON.stringify({ reviewer: 0.23 }));
	const opts = { mapPath: () => path };
	for (const [label, raw] of [["not a number", "hot"], ["out of range", "2.5"]]) {
		process.env.DELEGATE_TEMPERATURE = raw;
		const local = [];
		const out = load(roleTemperature("reviewer", { ...opts, warn: (m) => local.push(m) }))
			.handler({ payload: PROVIDER_PAYLOAD() });
		ok(`an invocation value that is ${label} is refused, and the role line still answers`,
			out?.temperature === 0.23, String(out?.temperature));
		ok("…and said once per child, naming the env — a broken dial must not kill the run",
			local.length === 1 && /DELEGATE_TEMPERATURE/.test(local[0]), local.join(" | ") || "(silent)");
	}
	delete process.env.DELEGATE_TEMPERATURE;
}
{
	// Empty is unset — the same reading pi gives its own env — and silence.
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-invocation-empty-"));
	const path = join(dir, "delegate-temperature.json");
	writeFileSync(path, JSON.stringify({ reviewer: 0.23 }));
	const said = [];
	process.env.DELEGATE_TEMPERATURE = "";
	const out = load(roleTemperature("reviewer", { mapPath: () => path, warn: (m) => said.push(m) }))
		.handler({ payload: PROVIDER_PAYLOAD() });
	ok("an empty invocation value is unset, not zero — the role line answers, silently",
		out?.temperature === 0.23 && said.length === 0, `${out?.temperature} ${said.join(" | ")}`);
	delete process.env.DELEGATE_TEMPERATURE;
}
{
	// The invocation is read first, so a valid number never consults a broken
	// map — and the map's brokenness stays unsaid, because this child never read it.
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-invocation-brokenmap-"));
	const bad = join(dir, "bad.json");
	writeFileSync(bad, "{ not json");
	const said = [];
	process.env.DELEGATE_TEMPERATURE = "0.9";
	const out = load(roleTemperature("reviewer", { mapPath: () => bad, warn: (m) => said.push(m) }))
		.handler({ payload: PROVIDER_PAYLOAD() });
	ok("the invocation's number rides even when the map is broken — it never consults it",
		out?.temperature === 0.9 && said.length === 0, `${out?.temperature} ${said.join(" | ")}`);
	delete process.env.DELEGATE_TEMPERATURE;
}
{
	// Two broken domains at once: a broken env AND a broken map are two
	// independent problems, and one flag collapsing them into a single line hides
	// each — the invocation path carries its own spoken flag.
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-invocation-twodomains-"));
	const bad = join(dir, "bad.json");
	writeFileSync(bad, "{ not json");
	const said = [];
	process.env.DELEGATE_TEMPERATURE = "hot";
	const out = load(roleTemperature("reviewer", { mapPath: () => bad, warn: (m) => said.push(m) }))
		.handler({ payload: PROVIDER_PAYLOAD() });
	ok("a broken env AND a broken map: the provider's number stands, and BOTH domains speak",
		out === undefined && said.length === 2
			&& said.some((m) => /DELEGATE_TEMPERATURE/.test(m))
			&& said.some((m) => /bad\.json/.test(m)),
		said.join(" | "));
	delete process.env.DELEGATE_TEMPERATURE;
}

// ---------------------------------------- the loud path, and the quiet one --

{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-"));
	const missing = join(dir, "nope.json");
	const said = [];
	const { handler } = load(roleTemperature("reviewer", { mapPath: () => missing, warn: (m) => said.push(m) }));
	ok("no map file -> the provider's number stands", handler({ payload: PROVIDER_PAYLOAD() }) === undefined);
	handler({ payload: PROVIDER_PAYLOAD() });
	handler({ payload: PROVIDER_PAYLOAD() });
	ok("…and SILENTLY: a missing map is the provider-first default, not a defect to announce",
		said.length === 0, said.join(" | "));
}
{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-"));
	const bad = join(dir, "bad.json");
	writeFileSync(bad, "{ not json");
	const said = [];
	const { handler } = load(roleTemperature("reviewer", { mapPath: () => bad, warn: (m) => said.push(m) }));
	ok("unparsable map -> the provider's number stands", handler({ payload: PROVIDER_PAYLOAD() }) === undefined);
	ok("unparsable map is LOUD, and names the file", said.length === 1 && /bad\.json/.test(said[0]), said[0] ?? "(silent)");
}
{
	// The delta gave the parseable non-object map its own branch — pin it:
	// a map that parses but is not an object is a broken delta, said once.
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-"));
	const arr = join(dir, "arr.json");
	writeFileSync(arr, "[0.2]");
	const said = [];
	const { handler } = load(roleTemperature("reviewer", { mapPath: () => arr, warn: (m) => said.push(m) }));
	ok("a map that parses but is not an object -> the provider's number stands",
		handler({ payload: PROVIDER_PAYLOAD() }) === undefined);
	ok("…and is LOUD, and names the file — a broken map shape is a broken delta",
		said.length === 1 && /arr\.json/.test(said[0]), said[0] ?? "(silent)");
}
{
	const { said, handler } = fixture({ scout: 0.3, worker: 0.4 }, "reviewer");
	ok("a role the map does not name -> the provider's number stands",
		handler({ payload: PROVIDER_PAYLOAD() }) === undefined);
	ok("…and SILENTLY: absence is the provider-first default, not a gap",
		said.length === 0, said.join(" | "));
}
{
	const { said, handler } = fixture({ reviewer: "0.23" });
	ok("a value that is not a number is refused, not sent", handler({ payload: PROVIDER_PAYLOAD() }) === undefined);
	ok("…and said, because a quoted number is the likeliest typo", said.length === 1, said[0] ?? "(silent)");
}
{
	// A run must not change temperature mid-flight, so the map is read once.
	const { path, handler } = fixture({ reviewer: 0.23 });
	ok("first request carries the map's number", handler({ payload: PROVIDER_PAYLOAD() })?.temperature === 0.23);
	writeFileSync(path, JSON.stringify({ reviewer: 0.9 }));
	ok("an edit mid-run does not move the number already dialled",
		handler({ payload: PROVIDER_PAYLOAD() }).temperature === 0.23);
}

// --------------------------------------------- one shim per role -----------

// The shim is the only thing in a child that says which role it is (the launcher
// passes no role name in the environment), so a copy-paste that binds the wrong
// name is the worst failure here: every delegate would be served at another
// role's number and every run would look healthy. Only the REVIEWER shim lives
// here: the reviewer is the one role sd.json declares, and a shim for a role no
// profile names is a number nobody reads.
{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-"));
	const path = join(dir, "delegate-temperature.json");
	writeFileSync(path, JSON.stringify({ reviewer: 0.23, scout: 0.31, worker: 0.47 }));
	process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG = path;
	for (const [role, value] of [["reviewer", 0.23]]) {
		const mod = await import(`../extensions/role-temperature-${role}.ts`);
		const { handler, names } = load(mod.default);
		ok(`the ${role} shim exists and hooks the request`, names.join(",") === "before_provider_request");
		const out = handler({ payload: PROVIDER_PAYLOAD() });
		ok(`the ${role} shim dials ${role}'s number from the map`, out?.temperature === value, String(out?.temperature));
	}
	delete process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG;
}

// ------------------------------------- the agent dir is where the map lives ---

// The default map path follows `PI_CODING_AGENT_DIR`, the variable pi itself
// reads, so `PI_CODING_AGENT_DIR=<dir> pi …` runs a child whose role dial reads
// that scratch map and nothing else. Silent when wrong: the child would keep the
// provider's number and every run would look healthy.
{
	const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-agentdir-"));
	writeFileSync(join(scratch, "delegate-temperature.json"), JSON.stringify({ reviewer: 0.11 }));
	const saved = [process.env.PI_CODING_AGENT_DIR, process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG];
	delete process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG;
	process.env.PI_CODING_AGENT_DIR = scratch;
	const said = [];
	const dialled = load(roleTemperature("reviewer", { warn: (m) => said.push(m) })).handler;
	ok("the default map path follows PI_CODING_AGENT_DIR",
		dialled({ payload: PROVIDER_PAYLOAD() })?.temperature === 0.11, `${said[0] ?? ""}`);

	// The narrower switch wins: naming the file beats naming a directory.
	const other = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-override-"));
	const override = join(other, "delegate-temperature.json");
	writeFileSync(override, JSON.stringify({ reviewer: 0.77 }));
	process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG = override;
	ok("DELEGATE_ROLE_TEMPERATURE_CONFIG still beats the directory",
		load(roleTemperature("reviewer", { warn: () => {} })).handler({ payload: PROVIDER_PAYLOAD() })
			?.temperature === 0.77);

	// Read the same way pi reads it: empty is unset, and a leading ~ is home.
	const fakeHome = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-home-"));
	mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
	writeFileSync(join(fakeHome, ".pi", "agent", "delegate-temperature.json"), JSON.stringify({ reviewer: 0.55 }));
	const realHome = process.env.HOME;
	process.env.HOME = fakeHome;
	delete process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG;
	process.env.PI_CODING_AGENT_DIR = "";
	ok("an empty PI_CODING_AGENT_DIR is unset, not the cwd — it falls back to the home dir",
		load(roleTemperature("reviewer", { warn: () => {} })).handler({ payload: PROVIDER_PAYLOAD() })
			?.temperature === 0.55);
	process.env.PI_CODING_AGENT_DIR = "~/.pi/agent";
	ok("a leading ~ is expanded, as pi expands it",
		load(roleTemperature("reviewer", { warn: () => {} })).handler({ payload: PROVIDER_PAYLOAD() })
			?.temperature === 0.55);
	if (realHome) process.env.HOME = realHome;
	else delete process.env.HOME;
	["PI_CODING_AGENT_DIR", "DELEGATE_ROLE_TEMPERATURE_CONFIG"].forEach((name, i) => {
		if (saved[i] === undefined) delete process.env[name];
		else process.env[name] = saved[i];
	});
}

// ------------------------------------- what the manifest must NOT declare ---

{
	const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	const declared = (manifest.pi?.extensions ?? []).join(" ");
	ok("the manifest does not declare the role-temperature files — a parent session has no role, and pibar is a declared package, so the manifest is what loads a file into every parent",
		!/role-temperature/.test(declared), declared);
	ok("the manifest does not declare the runaway guard either — it rides the SD profile's path, not the manifest; a declared runaway guard would nudge every human session on the box",
		!/session-runaway-guard/.test(declared), declared);
}

console.log(fails ? `\n${fails} FAILED` : "\nthe card's number is the default, a named role dials its delta, broken deltas are said, and the mechanism stays out of the parent");
process.exit(fails ? 1 : 0);
