/**
 * Role temperature — an OPTIONAL per-role delta over the provider's card number.
 *
 * THE CARD OWNS THE DEFAULT. `models.json` declares `samplingParams` per MODEL —
 * the number the model's own card says — and a model is a provider fact shared by
 * everyone who points at it: this box's own human sessions, every delegate
 * profile, and whatever the box that serves the engine decides to load next. So
 * the card's number is the authoritative default for every run, delegate
 * included. `delegate-temperature.json` holds only DELTAS: a number for a role
 * that must be served differently from the card, winning over the card on every
 * model that role talks to. A role with no line is not a gap — it is the default,
 * served at the card's number, and the shim says NOTHING about it. Moving the
 * card itself to get a role's number would move it for the next human prompt
 * too, which is why a delta is a per-child payload rewrite and never a disk edit.
 *
 * ONE MAP, ONE PLACE: `delegate-temperature.json` in pibar's config home
 * (`$PIBAR_HOME/config/`; pibar injects `DELEGATE_ROLE_TEMPERATURE_CONFIG`
 * into every leg's env — the agent dir is only a fallback for non-pibar
 * launches). Flat `{"<role>": <number>}`, one OPTIONAL
 * line per role, edited and committed by the owner whenever he feels like it. It
 * is deliberately NOT a constant in this file: the map OUTLIVES this mechanism —
 * when a per-profile `sampling` field lands upstream, the reader moves and the
 * file, the numbers themselves, does not.
 *
 * THE INVOCATION'S NUMBER, AND IT DIES WITH THE RUN. `DELEGATE_TEMPERATURE` in
 * the child's environment is an invocation-scoped number: the carrier IS the
 * non-stickiness — env dies with the process, so there is nothing to reset and
 * nothing to forget to reset. Precedence is invocation > role line > provider's
 * dial: a valid number in [0, 2] rewrites the payload for THIS child's whole
 * run whatever the map says; unset or empty falls through to the role line; a
 * value that is neither is refused with ONE stderr line of its own — the same
 * policy a broken delta gets, its own flag so a broken env never silences a
 * broken map's line — and falls through too, never a throw. Which carrier puts
 * the number on the child is each arm's business (a pibar leg carries only what
 * SD_LINE names; the delegate-tool child inherits its parent's env); this file
 * only reads.
 *
 * WHY A REQUEST REWRITE AND NOT A CONFIG EDIT: a guard that rewrote
 * `models.json` before each launch and restored it after was measured and
 * rejected — the file is tracked so every launch dirties the tree, the lane is shared with this box's
 * own sessions, two background `start` runs race on one field with nothing to
 * lock them, and the restore is exactly the step a killed run never executes.
 * `before_provider_request` fires after the provider built the payload and
 * replaces it when a handler returns one (`runner.js:1074-1101`), so this
 * changes the field for THIS child only: nothing on disk moves, and there is no
 * restore to fail.
 *
 * EVERY DELEGATE SHAPE, NOT ONE PROFILE. Each role gets a three-line shim
 * (`role-temperature-<role>.ts`) that binds its name to this factory, and each
 * profile's `extensions` names its own shim — on this box, pibar's
 * `profiles/sd.json` names the reviewer's. That is what
 * makes the map addressable from inside a child: the conductor launches the leg
 * with `--no-extensions --extension <path>` and passes NO role name in the
 * environment, so the file the profile loads is the only thing that says which
 * role this is. The
 * consequence worth knowing: the number applies to a leg on this box's own
 * engine — the role wins over the engine, which is the whole point.
 *
 * NOT DECLARED IN `package.json` `pi.extensions`, and that is load-bearing: pibar
 * is declared in the box's `settings.json`, so the manifest is what would put a
 * file in every PARENT session, and a parent has no role.
 * A human session keeps the provider's dial. An explicit manifest also switches
 * off the conventional `extensions/` scan (`package-manager.js:2025-2032`), so
 * these files are loaded by nobody except a leg whose profile names one.
 *
 * FAILS OPEN — AND SPEAKS ONLY OF A BROKEN DELTA, NEVER OF AN ABSENT ONE. A role
 * the map does not name, or a map that does not exist, is the provider-first
 * DEFAULT: the card's number goes out and nothing is said. What still gets ONE
 * line to stderr — each domain its own line, never collapsed into another: an
 * unparsable or non-object map, a role the map names with
 * a value that is not a number in [0, 2], and an invocation value that is not a
 * number in [0, 2] — never a throw, because a broken dial
 * must not kill a run that was going to answer anyway; the delta is refused and
 * the card's number goes out. But that line reaches the delegate outcome only on
 * a failed run (a successful outcome carries no `stderr` field), so on a run that
 * finishes the warning is collected and dropped. The DOOR for map shape
 * is `tests/sd-profile-parity.test.mjs` in this repo: a stale or typo'd key,
 * a quoted number, caught at the gate instead of at a run that was going to
 * succeed anyway.
 *
 * WHEN IT STARTS APPLYING: a leg reads the map at its own startup, so editing a
 * MAP value needs nothing — the next leg picks it up. Editing which shim a profile
 * names needs the next launch: the conductor reads `profiles/sd.json` per ask.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { agentDir } from "./agent-dir.ts";

/** What the owner edits. Kept next to the other box dials, not in this repo. */
const mapPath = () =>
	process.env.DELEGATE_ROLE_TEMPERATURE_CONFIG || join(agentDir(), "delegate-temperature.json");

