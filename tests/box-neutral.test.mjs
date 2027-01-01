/**
 * The box-neutrality pin: a published skill carries no box.
 *
 * A skill ships to every box that installs this package. The owner's name,
 * this box's designated engines, the retired remote route, and hardcoded
 * install paths belong to the box, never to the component — the skill
 * states the mechanisms, pibar resolves the rest.
 * Fails when any SKILL.md names them. Prose elsewhere (README) is held to the
 * same rule by review, not by this grep.
 *
 * This pin is a named-residue fence, not a semantic proof: it fences the
 * divorce residue classes below. A new phrasing that passes is review's
 * job only if it appears in a SKILL.md — hypothetical variants are not
 * defects, and widening this parser to chase them is fix-by-expansion.
 *
 * Run:  npm test
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// This repo's box identifiers: the owner, the boxes, and the engines this box
// designates or retired. A SKILL.md naming any of them carries a box inside a
// published component.
const BOX_TOKENS = [
	{ re: /dykzei/i, what: "owner name" },
	{ re: /\bM2\b/, what: "box name" },
	{ re: /\bM5\b/, what: "box name" },
	{ re: /nemotron/i, what: "designated engine" },
	{ re: /kapitsa/i, what: "designated engine" },
	{ re: /mlxvlm/i, what: "designated engine" },
	{ re: /splash/i, what: "designated engine" },
	{ re: /~\/\.pi-pkgs|\/Users\//, what: "install-path hardcode" },
	{ re: /`delegate` tool|remote delegate/i, what: "retired remote route" },
	// Route-policy contract (sentence-level, not a verb list): a
	// sentence that puts a standalone box together with a route
	// object (route, ED, engine, reviewer, model, leg, or a
	// qualified pair; a bare "pair" is not a route object) and
	// carries no operational verb (dispatches, routes, runs,
	// starts, stops, serves, boots, loads, restores, completes,
	// drives, checks, reads, writes, prints, reports, answers)
	// decides the route. Operational sentences move hardware and
	// pass; "same-box" is hyphenated and is not a box subject.
	// This fences the residue classes the divorce removed; new
	// shapes are review's job, not this pin's.
	{ re: /\bdesignated\b/i, what: "designated-pair route policy" },
	{ re: /\bbox'?s? (?:agent )?(?:inventory|declaration)\b/i, what: "box-owned inventory/declaration" },
	{ re: /\binventory\b[^.\n]{0,50}\broute\b/i, what: "inventory route policy" },
];

/**
 * A route decision, per clause: a decision verb (chooses/picks/
 * selects/assigns/allocates/decides/determines/appoints/nominates/
 * designates/routes) whose route object (reviewer/ED/model/leg pair,
 * route, ED, engine, reviewer, model, leg) follows with no content
 * noun between — "chooses the experienced reviewer pair" decides,
 * "selects a port when the route completes" does not (the verb's
 * object is the port). "Routes" + a bare "route" is routing traffic,
 * not a decision. A clause suppressed by an operational verb
 * governing an engine/port object does not undo a decision in
 * another clause. This fences the residue classes the divorce
 * removed; new shapes are review's job, not this pin's.
 */
