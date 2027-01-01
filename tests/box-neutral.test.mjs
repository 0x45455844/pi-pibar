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
	// Route-policy contract (bounded, not a phrase list): a box that
	// DECIDES (chooses/picks/selects/decides/determines) anything, a box
	// that owns an inventory or a declaration, or any designation — the
	// skill states mechanisms and pibar resolves the rest. Benign box
	// prose ("the box stops", "same-box swap") carries no decision verb
	// and no inventory/declaration, so it passes.
	{ re: /\b(?:box|inventory|declaration)\b[^.\n]{0,60}\b(chooses|picks|selects|decides|determines)\b|\b(chooses|picks|selects|decides|determines)\b[^.\n]{0,60}\b(?:box|inventory|declaration)\b/i, what: "box route-policy decision" },
	{ re: /\bbox'?s? (?:agent )?(?:inventory|declaration)\b/i, what: "box-owned inventory/declaration" },
	{ re: /\bdesignated\b/i, what: "designated-pair route policy" },
];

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
	]) {
		assert.ok(
			BOX_TOKENS.some(({ re }) => re.test(residue)),
			`no token catches the residue: ${residue}`,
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
	]) {
		assert.ok(
			!BOX_TOKENS.some(({ re }) => re.test(benign)),
			`a token bites benign text: ${benign}`,
		);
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
		});
	}
	assert.ok(scanned >= 1, "the walker found no SKILL.md — a vacuous pin proves nothing");
	assert.deepEqual(
		hits,
		[],
		`box facts inside a published component — the route policy belongs to the\n  box's inventory (AGENTS.md + engine declarations), not the skill:\n  ${hits.join("\n  ")}`,
	);
});
