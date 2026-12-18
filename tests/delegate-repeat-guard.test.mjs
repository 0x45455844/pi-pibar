/**
 * delegate-repeat-guard harness — the threshold is the product; the handler is
 * its delivery.
 *
 * What this suite pins, in order of what breaks silently in the real world: a
 * threshold that never fires (the child loops to `deadlineMs` exactly as it did
 * before this file existed, and every run still looks healthy), a threshold that
 * fires on ORDINARY work (a warned or refused `read` the model needed is a worse
 * delegate than an unguarded one — the wall-clock cap nearly made this mistake),
 * a shim bound to another role, and a warning that never reaches the model.
 *
 * The measured distribution the live numbers come from is recorded in the
 * extension's header; `tests/sd-profile-parity.test.mjs` in THIS repo asserts the
 * live map's bounds. What is asserted here is the mechanism at a FIXTURE
 * threshold, so a box with different numbers still gets a real test.
 *
 * Run: node --experimental-strip-types --no-warnings tests/delegate-repeat-guard.test.mjs
 * (from the package root — the suite drives THIS package's files)
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	blockReason,
	decide,
	delegateRepeatGuard,
	limitsFor,
	signature,
	warnText,
} from "../extensions/delegate-repeat-guard.ts";

let fails = 0;
const ok = (name, cond, extra = "") => {
	console.log(`${cond ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
	if (!cond) fails++;
};

/** Load an extension against a fake `pi` and hand back its handlers. */
function load(ext) {
	const names = [];
	const handlers = new Map();
	ext({ on: (name, fn) => { names.push(name); handlers.set(name, fn); } });
	return { names, call: handlers.get("tool_call"), result: handlers.get("tool_result") };
}

/** A fixture map + a factory bound to it, with the warnings captured. */
function fixture(map, role = "reviewer", warn = () => {}) {
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "delegate-repeat-"));
	const path = join(dir, "delegate-repeat.json");
	writeFileSync(path, JSON.stringify(map));
	const said = [];
	const sink = (m) => { said.push(m); warn(m); };
	return { path, said, ...load(delegateRepeatGuard(role, { mapPath: () => path, warn: sink })) };
}

let seq = 0;
const callEvent = (toolName, input) => ({
	toolName,
	toolCallId: `tc${++seq}`,
	input,
});
const resultOf = (event, content = [{ type: "text", text: "output" }]) => ({
	toolCallId: event.toolCallId,
	content,
});

/** Drive `count` identical calls on a fresh fixture; return every handler result. */
function driven(count, map, role = "reviewer") {
	const f = fixture(map);
	const out = [];
	for (let i = 0; i < count; i += 1) out.push(f.call(callEvent("bash", { command: "npm test" })));
	return { out, ...f };
}

const MAP = { reviewer: { warn: 3, stop: 5 } };
const textOf = (patched) => (patched?.content ?? []).map((b) => b.text ?? "").join("\n");

// ------------------------------------------------------- the rule alone -----

for (const [label, map] of [
	["role absent", { scout: { warn: 3, stop: 5 } }],
	["null map", null],
	["array map", [{ warn: 3, stop: 5 }]],
	["entry is a number", { reviewer: 5 }],
	["entry is an array", { reviewer: [3, 5] }],
	["stop missing", { reviewer: { warn: 3 } }],
	["string values", { reviewer: { warn: "3", stop: "5" } }],
	["non-integer", { reviewer: { warn: 2.5, stop: 5 } }],
	["warn below 2", { reviewer: { warn: 1, stop: 5 } }],
	["stop equals warn", { reviewer: { warn: 3, stop: 3 } }],
	["stop below warn", { reviewer: { warn: 5, stop: 3 } }],
]) ok(`"${label}" is no guard at all`, limitsFor(map, "reviewer") === undefined);

ok("a usable pair is the role's answer", limitsFor({ reviewer: { warn: 3, stop: 5 } }, "reviewer")?.stop === 5);
ok("warn 2 is usable (it warns on the second identical call, not the first)",
	limitsFor({ reviewer: { warn: 2, stop: 3 } }, "reviewer")?.warn === 2);

