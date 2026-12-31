/**
 * Delegate repeat guard — a delegate that calls the same thing twice is stuck.
 *
 * The gap this closes: `session-runaway-guard.ts` watches LENGTH stops (a
 * completion that spent the whole output budget on thinking), and nothing in any
 * profile ever inspected a tool call. So a child that issues the identical call
 * over and over — same tool, same arguments, therefore the same result — had no
 * threshold at all: it burns turns until `deadlineMs`, and the parent reads a
 * timeout where a loop happened. The wall clock cannot separate the two (the
 * recorded deaths sit at 5.8–79 m, INSIDE the honest clean range — the bounds
 * `tests/sd-profile-parity.test.mjs` pins), so the stop has to be on the
 * repetition itself.
 *
 * WHY CONSECUTIVE, NOT COUNTED-OVER-THE-RUN: measured over the 239 recorded
 * sessions on this box that made tool calls (~24k calls, longest 523 calls),
 * 234 never repeated a call back-to-back, 4 reached 2, and exactly 1 reached 3 —
 * and that one was `delegate(action:"wait", runId:…)` polling, which a child
 * cannot do (no profile lists the `delegate` tool). The same call reappearing
 * LATER in a run is normal work (up to 8 times in one session, 4 inside any
 * 12-call window), so a window rule would fire on productive runs — which is the
 * exact mistake the wall-clock cap was almost made of. A run of identical calls
 * is the signal; anything wider is noise.
 *
 * THREE VERDICTS, NOT TWO: `warn` annotates the RESULT of the call that tripped
 * the threshold, so the nudge lands where the model is already looking and the
 * call still runs; `block` refuses the call and Pi delivers the reason to the
 * model as an error tool result (`pi-agent-core/agent-loop.js:514`), which leaves
 * the child one turn to write its report; `terminate` ends the run, and it is
 * armed only AFTER a block has already been ignored — a model that repeats an
 * identical call once it has been told not to is not going to read a second
 * notice, and every further turn is a model call on an engine somebody else
 * wanted. Terminating at the FIRST block would end the loop at the blocked tool
 * call with no final text, and the conductor would report `missing_terminal_answer`
 * — our own stop, misnamed, with the report thrown away.
 *
 * THE NUMBERS ARE DATA, PER ROLE: `delegate-repeat.json` in pibar's config
 * home (`$PIBAR_HOME/config/`; pibar injects `DELEGATE_REPEAT_CONFIG` into
 * every leg's env — the agent dir is only a fallback for non-pibar launches),
 * one entry per role — the same shape and the same
 * reasoning as the temperature map in `./role-temperature.ts`, including the shim
 * per role: the conductor launches the leg with `--no-extensions
 * --extension <path>` and passes no role name in the environment, so the file the
 * profile loads is the only thing in a child that says which role it is. A value
 * is read once per process: a run must not change its own threshold mid-flight.
 *
 * NOT DECLARED IN `package.json` `pi.extensions`, and that is load-bearing: pibar
 * is declared in the box's `settings.json`, so the manifest is what would put a
 * file in every PARENT session, and a parent has no role.
 * A human session repeating a command is the user watching their own screen; this
 * guard exists because nobody is watching a child.
 *
 * FAILS OPEN AND SAYS SO: no file, unparsable JSON, a role the map does not name,
 * a value that is not a usable pair of integers → no guard, and ONE line to
 * stderr, never a throw. That is the status quo, which is what this box ran with
 * until now; a broken config must not kill a run that was going to answer. The
 * door is `tests/sd-profile-parity.test.mjs` in this repo, which refuses a
 * live profile with no usable entry and no shim, so the gap is caught at the gate
 * rather than at the next loop that runs to its deadline.
 *
 * ONE MESSAGE, SEVERAL CALLS: Pi preflights the sibling tool calls of one assistant message
 * sequentially, so a batch of identical calls is counted in order and the refusal lands
 * mid-batch. A refusal ends the run only when EVERY finalized result in that batch was
 * refused, so a batch that also carries a different call keeps going — and every further
 * identical call is refused while the counter never resets. The loop cannot escape; at worst
 * it arrives one batch later, with calls that never executed.
 *
 * WHAT IT DOES NOT FIX, stated so nobody re-derives it: a loop that varies its
 * arguments (`read` the same file at 40 different offsets, a `bash` command with
 * a timestamp appended) is not identical and is not caught — that is a
 * semantic-loop detector, and nothing in the record separates it from research.
 * Nor does it watch a child that issues NO tool call and just talks: that is the
 * runaway guard's length stop.
 */