const CONTENT_NOUNS = new Set([
	"port", "ports", "engine", "engines", "leg", "legs", "model", "models",
	"reviewer", "route", "pair", "file", "files", "line", "lines", "turn",
	"turns", "second", "seconds", "round", "rounds", "session", "sessions",
	"window", "pane", "state", "log", "job", "jobs", "id", "ids", "socket",
	"host", "path", "key", "config", "profile", "prompt", "brief", "result",
	"record",
]);
function clauseIsDecision(clause) {
	// Suppression: an operational verb governing an engine/port object,
	// with no content noun between — the clause moves hardware and
	// decides nothing.
	for (const m of clause.matchAll(/\b(dispatches|routes|runs|starts|stops|serves|boots|loads|restores|completes|drives|checks|reads|writes|prints|reports|answers)\b/gi)) {
		const rest = clause.slice(m.index + m[0].length);
		const obj = /\b(engine|port)\b/i.exec(rest.slice(0, 40));
		if (!obj) continue;
		const between = rest.slice(0, obj.index).toLowerCase().split(/\s+/).filter(Boolean);
		if (!between.some((w) => CONTENT_NOUNS.has(w.replace(/[^a-z]/g, "")))) return false;
	}
	// Decision: a decision verb whose object span reaches a route
	// object. The span walks tokens, skipping function words and
	// adjectives; a content noun ends the span unless it is a
	// coordinated object ("chooses a port and ED"). "Routes" + a
	// bare "route" is routing traffic, not a decision.
	for (const m of clause.matchAll(/\b(chooses|picks|selects|assigns|allocates|decides|determines|appoints|nominates|designates|routes)\b/gi)) {
		const toks = clause.slice(m.index + m[0].length).split(/\s+/).filter(Boolean);
		for (let i = 0; i < toks.length; i++) {
			const w = toks[i].toLowerCase().replace(/[^a-z]/g, "");
			if (/^(reviewer pair|ED pair|model pair|leg pair|route|ED|engine|reviewer|model|leg)$/i.test(toks[i])) {
				if (!(m[1].toLowerCase() === "routes" && toks[i].toLowerCase() === "route")) return true;
				break;
			}
			if (CONTENT_NOUNS.has(w)) {
				if (toks[i + 1]?.toLowerCase() === "and") { i++; continue; }
				break;
			}
		}
	}
	// Object before verb: "which route the box chooses".
	for (const m of clause.matchAll(/\b(?:reviewer pair|ED pair|model pair|leg pair|route|ED|engine|reviewer|model|leg)\b/gi)) {
		const toks = clause.slice(m.index + m[0].length).split(/\s+/).filter(Boolean);
		for (let i = 0; i < toks.length; i++) {
			const w = toks[i].toLowerCase().replace(/[^a-z]/g, "");
			if (/^(chooses|picks|selects|assigns|allocates|decides|determines|appoints|nominates|designates|routes)$/i.test(toks[i])) {
				if (!(toks[i].toLowerCase() === "routes" && m[0].toLowerCase() === "route")) return true;
				break;
			}
			if (CONTENT_NOUNS.has(w)) break;
		}
	}
	return false;
}
const NOUN_WORDS = new Set([
	"route", "routes", "pair", "ed", "engine", "engines", "reviewer", "reviewers",
	"model", "models", "leg", "legs", "port", "ports", "file", "files", "line",
	"lines", "turn", "turns", "second", "seconds", "round", "rounds", "session",
	"sessions", "window", "pane", "state", "log", "job", "jobs", "id", "ids",
	"socket", "host", "path", "key", "config", "profile", "prompt", "brief",
	"result", "record", "january", "february", "march", "april", "may", "june",
	"july", "august", "september", "october", "november", "december",
]);
/** Finite verb in a clause: a main verb, or an auxiliary before a non-noun (a verb form). */
function hasFiniteVerb(clause) {
	if (/\b(chooses|picks|selects|assigns|allocates|decides|determines|appoints|nominates|designates|routes|dispatches|runs|starts|stops|serves|boots|loads|restores|completes|drives|checks|reads|writes|prints|reports|answers)\b/i.test(clause)) return true;
	for (const m of clause.matchAll(/\b(is|are|was|were|be|been|being|has|have|had|does|do|did|will|would|can|could|shall|should|may|might|must)\s+(\w+)/gi)) {
		if (!NOUN_WORDS.has(m[2].toLowerCase().replace(/[^a-z]/g, ""))) return true;
	}
	return false;
}
function isRouteDecision(sentence) {
	if (!/(?:^|\s)box\b/i.test(sentence)) return false;
	// Split on coordination, but a verb-less noun-phrase clause
	// ("and ED") is a coordinated object of the previous clause,
	// not a new clause: merge it back. A clause with its own verb
	// ("and the leg starts", "and dispatches the engine") stands
	// alone, so suppression stays clause-local.
	const parts = sentence.split(/\b(?:and|but|then)\b/i);
	const clauses = [];
	for (const part of parts) {
		// Finite-verb boundary: a main verb, or an auxiliary governing
		// a verb form ("is started", "will open") — an auxiliary
		// before a noun ("the May route") is not a verb. A following
		// token counts as a verb unless it is a known noun (route
		// object, content noun, or month name).
		if (clauses.length && !/\b(chooses|picks|selects|assigns|allocates|decides|determines|appoints|nominates|designates|routes|dispatches|runs|starts|stops|serves|boots|loads|restores|completes|drives|checks|reads|writes|prints|reports|answers)\b/i.test(part) && !hasFiniteVerb(part)) {
			clauses[clauses.length - 1] += " and " + part;
		} else {
			clauses.push(part);
		}
	}
	return clauses.some(clauseIsDecision);
}