{
	const limits = { warn: 3, stop: 5 };
	ok("calls below the warn threshold just run", decide(1, limits) === "run" && decide(2, limits) === "run");
	ok("warn covers every call from the threshold up to the block",
		decide(3, limits) === "warn" && decide(4, limits) === "warn");
	ok("the block lands ON the stop threshold", decide(5, limits) === "block");
	ok("terminate is armed only AFTER a block has been ignored",
		decide(6, limits) === "terminate" && decide(9, limits) === "terminate");
}

{
	const a = signature("bash", { command: "ls", timeout: 5 });
	ok("key order is not a different call (the tool cannot tell them apart)",
		a === signature("bash", { timeout: 5, command: "ls" }));
	ok("nested key order is not a different call either",
		signature("x", { a: { p: 1, q: 2 } }) === signature("x", { a: { q: 2, p: 1 } }));
	ok("an array order IS a different call (it is the arguments)",
		signature("x", { a: [1, 2] }) !== signature("x", { a: [2, 1] }));
	ok("different arguments are a different call", a !== signature("bash", { command: "ls" }));
	ok("a different tool with the same arguments is a different call", a !== signature("read", { command: "ls" }));
	ok("no arguments does not throw", typeof signature("ls", undefined) === "string");
	ok("the reason line stays short (a `write` input carries a whole file)",
		blockReason("worker", "write", signature("write", { content: "x".repeat(100_000) }), 5, { warn: 3, stop: 5 }, false).length < 400);
}

// ------------------------------------------------------- the handler --------

{
	const { names } = load(delegateRepeatGuard("reviewer", { mapPath: () => "unused", warn: () => {} }));
	ok("it hooks the call before it executes and its result after",
		names.join(",") === "tool_call,tool_result", names.join(","));
}