/** A sampling temperature pi would send. Bounds are the provider's, not ours. */
const isTemperature = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 2;

/** The invocation-scoped carrier. Env dies with the child: non-stickiness is structural. */
const INVOCATION_ENV = "DELEGATE_TEMPERATURE";

/**
 * The rule, kept apart from the transport so the suite can drive it directly:
 * the role's number, or `undefined` for "say nothing and let the provider win".
 */
export function temperatureFor(map: unknown, role: string): number | undefined {
	if (!map || typeof map !== "object" || Array.isArray(map)) return undefined;
	const value = (map as Record<string, unknown>)[role];
	return isTemperature(value) ? value : undefined;
}

export type RoleTemperatureOptions = {
	/** Overridable so a suite drives a fixture map instead of this box's. */
	mapPath?: () => string;
	/** Overridable for the same reason; defaults to stderr. */
	warn?: (message: string) => void;
};

/**
 * Build the extension for ONE role. Each `role-temperature-<role>.ts` shim calls
 * this with its own name and nothing else.
 */
export function roleTemperature(role: string, options: RoleTemperatureOptions = {}) {
	const where = options.mapPath ?? mapPath;
	const warn = options.warn ?? ((message: string) => console.error(`[role-temperature] ${message}`));

	/** Read once per process: a run must not change temperature mid-flight. */
	let read = false;
	let map: unknown;
	/** One warning per process, not one per request — a run makes many. */
	let spoken = false;
	/**
	 * The invocation's OWN flag: a broken env and a broken map are two independent
	 * problems, and one flag collapsing them into a single line hides each.
	 */
	let invocationSpoken = false;

	/**
	 * The invocation's number, read once like the map: stable for the whole run.
	 * Unset or empty is the absence default — silent, fall through to the role
	 * line. Present but not a number in [0, 2] is a broken delta and gets the
	 * one stderr line — refused, and fall through too.
	 */
	let invocationRead = false;
	let invocation: number | undefined;
	const invocationNumber = (): number | undefined => {
		if (invocationRead) return invocation;
		invocationRead = true;
		const raw = process.env[INVOCATION_ENV];
		if (raw === undefined || raw.trim() === "") return undefined;
		const value = Number(raw);
		if (isTemperature(value)) {
			invocation = value;
		} else if (!invocationSpoken) {
			invocationSpoken = true;
			warn(`${INVOCATION_ENV}="${raw}" is not a number in [0, 2]`
				+ `: the invocation's number is refused, and the role line, then the provider's, go out`);
		}
		return invocation;
	};

	const load = (): unknown => {
		if (read) return map;
		read = true;
		const path = where();
		if (!existsSync(path)) {
			// No map is not a failure: the map is optional, and every role keeps its
			// model's card number. The provider-first default is said nothing.
			return undefined;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(path, "utf8"));
		} catch (error) {
			if (!spoken) {
				spoken = true;
				warn(`${path} is not readable JSON (${error instanceof Error ? error.message : String(error)})`
					+ `: no delta is served — every role keeps the provider's number`);
			}
			return undefined;
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			if (!spoken) {
				spoken = true;
				warn(`${path} parsed but is not an object: no delta is served — every role keeps the provider's number`);
			}
			return undefined;
		}
		map = parsed;
		// A role the map does not name is the provider-first default: silent. A role
		// it DOES name with an unusable value is a broken delta: said, once.
		const value = (parsed as Record<string, unknown>)[role];
		if (value !== undefined && !isTemperature(value) && !spoken) {
			spoken = true;
			warn(`${path} names role "${role}" but its value is not a number in [0, 2]`
				+ `: the delta is refused and the provider's number goes out`);
		}
		return map;
	};

	return function roleTemperatureExtension(pi: any): void {
		pi.on("before_provider_request", (event: { payload?: unknown }) => {
			const payload = event.payload as Record<string, unknown> | undefined;
			if (!payload || typeof payload !== "object") return undefined;
			// Invocation > role line > provider's dial. The map is consulted only
			// when the invocation says nothing — a valid number never reads a
			// broken map, and a broken map never mutes a valid number.
			const value = invocationNumber() ?? temperatureFor(load(), role);
			if (value === undefined) return undefined;
			// Returning a value REPLACES the payload for every later handler, so a
			// payload that already carries the number is left alone.
			if (payload.temperature === value) return undefined;
			return { ...payload, temperature: value };
		});
	};
}