import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { agentDir } from "./agent-dir.ts";

/** What the owner edits. Kept beside the other box dials, not in this repo. */
const mapPath = () =>
	process.env.DELEGATE_REPEAT_CONFIG || join(agentDir(), "delegate-repeat.json");

export type RepeatLimits = {
	/** Identical calls in a row before the result carries a warning. */
	warn: number;
	/** Identical calls in a row before the call is refused. */
	stop: number;
};

export type RepeatVerdict = "run" | "warn" | "block" | "terminate";

/**
 * The rule, kept apart from the transport so the suite can drive it directly:
 * the role's pair, or `undefined` for "say nothing and let the run loop".
 *
 * The bounds are arithmetic, not taste: `warn` at 1 would annotate the FIRST
 * call of every kind, and `stop <= warn` would refuse a call before it was ever
 * warned about. Where a threshold should sit against the measured distribution is
 * the parity test's assertion, not this function's.
 */
export function limitsFor(map: unknown, role: string): RepeatLimits | undefined {
	if (!map || typeof map !== "object" || Array.isArray(map)) return undefined;
	const entry = (map as Record<string, unknown>)[role];
	if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
	const { warn, stop } = entry as Record<string, unknown>;
	if (typeof warn !== "number" || typeof stop !== "number") return undefined;
	if (!Number.isInteger(warn) || !Number.isInteger(stop)) return undefined;
	if (warn < 2 || stop <= warn) return undefined;
	return { warn, stop };
}

/**
 * A call's identity: the tool plus its arguments, key order and whitespace
 * stripped — `{a:1,b:2}` and `{b:2,a:1}` are the same call, because the tool
 * cannot tell them apart. Digest, not the raw arguments: a `write` input carries
 * a whole file, and the reason string goes to the model.
 */
export function signature(toolName: string, input: unknown): string {
	let canonical: string;
	try {
		canonical = JSON.stringify(input ?? null, stableReplacer);
	} catch {
		canonical = String(input);
	}
	return `${toolName}:${createHash("sha1").update(canonical).digest("hex").slice(0, 12)}`;
}

/** Serialize with object keys sorted, so the digest does not depend on order. */
function stableReplacer(_key: string, value: unknown): unknown {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		const out: Record<string, unknown> = {};
		for (const k of Object.keys(value as Record<string, unknown>).sort()) {
			out[k] = (value as Record<string, unknown>)[k];
		}
		return out;
	}
	return value;
}

/**
 * What to do with the Nth identical call in a row. `terminate` is armed one call
 * past the block on purpose: the block IS the notice, and ignoring it is the
 * evidence that a notice will not work.
 */
export function decide(run: number, limits: RepeatLimits): RepeatVerdict {
	if (run > limits.stop) return "terminate";
	if (run === limits.stop) return "block";
	if (run >= limits.warn) return "warn";
	return "run";
}

/** The line appended to a warned call's result — the model's only nudge that runs. */
export function warnText(role: string, toolName: string, sig: string, run: number, limits: RepeatLimits) {
	return (
		`[delegate-repeat-guard/${role}] This is identical call #${run} in a row ` +
		`(${toolName}, args ${sig.slice(-12)}) — same tool, same arguments, so the result cannot change. ` +
		`Change something (different arguments, a different tool, a different file), or stop and report ` +
		`what you have. It is refused at ${limits.stop} in a row.`
	);
}

/** The reason Pi hands the model as the blocked call's error result. */
export function blockReason(
	role: string,
	toolName: string,
	sig: string,
	run: number,
	limits: RepeatLimits,
	terminated: boolean,
) {
	const who = `delegate-repeat-guard/${role}: ${toolName}, args ${sig.slice(-12)}, identical call #${run} in a row`;
	return terminated
		? `${who} — refused, and the run stops here. The call was already refused at ${limits.stop} ` +
				`in a row and issued again anyway, so no further tool call will execute. The transcript holds ` +
				`what ran before this point.`
		: `${who} — refused. A repeated call cannot produce a result the previous one did not, so this ` +
				`loop has no exit. Do not call a tool again: write your final report now, naming what you ` +
				`checked and what you could not determine.`;
}