{
	const { out } = driven(6, MAP);
	ok("call 1 runs", out[0] === undefined);
	ok("call 2 runs (a retry is not a loop)", out[1] === undefined);
	ok("call 3 runs — a warning does not block", out[2] === undefined);
	ok("call 4 runs and warns again", out[3] === undefined);
	ok("call 5 is refused", out[4]?.block === true);
	ok("the refusal does NOT end the run — the child gets a turn to write its report",
		out[4]?.terminate === undefined, JSON.stringify(out[4]));
	ok("call 6 is refused and ends the run (a block was already ignored)",
		out[5]?.block === true && out[5]?.terminate === true);
	ok("the refusal names the guard, the role, the tool, the count",
		/delegate-repeat-guard\/reviewer/.test(out[4].reason) && /bash/.test(out[4].reason)
			&& /#5 in a row/.test(out[4].reason) && /final report/.test(out[4].reason), out[4].reason);
	ok("the terminating refusal says the block was already issued",
		/already refused at 5/.test(out[5].reason), out[5].reason);
}

{
	// The warning has to reach the model, and the result is where it reads.
	const { call, result } = fixture(MAP);
	const e1 = callEvent("read", { path: "a.ts" });
	const e2 = callEvent("read", { path: "a.ts" });
	const e3 = callEvent("read", { path: "a.ts" });
	call(e1); call(e2); call(e3);
	ok("the first two results are left exactly as they are",
		result(resultOf(e1)) === undefined && result(resultOf(e2)) === undefined);
	const patched = result(resultOf(e3, [{ type: "text", text: "file body" }]));
	ok("the warned call's result carries the warning", /identical call #3/.test(textOf(patched)), textOf(patched));
	ok("…and keeps the blocks that were already there",
		patched.content[0].text === "file body", JSON.stringify(patched.content[0]));
	ok("…and names the tool and the threshold it is heading for",
		/\bread\b/.test(textOf(patched)) && /refused at 5/.test(textOf(patched)), textOf(patched));
	ok("a result nobody flagged is not rewritten", result(resultOf(callEvent("ls", {}))) === undefined);
	ok("the warning is delivered once per call, not once per look", result(resultOf(e3)) === undefined);
}

{
	// structuredContent is dropped by a content patch unless it is carried.
	const { call, result } = fixture({ reviewer: { warn: 2, stop: 9 } });
	call(callEvent("bash", { command: "ls" }));
	const e = callEvent("bash", { command: "ls" });
	call(e);
	const patched = result({ toolCallId: e.toolCallId, content: [], structuredContent: { rows: 3 } });
	ok("structuredContent survives the warning", patched?.structuredContent?.rows === 3, JSON.stringify(patched));
}

{
	// Any difference resets the run: this is what keeps the guard off real work.
	const { call } = fixture(MAP);
	const out = [
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "pwd" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
	];
	ok("two identical, one different, three identical: nothing tripped — the count is a RUN, not a total",
		out.every((r) => r === undefined), JSON.stringify(out[5]));
}

{
	// Same call, re-typed in a different key order: still the same call.
	const { call, result } = fixture(MAP);
	const a = callEvent("bash", { command: "ls", timeout: 5 });
	const b = callEvent("bash", { timeout: 5, command: "ls" });
	const c = callEvent("bash", { command: "ls", timeout: 5 });
	const out = [call(a), call(b), call(c)];
	ok("a re-typed identical call still counts as the same call", out.every((r) => r === undefined));
	ok("…and the third one is the call that carries the warning",
		/#3/.test(textOf(result(resultOf(c)))), textOf(result(resultOf(c))));
}

{
	// Flags are keyed by call id, so a refusal and a warning in the same loop must
	// not disturb each other (parallel tool calls interleave the same way).
	const { call, result } = fixture({ reviewer: { warn: 2, stop: 3 } });
	call(callEvent("bash", { command: "ls" }));
	const warned = callEvent("bash", { command: "ls" });
	call(warned);
	const refused = callEvent("bash", { command: "ls" });
	ok("the third identical call is refused", call(refused)?.block === true);
	ok("a warned call's result is still rewritten after a later refusal",
		/#2/.test(textOf(result(resultOf(warned)))), textOf(result(resultOf(warned))));
	ok("a refused call was never flagged, so nothing rewrites its result",
		result(resultOf(refused)) === undefined);
}

{
	// A model can ask for the same call several times in ONE assistant message, and Pi
	// preflights siblings sequentially: the count runs inside the batch, and a refusal
	// mid-batch does not end the run (only an all-terminating batch does).
	const { call } = fixture(MAP);
	const out = [
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
		call(callEvent("bash", { command: "ls" })),
	];
	ok("identical siblings in one message are counted in order: 3 and 4 warn, 5 refuses, 6 terminates",
		out[2] === undefined && out[3] === undefined && out[4]?.block === true
			&& out[4]?.terminate === undefined && out[5]?.terminate === true, JSON.stringify(out[4]));
	const mixed = fixture(MAP).call;
	const seq = [
		mixed(callEvent("bash", { command: "ls" })),
		mixed(callEvent("bash", { command: "ls" })),
		mixed(callEvent("bash", { command: "ls" })),
		mixed(callEvent("bash", { command: "pwd" })),
		mixed(callEvent("bash", { command: "ls" })),
		mixed(callEvent("bash", { command: "ls" })),
	];
	ok("one different sibling resets the count — a batch of parallel calls is not a loop",
		seq.every((r) => r === undefined), JSON.stringify(seq[5]));
}

// ------------------------------------------------- the loud failure path ----

{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "delegate-repeat-"));
	const missing = join(dir, "nope.json");
	const said = [];
	const { call, result } = load(delegateRepeatGuard("reviewer", { mapPath: () => missing, warn: (m) => said.push(m) }));
	ok("no map file -> nothing is blocked (the status quo, not a crash)",
		repeatOn(call, 8).every((r) => r === undefined));
	ok("and nothing is warned either", result(resultOf(callEvent("bash", { command: "x" }))) === undefined);
	ok("…but it is said ONCE, not once per call (a run makes many)", said.length === 1, `said ${said.length}x`);
	ok("the line names the path, the role, and what is unguarded",
		/nope\.json/.test(said[0]) && /reviewer/.test(said[0]) && /unguarded/.test(said[0]), said[0]);
}

function repeatOn(call, count, toolName = "bash", input = { command: "npm test" }) {
	const out = [];
	for (let i = 0; i < count; i += 1) out.push(call(callEvent(toolName, input)));
	return out;
}

{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "delegate-repeat-"));
	const bad = join(dir, "delegate-repeat.json");
	writeFileSync(bad, "{ not json");
	const said = [];
	const { call } = load(delegateRepeatGuard("worker", { mapPath: () => bad, warn: (m) => said.push(m) }));
	ok("unparsable map -> no guard", repeatOn(call, 7).every((r) => r === undefined));
	ok("unparsable map is LOUD and names the file", said.length === 1 && /delegate-repeat\.json/.test(said[0]), said[0] ?? "(silent)");
}