function* skillFiles(dir) {
	for (const entry of readdirSync(dir).sort()) {
		const p = join(dir, entry);
		if (entry === ".git" || entry === "node_modules") continue;
		const st = statSync(p);
		if (st.isDirectory()) yield* skillFiles(p);
		else if (entry === "SKILL.md") yield p;
	}
}

test("the pin catches retired-route and install-path residue in fixture text", () => {
	// Regression: a copy carrying the retired route or a hardcoded install
	// path passed the seven-token pin. The matcher must bite on both.
	for (const residue of [
		"python3 ~/.pi-pkgs/pibar/lib/state.py get <record> sd.session_id",
		"Remote — the `delegate` tool (different box)",
		"/Users/dykzei/.pi-pkgs/pibar/lib/state.py",
		"the box's agent inventory states which route runs by default",
		"pibar resolves the ED from the box's declaration",
		"where the box's designated reviewer pair sits below it",
		"The box chooses which route runs by default",
		"The box picks the reviewer pair",
		"the box determines which ED runs",
		"The box assigns the reviewer pair",
		"The box allocates the reviewer pair",
		"The box assigns the model for the leg",
		"The box nominates the reviewer pair",
		"which route the box chooses",
	]) {
		assert.ok(
			BOX_TOKENS.some(({ re }) => re.test(residue)) || isRouteDecision(residue),
			`no pin catches the residue: ${residue}`,
		);
	}
	assert.ok(
		!BOX_TOKENS.some(({ re }) => re.test("python3 <pibar-install>/lib/state.py get <record> sd.session_id")),
		"a token bites the decoupled <pibar-install> form",
	);
	for (const benign of [
		"The skill keeps an inventory of review rounds",
		"the same-box swap is the only route this skill drives",
		"the box stops serving the moment the run starts",
		"The box stops when the route completes",
		"The box selects a port when the route completes",
		"The box picks the pair of ports for the route",
		"The box dispatches the engine for the port",
		"The box selected a port",
		"The box routes the engine for the port",
		"The box routes the primary engine for the port",
		"The box chooses a port and the leg starts",
		"The box chooses a port and the very old and experienced engine is started",
		"The box chooses a port and the May route will open",
		"The box chooses a port and the May route can open",
	]) {
		assert.ok(
			!BOX_TOKENS.some(({ re }) => re.test(benign)) && !isRouteDecision(benign),
			`a pin bites benign text: ${benign}`,
		);
	}
	for (const decision of [
		"The box designates the reviewer pair",
		"The box nominates the reviewer pair",
		"The box assigns the model for the leg",
		"The box chooses the reviewer pair and starts the leg",
		"The box routes the reviewer pair",
		"The box chooses when the leg selects the reviewer pair",
		"The box chooses a port and ED",
		"The box chooses the reviewer pair and dispatches the engine",
		"The box chooses a b c d e f g h reviewer pair",
		"The box chooses a port and the May route",
	]) {
		assert.ok(isRouteDecision(decision), `the sentence rule misses the decision: ${decision}`);
	}
});

test("no published SKILL.md names a box, an owner, or a designated engine", () => {
	const hits = [];
	let scanned = 0;
	for (const p of skillFiles(ROOT)) {
		scanned++;
		const text = readFileSync(p, "utf8");
		text.split("\n").forEach((line, i) => {
			for (const { re, what } of BOX_TOKENS) {
				if (re.test(line)) hits.push(`${relative(ROOT, p)}:${i + 1}: ${what}`);
			}
			text.split(/[.!?;\n]/).forEach((sentence) => {
				if (isRouteDecision(sentence)) hits.push(`${relative(ROOT, p)}:${i + 1}: route decision`);
			});
		});
	}
	assert.ok(scanned >= 1, "the walker found no SKILL.md — a vacuous pin proves nothing");
	assert.deepEqual(
		hits,
		[],
		`box facts inside a published component — the route policy belongs to the\n  box's inventory (AGENTS.md + engine declarations), not the skill:\n  ${hits.join("\n  ")}`,
	);
});
