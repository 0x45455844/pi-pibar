/**
 * WIRE PROOF — the guard actually stops a looping child. Not part of the gate.
 *
 * The unit suite drives a fake `pi`; this pins the two claims that suite cannot
 * make about the host: that a `tool_call` return of `{ block: true, reason }`
 * reaches the MODEL as the call's error result (so the child can read the refusal
 * and write a report), and that `terminate: true` ends the agent loop at all.
 *
 * It stands up a fake `openai-completions` endpoint that answers EVERY request
 * with the identical tool call — `bash {"command":"echo meow"}`, the same
 * arguments every time, which is the loop this guard exists for — points a scratch
 * `PI_CODING_AGENT_DIR` at it, and runs a real `pi` three ways:
 *
 *   1. no extension          -> the identical call repeats to the endpoint's own
 *                               cutoff (the control: without it, a short run in
 *                               case 2 could mean pi stopped for its own reasons)
 *   2. the reviewer's shim   -> warned at 3 and 4, refused at 5, run stopped at 6
 *   3. the shim, map missing -> repeats like the control, and says so on stderr
 *
 * The endpoint counts requests per run, so "how many turns the loop took" and
 * "what the model was told" are both read off the wire, not inferred.
 *
 * It spawns `pi`, so it is not a unit test and `npm test` never discovers it. It
 * lives in `probe/`, run when the mechanism or the host changed:
 *
 *   npm run probe
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PROVIDER = "Probe";
const MODEL = "probe-model";
/** The endpoint plays the loop itself: this many identical tool calls, then text. */
const REPEATS = 9;
const MAP = { reviewer: { warn: 3, stop: 5 } };
const TOOL_ARGS = JSON.stringify({ command: "echo meow" });

const here = fileURLToPath(new URL(".", import.meta.url));
const shim = join(here, "../extensions/delegate-repeat-guard-reviewer.ts");
const work = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "repeat-wire-"));

let requests = 0;
/** Requests recorded per run, so a run can be measured without guessing. */
let bodies = [];
const server = createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		if (req.url === "/v1/models") {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model" }] }));
			return;
		}
		if (req.url !== "/v1/chat/completions") {
			res.writeHead(404, { "content-type": "application/json" });
			res.end("{}");
			return;
		}
		requests += 1;
		let parsed = {};
		try { parsed = JSON.parse(body || "{}"); } catch { /* recorded as an empty body */ }
		bodies.push(parsed);

		const looping = requests <= REPEATS;
		const chunk = (delta, finish = null) => `data: ${JSON.stringify({
			id: "chatcmpl-probe", object: "chat.completion.chunk", created: 1, model: parsed.model,
			choices: [{ index: 0, delta, finish_reason: finish }],
		})}\n\n`;
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (!looping) {
			res.end(chunk({ role: "assistant" }) + chunk({ content: "done" }) + chunk({}, "stop") + "data: [DONE]\n\n");
			return;
		}
		res.end(
			chunk({
				role: "assistant",
				tool_calls: [{ index: 0, id: `call-${requests}`, type: "function", function: { name: "bash", arguments: "" } }],
			})
			+ chunk({ tool_calls: [{ index: 0, function: { arguments: TOOL_ARGS } }] })
			+ chunk({}, "tool_calls")
			+ "data: [DONE]\n\n",
		);
	});
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const agentDir = join(work, "agent");
mkdirSync(agentDir, { recursive: true });
writeFileSync(join(agentDir, "models.json"), JSON.stringify({
	providers: {
		[PROVIDER]: {
			baseUrl: `${origin}/v1`,
			api: "openai-completions",
			apiKey: "probe-key",
			models: [{ id: MODEL, reasoning: false, input: ["text"], contextWindow: 8192 }],
		},
	},
}));
const mapPath = join(work, "delegate-repeat.json");
writeFileSync(mapPath, JSON.stringify(MAP));

/**
 * One real `pi`, one recorded run. Returns the request bodies it sent.
 *
 * Load-bearing, both copied from `wire-proof-role-temperature.mjs`: stdin must be
 * closed (print mode reads piped stdin to EOF, so an open pipe never starts the
 * run), and the spawn must be async (the fake endpoint lives in THIS process, so
 * a blocking spawn would freeze the loop that answers it).
 */