export type RepeatGuardOptions = {
	/** Overridable so a suite drives a fixture map instead of this box's. */
	mapPath?: () => string;
	/** Overridable for the same reason; defaults to stderr. */
	warn?: (message: string) => void;
};

/** Structural view of the events this file touches — no host import at runtime. */
type ToolCallEvent = { toolName: string; toolCallId: string; input?: unknown };
type ToolResultEvent = {
	toolCallId: string;
	content?: unknown[];
	structuredContent?: unknown;
};

/**
 * Build the extension for ONE role. Each `delegate-repeat-guard-<role>.ts` shim
 * calls this with its own name and nothing else.
 */
export function delegateRepeatGuard(role: string, options: RepeatGuardOptions = {}) {
	const where = options.mapPath ?? mapPath;
	const warn = options.warn ?? ((message: string) => console.error(`[delegate-repeat-guard] ${message}`));

	/** Read once per process: a run must not move its own threshold mid-flight. */
	let read = false;
	let limits: RepeatLimits | undefined;
	/** One warning per process, not once per call — a run makes many. */
	let spoken = false;
	/** Calls whose result carries the warning: id → what to say, cleared on delivery. */
	const flagged = new Map<string, { toolName: string; sig: string; run: number }>();

	const load = (): RepeatLimits | undefined => {
		if (read) return limits;
		read = true;
		const path = where();
		const silent = (message: string) => {
			limits = undefined;
			if (!spoken) {
				spoken = true;
				warn(message);
			}
			return undefined;
		};
		if (!existsSync(path)) {
			return silent(`no map at ${path}: role "${role}" runs unguarded (an identical call may repeat to the deadline)`);
		}
		let map: unknown;
		try {
			map = JSON.parse(readFileSync(path, "utf8"));
		} catch (error) {
			return silent(
				`${path} is not readable JSON (${error instanceof Error ? error.message : String(error)}): ` +
					`role "${role}" runs unguarded`,
			);
		}
		const value = limitsFor(map, role);
		if (value === undefined) {
			const keys = map && typeof map === "object" && !Array.isArray(map)
				? Object.keys(map as Record<string, unknown>).join(", ") || "(empty)"
				: "not an object";
			return silent(
				`${path} has no usable {"warn":N,"stop":M} for role "${role}" (it names: ${keys}) — add a line, ` +
					`or this role stays unguarded`,
			);
		}
		limits = value;
		return value;
	};

	return function delegateRepeatGuardExtension(pi: any): void {
		/** The last call seen and how many times in a row. Reset by any difference. */
		let last: string | undefined;
		let run = 0;

		pi.on("tool_call", (event: ToolCallEvent) => {
			const pair = load();
			if (!pair) return undefined;
			const sig = signature(event.toolName, event.input);
			run = sig === last ? run + 1 : 1;
			last = sig;
			const verdict = decide(run, pair);
			if (verdict === "run") return undefined;
			if (verdict === "warn") {
				flagged.set(event.toolCallId, { toolName: event.toolName, sig, run });
				return undefined;
			}
			return {
				block: true,
				reason: blockReason(role, event.toolName, sig, run, pair, verdict === "terminate"),
				...(verdict === "terminate" ? { terminate: true } : {}),
			};
		});

		pi.on("tool_result", (event: ToolResultEvent) => {
			const hit = flagged.get(event.toolCallId);
			if (hit === undefined) return undefined;
			flagged.delete(event.toolCallId);
			const content = Array.isArray(event.content) ? event.content : [];
			// A patch replaces `content` wholesale, so the blocks that were there are
			// carried; `structuredContent` is passed through rather than dropped, since
			// the result is the same data plus one line.
			return {
				content: [
					...content,
					{ type: "text", text: warnText(role, hit.toolName, hit.sig, hit.run, limits as RepeatLimits) },
				],
				...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
			};
		});
	};
}