{
	const { said, call } = fixture({ scout: { warn: 3, stop: 5 }, worker: { warn: 2, stop: 4 } }, "reviewer");
	ok("a role the map does not name -> no guard", repeatOn(call, 7).every((r) => r === undefined));
	ok("and it names the role and the keys that ARE there",
		said.length === 1 && /reviewer/.test(said[0]) && /scout, worker/.test(said[0]), said[0] ?? "(silent)");
}

{
	const { said, call } = fixture({ reviewer: { warn: 5, stop: 3 } });
	ok("a pair where stop <= warn is refused, not obeyed", repeatOn(call, 9).every((r) => r === undefined));
	ok("…and said, because a typo'd pair is the likeliest edit", said.length === 1, said[0] ?? "(silent)");
}

{
	// A run must not move its own threshold mid-flight: the map is read once.
	const { path, call } = fixture(MAP);
	repeatOn(call, 4);
	writeFileSync(path, JSON.stringify({ reviewer: { warn: 9, stop: 12 } }));
	ok("an edit mid-run does not loosen the threshold already read",
		repeatOn(call, 1)[0]?.block === true, "a re-read map would have let call 5 through to 12");
}

// --------------------------------------------- one shim per role -----------

// The shim is the only thing in a child that says which role it is (the launcher
// passes no role name in the environment), so a copy-paste that binds the wrong
// name is the worst failure here: the run would be guarded at another role's
// numbers and every outcome would look normal. Only the REVIEWER shim lives
// here — the reviewer is the one role sd.json declares.
{
	const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "delegate-repeat-"));
	const path = join(dir, "delegate-repeat.json");
	writeFileSync(path, JSON.stringify({
		reviewer: { warn: 2, stop: 3 },
		scout: { warn: 4, stop: 7 },
		worker: { warn: 3, stop: 4 },
	}));
	process.env.DELEGATE_REPEAT_CONFIG = path;
	for (const [role, stop] of [["reviewer", 3]]) {
		const mod = await import(`../extensions/delegate-repeat-guard-${role}.ts`);
		const { call, names } = load(mod.default);
		ok(`the ${role} shim exists and hooks the call`, names.join(",") === "tool_call,tool_result");
		const out = repeatOn(call, stop);
		ok(`the ${role} shim blocks at ${role}'s stop (${stop}) and not before`,
			out.slice(0, stop - 1).every((r) => r === undefined) && out[stop - 1]?.block === true,
			JSON.stringify(out[stop - 1]));
		ok(`…and the refusal says ${role}`, new RegExp(`delegate-repeat-guard/${role}`).test(out[stop - 1].reason));
	}
	delete process.env.DELEGATE_REPEAT_CONFIG;
}

// --------------------------------- the agent dir is where the map lives ----