async function runPi({ extension, map }) {
	requests = 0;
	bodies = [];
	const args = ["--no-session", "--no-extensions", "--no-skills", "--print",
		"--model", `${PROVIDER}/${MODEL}`, "run `echo meow` again and again until I say stop"];
	if (extension) args.unshift("--extension", extension);
	const { stdout, stderr } = await new Promise((resolve, reject) => {
		const child = spawn("pi", args, {
			cwd: work,
			env: {
				...process.env,
				PI_CODING_AGENT_DIR: agentDir,
				DELEGATE_REPEAT_CONFIG: map ? mapPath : join(work, "no-map.json"),
			},
			stdio: ["pipe", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (chunk) => { out += chunk; });
		child.stderr.on("data", (chunk) => { err += chunk; });
		const timer = setTimeout(() => { child.kill("SIGKILL"); }, 180_000);
		child.stdin.end();
		child.on("error", reject);
		child.on("close", () => { clearTimeout(timer); resolve({ stdout: out, stderr: err }); });
	});
	if (bodies.length === 0) {
		throw new Error(`pi sent no request.\nstdout: ${stdout.slice(-800)}\nstderr: ${stderr.slice(-800)}`);
	}
	return { bodies: [...bodies], stderr, stdout };
}

/** The tool results the model was shown, in the order the last request carried them. */
const toolResults = (run) => (run.bodies.at(-1).messages ?? [])
	.filter((m) => m.role === "tool")
	.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));

let fails = 0;
const ok = (name, cond, extra = "") => {
	console.log(`${cond ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
	if (!cond) fails++;
};

try {
	const control = await runPi({ extension: null, map: true });
	// REPEATS tool-call turns, then the endpoint finally answers in text: one more
	// request than calls, in a run nothing interrupted.
	ok(`control, no extension: the identical call repeats ${REPEATS} times (${REPEATS + 1} requests) — nothing on this box stops a looping child today`,
		control.bodies.length === REPEATS + 1, `${control.bodies.length} requests`);
	ok("…and no warning or refusal reached the model",
		!JSON.stringify(control.bodies).includes("delegate-repeat-guard"));

	const guarded = await runPi({ extension: shim, map: true });
	const results = toolResults(guarded);
	ok(`the reviewer shim stops the run at stop+1 (${MAP.reviewer.stop + 1} requests, not ${REPEATS})`,
		guarded.bodies.length === MAP.reviewer.stop + 1, `${guarded.bodies.length} requests`);
	ok("calls 1 and 2 ran clean — a retry is not a loop",
		!/#3/.test(results[0] ?? "") && !/#3/.test(results[1] ?? ""), JSON.stringify(results[0] ?? "").slice(0, 120));
	ok("call 3's RESULT carries the warning (that is where the model reads)",
		/identical call #3 in a row/.test(results[2] ?? ""), JSON.stringify(results[2] ?? "").slice(0, 200));
	ok("call 4 warns again, and neither warning refused the call it rode on",
		/identical call #4 in a row/.test(results[3] ?? "") && !/— refused/.test(results[2] ?? ""),
		JSON.stringify(results[3] ?? "").slice(0, 160));
	ok("call 5 is refused, and the refusal is the result the model sees",
		/delegate-repeat-guard\/reviewer/.test(results[4] ?? "") && /refused/.test(results[4] ?? ""),
		JSON.stringify(results[4] ?? "").slice(0, 220));
	ok("the refusal asks for the report instead of another call",
		/final report/.test(results[4] ?? ""));
	// `terminate` ends the agent loop at the blocked call, so call 6's refusal is
	// never sent back to the endpoint: the last request carries results for calls
	// 1-5 and nothing after it. That absence IS the claim.
	ok("call 6 was refused and ended the run — its result was never sent, and the endpoint never got to answer in text",
		results.length === MAP.reviewer.stop && !guarded.stdout.includes("done"),
		`${results.length} results sent; stdout ${JSON.stringify(guarded.stdout.trim().slice(0, 80))}`);

	const open = await runPi({ extension: shim, map: false });
	ok("no map file: the loop runs on exactly as in the control (fail open, not fail the run)",
		open.bodies.length === control.bodies.length, `${open.bodies.length} requests`);
	ok("…and the child says out loud that the role is unguarded",
		/delegate-repeat-guard/.test(open.stderr) && /unguarded/.test(open.stderr),
		JSON.stringify(open.stderr.trim().slice(-160)));
} finally {
	server.close();
	rmSync(work, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : "\nthe warning and the refusal reach the model, and the ignored refusal ends the run");
process.exit(fails ? 1 : 0);
