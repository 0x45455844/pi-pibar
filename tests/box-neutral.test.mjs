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

const OPERATIONAL_VERBS = new Set([
	"dispatches", "routes", "runs", "starts", "stops", "serves", "boots",
	"loads", "restores", "completes", "drives", "checks", "reads", "writes",
	"prints", "reports", "answers",
]);
const ROUTE_OBJECTS = /\b(?:reviewer pair|ED pair|model pair|leg pair|route|ED|engine|reviewer|model|leg)\b/i;
/**
 * A sentence deciding the route: a standalone box, a route object in
 * object position (before any preposition — "for the route" is a
 * purpose, not an object), and no operational verb.
 */
function isRouteDecision(sentence) {
	if (!/(?:^|\s)box\b/i.test(sentence)) return false;
	const words = sentence.toLowerCase().split(/\s+/);
	// The route object must sit in the first clause: a preposition or
	// a subordinating conjunction puts it in a purpose clause or a
	// second clause ("when the route completes"), not object position.
	const cut = words.findIndex((w) => ["for", "in", "on", "at", "to", "with", "by", "from", "of", "about", "when", "if", "while", "after", "before", "then", "as"].includes(w.replace(/[^a-z]/g, "")));
	const head = cut === -1 ? sentence : sentence.slice(0, sentence.toLowerCase().indexOf(words[cut]));
	const obj = ROUTE_OBJECTS.exec(head);
	if (!obj) return false;
	// An operational verb only suppresses the decision when it governs
	// the route object — before it. A later clause ("and starts the
	// leg") does not undo a decision already made.
	const before = head.slice(0, obj.index).toLowerCase().split(/\s+/);
	return !before.some((w) => OPERATIONAL_VERBS.has(w.replace(/[^a-z]/g, "")));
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