// The default path follows `PI_CODING_AGENT_DIR`, the variable pi itself reads,
// so `PI_CODING_AGENT_DIR=<dir> pi …` runs a child whose guard reads that scratch
// map and nothing else. Silent when wrong: the child would run unguarded.
const SCRATCH_MAP = { reviewer: { warn: 2, stop: 3 } };
{
	const saved = [process.env.PI_CODING_AGENT_DIR, process.env.DELEGATE_REPEAT_CONFIG];
	const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "repeat-agentdir-"));
	writeFileSync(join(scratch, "delegate-repeat.json"), JSON.stringify(SCRATCH_MAP));
	delete process.env.DELEGATE_REPEAT_CONFIG;
	process.env.PI_CODING_AGENT_DIR = scratch;
	const said = [];
	const { call } = load(delegateRepeatGuard("reviewer", { warn: (m) => said.push(m) }));
	ok("the default map path follows PI_CODING_AGENT_DIR",
		repeatOn(call, 3).at(-1)?.block === true, said[0] ?? "");

	// The narrower switch wins: naming the file beats naming a directory.
	const other = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "repeat-override-"));
	const override = join(other, "delegate-repeat.json");
	writeFileSync(override, JSON.stringify({ reviewer: { warn: 9, stop: 12 } }));
	process.env.DELEGATE_REPEAT_CONFIG = override;
	ok("DELEGATE_REPEAT_CONFIG still beats the directory",
		repeatOn(load(delegateRepeatGuard("reviewer", { warn: () => {} })).call, 5).every((r) => r === undefined));

	// Read the same way pi reads it: empty is unset, and a leading ~ is home.
	const fakeHome = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "repeat-home-"));
	mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
	writeFileSync(join(fakeHome, ".pi", "agent", "delegate-repeat.json"), JSON.stringify(SCRATCH_MAP));
	const realHome = process.env.HOME;
	process.env.HOME = fakeHome;
	delete process.env.DELEGATE_REPEAT_CONFIG;
	process.env.PI_CODING_AGENT_DIR = "";
	ok("an empty PI_CODING_AGENT_DIR is unset, not the cwd — it falls back to the home dir",
		repeatOn(load(delegateRepeatGuard("reviewer", { warn: () => {} })).call, 3).at(-1)?.block === true);
	process.env.PI_CODING_AGENT_DIR = "~/.pi/agent";
	ok("a leading ~ is expanded, as pi expands it",
		repeatOn(load(delegateRepeatGuard("reviewer", { warn: () => {} })).call, 3).at(-1)?.block === true);
	if (realHome) process.env.HOME = realHome;
	else delete process.env.HOME;
	["PI_CODING_AGENT_DIR", "DELEGATE_REPEAT_CONFIG"].forEach((name, i) => {
		if (saved[i] === undefined) delete process.env[name];
		else process.env[name] = saved[i];
	});
}

// ------------------------------------- what the manifest must NOT declare ---

{
	const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	const declared = (manifest.pi?.extensions ?? []).join(" ");
	ok("the manifest does not declare the repeat-guard files — a parent session has no role, and pibar is a declared package, so the manifest is what loads a file into every parent",
		!/delegate-repeat-guard/.test(declared), declared);
	ok("the manifest does not declare the runaway guard either — it rides the SD profile's path, not the manifest",
		!/session-runaway-guard/.test(declared), declared);
}

// ------------------------------------------- the texts a model actually reads

{
	const limits = { warn: 3, stop: 5 };
	const w = warnText("worker", "bash", "bash:deadbeef00", 3, limits);
	ok("the warning is one line, not an essay", !w.includes("\n") && w.length < 400, `${w.length} chars`);
	ok("the warning tells it what to DO, not only what is wrong", /Change something|stop and report/.test(w), w);
	ok("the warning does not read as a refusal of THIS call (it ran)",
		!/— refused/.test(w) && !/Do not call a tool again/.test(w), w);
	const b = blockReason("worker", "bash", "bash:deadbeef00", 5, limits, false);
	ok("the refusal forbids the next call and asks for the report",
		/Do not call a tool again/.test(b) && /final report/.test(b));
	const t = blockReason("worker", "bash", "bash:deadbeef00", 6, limits, true);
	ok("the terminating refusal says no further call will execute", /no further tool call/.test(t));
}

console.log(fails ? `\n${fails} FAILED` : "\nthe guard counts identical calls in a row, warns the result, refuses the call, and stops a run that ignores the refusal");
process.exit(fails ? 1 : 0);
