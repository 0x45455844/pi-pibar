/**
 * WIRE PROOF — the map's number is what leaves the box. Not part of the gate.
 *
 * The unit suite pins the handler; this pins the claim the handler is there for:
 * that a `before_provider_request` rewrite reaches the socket, and that the value
 * it sends is the one `delegate-temperature.json` says for that role. It stands up
 * a fake `openai-completions` endpoint that RECORDS the temperature of every body
 * it is sent, points a scratch `PI_CODING_AGENT_DIR` at it, and runs a real `pi`
 * five ways:
 *
 *   1. no extension            -> the provider's declared number (the control)
 *   2. the reviewer's shim     -> the map's number for `reviewer`
 *   3. the shim, map missing   -> the provider's number again, in SILENCE (absence is the provider-first default)
 *   4. the shim, map omitting the role -> the provider's number again, in silence
 *   5. the shim, map naming the role, `DELEGATE_TEMPERATURE` on the child's env
 *      -> the invocation's number: it beats the role line, and dies with the child
 *
 * Case 1 is the whole point of the run: without it, a pass in case 2 could mean
 * the provider never sent a number at all. This is the measurement (0.66 without /
 * 0.23 with), kept as a command so the recipe stops living in a `$TMPDIR` script that
 * macOS reaps after three days.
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
/** What the fake provider declares — deliberately far from any role's number. */
const PROVIDER_TEMPERATURE = 0.66;
const MAP = { reviewer: 0.23 };

const here = fileURLToPath(new URL(".", import.meta.url));
const shim = join(here, "../extensions/role-temperature-reviewer.ts");
const work = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "role-temp-wire-"));

const sent = [];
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
		let parsed = {};
		try { parsed = JSON.parse(body || "{}"); } catch { /* recorded as an empty body */ }
		sent.push(parsed);
		const text = "meow";
		if (parsed.stream) {
			const chunk = (delta, finish = null) => `data: ${JSON.stringify({
				id: "chatcmpl-probe", object: "chat.completion.chunk", created: 1, model: parsed.model,
				choices: [{ index: 0, delta, finish_reason: finish }],
			})}\n\n`;
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(chunk({ role: "assistant" }) + chunk({ content: text })
				+ chunk({}, "stop") + "data: [DONE]\n\n");
			return;
		}
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({
			id: "chatcmpl-probe", object: "chat.completion", created: 1, model: parsed.model,
			choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
			usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
		}));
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
			models: [{ id: MODEL, reasoning: false, input: ["text"], contextWindow: 8192,
				samplingParams: { temperature: PROVIDER_TEMPERATURE, top_p: 0.95 } }],
		},
	},
}));
const mapPath = join(work, "delegate-temperature.json");
writeFileSync(mapPath, JSON.stringify(MAP));
/** A map that exists but omits `reviewer` — the omitted-role arm of the default. */
const omitPath = join(work, "delegate-temperature-omit.json");
writeFileSync(omitPath, JSON.stringify({ scout: 0.31 }));

/**
 * One real `pi`, one recorded request. Returns the body it sent.
 *
 * TWO things here are load-bearing, both walked into:
 * - **stdin must be closed.** In print mode pi reads piped stdin to EOF
 *   (`main.js:52-70, 782-786`), so a child whose stdin is an open pipe never
 *   starts: the first version of this file hung until its timeout and reported
 *   `spawnSync pi ETIMEDOUT` with no output at all. pi-delegator does the same
 *   thing for the same reason (`runner.ts:800`, `stdin.end("go\n")`).
 * - **async, not synchronous.** The fake endpoint lives in THIS process, so a
 *   blocking spawn would freeze the event loop and the endpoint could never
 *   answer.
 */
async function runPi({ extension, map, invocation }) {
	const before = sent.length;
	const args = ["--no-session", "--no-extensions", "--no-skills", "--print",
		"--model", `${PROVIDER}/${MODEL}`, "say hi"];
	if (extension) args.unshift("--extension", extension);
	const mapFile = map ?? join(work, "no-map.json");
	const { stdout, stderr } = await new Promise((resolve, reject) => {
		const child = spawn("pi", args, {
			cwd: work,
			env: {
				...process.env,
				PI_CODING_AGENT_DIR: agentDir,
				DELEGATE_ROLE_TEMPERATURE_CONFIG: mapFile,
				...(invocation === undefined ? {} : { DELEGATE_TEMPERATURE: invocation }),
			},
			stdio: ["pipe", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (chunk) => { out += chunk; });
		child.stderr.on("data", (chunk) => { err += chunk; });
		const timer = setTimeout(() => { child.kill("SIGKILL"); }, 120_000);
		child.stdin.end();
		child.on("error", reject);
		child.on("close", () => { clearTimeout(timer); resolve({ stdout: out, stderr: err }); });
	});
	const bodies = sent.slice(before);
	if (bodies.length === 0) {
		throw new Error(`pi sent no request.\nstdout: ${stdout.slice(-800)}\nstderr: ${stderr.slice(-800)}`);
	}
	return { body: bodies[0], stderr };
}

let fails = 0;
const ok = (name, cond, extra = "") => {
	console.log(`${cond ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
	if (!cond) fails++;
};

try {
	const control = await runPi({ extension: null, map: mapPath });
	ok(`no extension: the wire carries the provider's ${PROVIDER_TEMPERATURE} (the control — without it the next line proves nothing)`,
		control.body.temperature === PROVIDER_TEMPERATURE, `sent ${control.body.temperature}`);

	const dialled = await runPi({ extension: shim, map: mapPath });
	ok(`the reviewer shim: the wire carries the map's ${MAP.reviewer}`,
		dialled.body.temperature === MAP.reviewer, `sent ${dialled.body.temperature}`);
	ok("…and the rest of the sampling still travels (a rewrite that dropped top_p would change sampling twice over)",
		dialled.body.top_p === 0.95, `sent top_p ${dialled.body.top_p}`);
	ok("the model still travels", dialled.body.model === MODEL, `sent ${dialled.body.model}`);

	const open = await runPi({ extension: shim, map: null });
	ok("no map file: the wire carries the provider's number, and the child says NOTHING — absence is the provider-first default",
		open.body.temperature === PROVIDER_TEMPERATURE && !/role-temperature/.test(open.stderr),
		`sent ${open.body.temperature}; stderr ${JSON.stringify(open.stderr.trim().slice(-140))}`);

	const omitted = await runPi({ extension: shim, map: omitPath });
	ok("a map that omits the role: the wire carries the provider's number, and the child says NOTHING",
		omitted.body.temperature === PROVIDER_TEMPERATURE && !/role-temperature/.test(omitted.stderr),
		`sent ${omitted.body.temperature}; stderr ${JSON.stringify(omitted.stderr.trim().slice(-140))}`);

	const invocation = await runPi({ extension: shim, map: mapPath, invocation: "0.91" });
	ok("the invocation's number rides the child's env onto the wire, beating the map's line for the role",
		invocation.body.temperature === 0.91, `sent ${invocation.body.temperature}`);
} finally {
	server.close();
	rmSync(work, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : "\nthe provider's number is the wire default, the named role's delta rides over it, the invocation's env number rides over both, and absence is silent");
process.exit(fails ? 1 : 0);
