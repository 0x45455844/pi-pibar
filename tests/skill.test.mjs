/**
 * The gate for the skill FILE — run with `npm test`.
 *
 * The skill is a `SKILL.md` file, so what can break is the file pi parses. pi
 * validates a `SKILL.md` with **warnings**, not errors, and every warning here
 * costs the skill rather than the run: the package still installs, `pi list` still
 * prints its path, and the session simply never hears of the skill. So the checks
 * below are the only place these claims are enforced, and they are the cheap ones:
 *
 *   - the `---` fence starts at byte 0 (`utils/frontmatter.js` does
 *     `stripBom(content).startsWith("---")`, so a banner above it means NO
 *     frontmatter, so no `description`, so the skill is dropped — and discovery
 *     stops at the first `SKILL.md` in a directory, so the whole directory yields
 *     nothing);
 *   - `name` is spec-valid, and equals the directory it sits in. pi neither requires
 *     nor warns about the mismatch (`docs/skills.md` says so); the rule is held here
 *     anyway, because the harness tells the model to resolve `<name>/SKILL.md`, so a
 *     name that is not the directory is a skill that only works where the path
 *     happens to agree;
 *   - every `skills/<dir>/SKILL.md` on disk is reachable from the declared `pi.skills`
 *     entry — a path that does not exist is a warning, and an empty suite is a
 *     green tick.
 *   - no count cap in the skill text: a round returns EVERY finding at EVERY tier
 *     (dykzei's ruling); the regexes are that ruling transcribed for this file.
 *
 * Hermetic by construction: it reads this checkout and nothing else, so it runs
 * with no `pi` and no network.
 *
 * The discovery rules below are transcribed from pi 1.5.2 `dist/core/skills.js`
 * rather than imported: the host is a `peerDependency` and packages are never
 * `npm install`ed, so importing it would make the gate depend on the box. The
 * frontmatter reading lives in `./frontmatter-contract.mjs`, which names what a
 * line-based reader refuses to model.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
	DESCRIPTION_MAX,
	LOCAL_DESCRIPTION_MAX,
	NAME_MAX,
	frontmatterOf,
	parseSimple,
} from "./frontmatter-contract.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

/**
 * Count-cap fence (simplified, owner-ruled): a sentence carrying a
 * bound word (at most, no more than, up to, maximum, max, limit,
 * ≤, <), a number (digit run or spelled one..twenty), and a
 * findings/defects noun — in any order — is a cap. No distance,
 * unit, or adjacency logic: the fence accepts a wider miss surface
 * (e.g. "Only 5 findings" passes) rather than chase phrasings, and
 * the real-file scan below is what it actually guards.
 */
const NUMBER_WORDS = new Set([
	"one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
	"eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
	"seventeen", "eighteen", "nineteen", "twenty",
]);
function sentenceHasCountCap(sentence) {
	const toks = sentence.replace(/[^\w\s-≤<]/g, " ").split(/\s+/).filter(Boolean);
	const w = (i) => (toks[i] ?? "").toLowerCase();
	const hasBound = toks.some((x, i) =>
		["up", "maximum", "max", "limit", "≤", "<"].includes(x.toLowerCase()) ||
		(w(i) === "at" && w(i + 1) === "most") || (w(i) === "no" && w(i + 1) === "more"));
	const hasNumber = toks.some((x) => /^\d+$/.test(x) || NUMBER_WORDS.has(x.toLowerCase()));
	const hasNoun = toks.some((x) => /^(findings?|defects?)$/i.test(x));
	return hasBound && hasNumber && hasNoun;
}
function hasCountCap(text) {
	return text.split(/[.!?;\n]/).some(sentenceHasCountCap);
}

/** pi's walker filters entries an ignore file matches; this reader does not, so it says so. */
const IGNORE_FILES = [".gitignore", ".ignore", ".fdignore"];

/** A file or directory, following a symlink the way pi's walker does. Broken links are not there. */
function statOrNull(path) {
	try {
		return statSync(path);
	} catch {
		return null;
	}
}

/** Canonical directory for the loop guard above; `null` when the path cannot be read. */
function realpathOrNull(path) {
	try {
		return realpathSync(path);
	} catch {
		return null;
	}
}

/**
 * pi's directory walk (`loadSkillsFromDirInternal`), transcribed: a directory that
 * holds a `SKILL.md` IS a skill and is NOT recursed into; otherwise recurse into
 * subdirectories and take the root's own `*.md` files.
 *
 * Returns `{ files, swallowed }` — the files that would load, and the directories
 * whose subtree was hidden because an ancestor `SKILL.md` ended the walk there.
 */
function walk(dir, { includeRootFiles = true, files = [], swallowed = [] } = {}) {
	if (!existsSync(dir)) return { files, swallowed };
	const entries = readdirSync(dir, { withFileTypes: true });

	for (const entry of entries) {
		if (entry.name !== "SKILL.md") continue;
		const full = join(dir, entry.name);
		const stats = entry.isSymbolicLink() ? statOrNull(full) : null;
		const isFile = entry.isFile() || stats?.isFile();
		if (!isFile) continue;
		// pi `return`s here: everything else in this directory is never seen.
		files.push(full);
		for (const other of entries) {
			const otherFull = join(dir, other.name);
			if (other.name === "SKILL.md") continue;
			if (statOrNull(otherFull)?.isDirectory()) {
				swallowed.push({ dir: otherFull, hiddenBy: full });
			}
		}
		return { files, swallowed };
	}

	for (const entry of entries) {
		if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
		const full = join(dir, entry.name);
		const stats = entry.isSymbolicLink() ? statOrNull(full) : null;
		const isDirectory = entry.isDirectory() || stats?.isDirectory();
		const isFile = entry.isFile() || stats?.isFile();
		if (isDirectory) {
			walk(full, { includeRootFiles: false, files, swallowed });
			continue;
		}
		if (isFile && includeRootFiles && entry.name.endsWith(".md")) files.push(full);
	}
	return { files, swallowed };
}

/** The declared `pi.skills` entries, resolved inside this repo. */
function declared() {
	const entries = manifest.pi?.skills;
	assert.ok(
		Array.isArray(entries) && entries.length > 0,
		`package.json has no "pi.skills" array — pi finds this package's skills from that key alone`,
	);
	return entries.map((entry) => {
		assert.match(
			entry,
			/^\.\//,
			`pi.skills entry "${entry}" is not relative to the package (the docs: relative paths resolve from package.json)`,
		);
		const path = resolve(ROOT, entry);
		assert.ok(
			!relative(ROOT, path).startsWith(".."),
			`pi.skills entry "${entry}" resolves outside this repo: ${path}`,
		);
		assert.ok(
			statOrNull(path),
			`pi.skills entry "${entry}" is not there (${path}) — pi warns "skill path does not exist" and loads nothing, while the package itself still installs and still lists`,
		);
		return { entry, path, isDir: statOrNull(path).isDirectory() };
	});
}

/**
 * The files the declared entries reach, plus the directories an ancestor `SKILL.md`
 * hid. A directory entry is scanned; a `.md` entry IS the one skill (both are legal).
 */
function reachable() {
	const files = [];
	const swallowed = [];
	for (const target of declared()) {
		if (!target.isDir) {
			assert.match(
				target.path,
				/\.md$/,
				`pi.skills entry "${target.entry}" is a file that is not markdown — pi warns "skill path is not a markdown file"`,
			);
			files.push(target.path);
			continue;
		}
		const walked = walk(target.path);
		files.push(...walked.files);
		swallowed.push(...walked.swallowed);
	}
	return { files, swallowed };
}

/** Every skill pi would load from this package, with its parsed frontmatter. */
function loadSkills() {
	const skills = [];
	for (const file of reachable().files) {
		const raw = readFileSync(file, "utf8");
		const fields = parseSimple(frontmatterOf(raw) ?? "", file);
		skills.push({
			file,
			dir: dirname(file),
			// An empty `name:` is absent to pi (it falls back to the directory), so it is absent here too.
			name: fields.get("name") || basename(dirname(file)),
			description: fields.get("description") ?? "",
			isSkillMd: basename(file) === "SKILL.md",
		});
	}
	return skills;
}

/**
 * Every ignore file under `dir`, following a symlink to a directory the way pi's
 * walker does, and refusing to re-enter a directory it has already read (a link back
 * up the tree is a loop, not a finding).
 */
function ignoreFilesUnder(dir) {
	const found = [];
	const seen = new Set();
	(function scan(at) {
		const here = realpathOrNull(at);
		if (here === null || seen.has(here)) return;
		seen.add(here);
		for (const entry of readdirSync(at, { withFileTypes: true })) {
			const full = join(at, entry.name);
			if (entry.isDirectory() || statOrNull(full)?.isDirectory()) scan(full);
			else if (IGNORE_FILES.includes(entry.name)) found.push(full);
		}
	})(dir);
	return found;
}

test("the declared pi.skills entry holds the skills that are on disk", () => {
	const loaded = loadSkills().map((skill) => skill.file);

	// Every SKILL.md in the package, found by a plain walk that does NOT stop at the
	// first one — the difference between the two is the bug this case exists for.
	const onDisk = [];
	(function all(dir) {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) all(full);
			else if (entry.name === "SKILL.md") onDisk.push(full);
		}
	})(join(ROOT, "skills"));
	assert.ok(onDisk.length > 0, "no skills/*/SKILL.md in this repo — a green run over nothing");

	const unreachable = onDisk.filter((file) => !loaded.includes(file));
	assert.deepEqual(
		unreachable,
		[],
		`${unreachable.length} SKILL.md file(s) pi would never reach from ${declared().map((t) => t.entry)}: a SKILL.md in an ancestor directory ends the walk there, so the nested skill is gone and nothing says so`,
	);

	// And nothing loads that ISN'T a skill directory: a stray *.md at the top of the
	// declared directory is a skill too, named after its file.
	const extra = loaded.filter((file) => basename(file) !== "SKILL.md");
	assert.deepEqual(
		extra,
		[],
		`${extra.length} bare .md file(s) load as skills (${extra.map((f) => relative(ROOT, f)).join(", ")}) — pi names such one from its frontmatter, or after the declared directory when the field is absent, so it is not a skill directory and the checks below cannot hold`,
	);

	const swallowed = reachable().swallowed;
	assert.deepEqual(
		swallowed,
		[],
		`a SKILL.md at ${swallowed.map((s) => s.hiddenBy)} hides the subtree ${swallowed.map((s) => s.dir)}`,
	);
});

test("every SKILL.md opens with its frontmatter fence at byte 0", () => {
	const skills = loadSkills();
	assert.ok(skills.length > 0, "no skill loaded — the case below would pass on nothing");
	for (const skill of skills) {
		const raw = readFileSync(skill.file, "utf8");
		// Stricter than pi on purpose: pi strips a UTF-8 BOM, and a BOM is one
		// editor away from a comment that lands above the fence.
		assert.ok(
			raw.startsWith("---"),
			`${relative(ROOT, skill.file)} does not start with "---" at byte 0. pi's parser is stripBom(content).startsWith("---"): anything above the fence — a budget banner, a blank line, a BOM — means no frontmatter, no description, and no skill, warned about and dropped.`,
		);
		assert.notEqual(
			frontmatterOf(raw),
			null,
			`${relative(ROOT, skill.file)}: the opening fence is at byte 0 but never closes, which is the same failure (pi returns no frontmatter at all)`,
		);
	}
});

test("each skill's name is its directory name and spec-valid", () => {
	for (const skill of loadSkills()) {
		const where = relative(ROOT, skill.file);
		assert.ok(skill.isSkillMd, `${where} is not a SKILL.md`);
		assert.equal(
			skill.name,
			basename(skill.dir),
			`${where}: name must equal the directory. pi does not require this and says so (docs/skills.md: it neither requires nor warns on a mismatch) — the rule is this package's: the Agent Skills spec and pi's own portability notes say to make them match, the name is what a human and a /skill: command reach for, and the probe expects to find the skill under this directory by that name`,
		);
		assert.ok(skill.name.length <= NAME_MAX, `${where}: name is ${skill.name.length} chars (> ${NAME_MAX})`);
		assert.match(skill.name, /^[a-z0-9-]+$/, `${where}: name must be lowercase a-z, 0-9, hyphens`);
		assert.doesNotMatch(skill.name, /^-|-$|--/, `${where}: no leading, trailing, or consecutive hyphen`);
	}
});

test("each description is present and inside this package's own cap", () => {
	for (const skill of loadSkills()) {
		const where = relative(ROOT, skill.file);
		assert.ok(
			skill.description.trim() !== "",
			`${where}: description is required — it is the only thing in the system prompt, and an empty one drops the skill`,
		);
		assert.ok(
			skill.description.length <= DESCRIPTION_MAX,
			`${where}: description is ${skill.description.length} chars, over the spec cap ${DESCRIPTION_MAX} — pi warns and keeps the skill, so this is the one warning that reaches no one`,
		);
		assert.ok(
			skill.description.length <= LOCAL_DESCRIPTION_MAX,
			`${where}: ${skill.description.length} chars, over ${LOCAL_DESCRIPTION_MAX}. This cap is the package's, not pi's — pi 1.5.2 truncates nothing, so every
			character is paid by every session that starts, whether or not it reaches for the skill. Raise it here, with dykzei's word, if the trigger clause genuinely needs the room.`,
		);
	}
});

test("the skill text that asks a reviewer for findings carries no count cap", () => {
	// A round returns EVERY finding at EVERY tier — blocker, major, minor, trivial —
	// and no count caps it (dykzei's ruling). The tier list and the every-finding
	// demand are pinned in pibar's sd-profile-parity suite, at the prompt's own home;
	// this transcription guards THIS package's file. pi-home's suite holds its own
	// copy of the regexes for its own askers — two homes, one ruling, each guarding
	// its own texts.
	for (const skill of loadSkills()) {
		const raw = readFileSync(skill.file, "utf8");
		assert.equal(
			hasCountCap(raw),
			false,
			`${relative(ROOT, skill.file)} counts findings — the finding a cap drops is the one the next round pays to rediscover`,
		);
	}
});

test("the count-cap fence catches the canonical cap shapes and spares the no-cap wording", () => {
	// Canonical shapes only: bound word + number + noun in one
	// sentence, digit and spelled. The clean set is the skill's own
	// legitimate number use — a number beside the noun with no bound
	// word is not a cap.
	for (const capped of [
		"at most 10 findings",
		"at most ten findings",
		"no more than 3 defects",
		"10 findings max",
		"up to 10 findings",
		"maximum: 4 findings",
	]) {
		assert.ok(hasCountCap(capped), `the detector misses "${capped}"`);
	}
	for (const clean of [
		"no count caps a round",
		"Report every finding you can support, at every tier",
		"Round 1 findings are quoted verbatim",
	]) {
		assert.equal(hasCountCap(clean), false, `the detector bites legitimate text "${clean}"`);
	}
});

test("the contract carries the fitness step for gate artifacts", () => {
	// The ruling transcribed (dykzei's: reviewer-run, never author-reported — a
	// self-reported fitness is the story the fresh context was hired not to trust): a delta
	// that changes a gate artifact owes the REVIEWER an inversion — invert the change, run
	// the guarding case, demand red, and restore the tree. Without the clause a reviewer can
	// sign off a mute gate, and a mute gate is a green tick that lies. The direction and the
	// restoration are pinned for the same reason the rest are: "demand green" reverses the
	// direction, and a dropped "and restore" leaves the tree dirty — each guts the step
	// while the other pins still match.
	const PINNED = [
		/gate artifact/, // the trigger, named
		/invert the change/, // the procedure
		/demand red/, // the direction — the case must FAIL on the inverted artifact
		/and restore\b/, // the tree goes back as handed; word-bounded so "and restores EM" does not satisfy it
		/mute gate/, // what a surviving case is
		/reviewer runs this/, // who runs it — the ruling's core
	];
	for (const skill of loadSkills()) {
		// Flatten hard wraps: the clause is line-wrapped in the file, and a pin that
		// matches only the unwrapped text is a pin a rewrap silently defeats.
		const flat = readFileSync(skill.file, "utf8").replace(/\s+/g, " ");
		for (const pin of PINNED) {
			assert.match(
				flat,
				pin,
				`${relative(ROOT, skill.file)}: the contract no longer carries ${pin.source} — the fitness step (a gate-artifact delta owes the reviewer an inversion) is gone or reworded past the ruling; restore it or re-rule it`,
			);
		}
	}
});

test("semantic pins are fences, and fix-by-expansion stops for an owner ruling", () => {
	// The 18-round skill-into-pibar loop: a regex/heuristic pin judging prose
	// was treated as a semantic proof, so every new phrasing was a major and
	// every fix widened the parser. The rule is now a gate, not advice: the
	// pin fences named residue classes, a hypothetical variant is not a
	// defect, and two expansion rounds stop the loop for the owner.
	const PINNED = [
		/semantic pin is a fence, not a proof/i,
		/hypothetical variant is not a defect/i,
		/escalate the spec to the owner before round 1/i,
		/Do not launch a third delta round/i,
		/owner's ruling, quoted in §6/,
	];
	// This policy belongs to delegate-loop alone; other skills must not
	// inherit its wording just by being on disk.
	const skills = loadSkills().filter((skill) => skill.file.endsWith(join("skills", "delegate-loop", "SKILL.md")));
	assert.equal(skills.length, 1, "expected exactly one delegate-loop SKILL.md");
	for (const skill of skills) {
		const flat = readFileSync(skill.file, "utf8").replace(/\s+/g, " ");
		for (const pin of PINNED) {
			assert.match(
				flat,
				pin,
				`${relative(ROOT, skill.file)}: the fence-only / hard-stop rule no longer carries ${pin.source} — restore it or re-rule it`,
			);
		}
	}
});

test("the review policy lives in the skill: threshold, who reviews, triggers, shape", () => {
	// The policy that used to sit in the home repo's global instructions now
	// ships with the package, so a stranger installing pibar gets the ruling
	// with the loop. Each pin is one clause of that policy; a reword past the
	// pin is a re-ruling, not an edit.
	const PINNED = [
		[/When a review is owed/, "the threshold section"],
		[/prose only/, "the prose-only skip clause"],
		[/one file, no logic/, "the one-file skip clause"],
		[/the proof already ran/, "the proof-already-ran skip clause"],
		[/secret, permission, deletion:\s*always reviewed at any size/i, "the always-reviewed exception"],
		[/Verify the gate before the first commit/, "verify the gate first"],
		[/Who authors decides who reviews/, "author decides reviewer"],
		[/authored by a delegate or received from outside/, "outside-authored work reviews inline"],
		[/Never delegate onto the engine serving this session/, "never delegate onto the serving engine"],
		[/never name your own model/, "never name your own model to dodge a refused selector"],
		[/One review per change, not per fix/, "one review per change"],
		[/Explicit reintegration triggers: "commit", "commit it", "push", "save this", "make a commit"/, "the reintegration trigger phrases"],
		[/is not approval to reintegrate/, "implementing a task is not reintegration approval"],
		[/Discriminate shape, not only claims/, "the shape pass"],
		[/intended behaviour change/, "the brief carries the intended behaviour change"],
	];
	const skills = loadSkills().filter((skill) => skill.file.endsWith(join("skills", "delegate-loop", "SKILL.md")));
	assert.equal(skills.length, 1, "expected exactly one delegate-loop SKILL.md");
	for (const skill of skills) {
		const flat = readFileSync(skill.file, "utf8").replace(/\s+/g, " ");
		for (const [pin, why] of PINNED) {
			assert.match(flat, pin, `${relative(ROOT, skill.file)}: the review policy no longer carries ${why} (${pin.source}) — restore it or re-rule it`);
		}
	}
});

test("no ignore file sits inside a declared skills entry", () => {
	// pi's walker runs every entry through the `ignore` package, seeded from
	// `.gitignore` / `.ignore` / `.fdignore` in each directory it walks (from the
	// declared entry down — a repo-root ignore above it is never read). This reader
	// has no ignore matcher, so an ignored skill subtree would read as reachable here
	// and load nothing in pi. Rather than reimplement gitignore semantics for a file
	// this package does not need, refuse the state: "a draft skill I am not shipping
	// yet" is exactly the edit that would otherwise go unnoticed.
	const found = declared().filter((t) => t.isDir).flatMap((t) => ignoreFilesUnder(t.path));
	assert.deepEqual(
		found,
		[],
		`${found.map((f) => relative(ROOT, f)).join(", ")} sits inside a declared skills entry — pi filters ignored paths out of the walk and this check cannot, so a gitignored skill would be green here and absent from every session. Move it out of the declared directory (or teach the walker the ignore rules).`,
	);
});

test("the ignore scan reaches an ignore file behind a symlinked directory", () => {
	// pi's walker follows a symlink to a directory and seeds the ignore matcher inside
	// it, so `skills/link -> ../area` with `area/.gitignore` is a live filter on a
	// skill pi will never load. Round 2 measured this scan missing exactly that, so the
	// scan follows links too — proved on a fixture, not on this repo's tree.
	const fixture = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "ignore-scan-"));
	try {
		mkdirSync(join(fixture, "area/wip"), { recursive: true });
		writeFileSync(join(fixture, "area/.gitignore"), "wip/\n");
		writeFileSync(join(fixture, "area/wip/SKILL.md"), "---\nname: wip\ndescription: hidden draft\n---\n\nx\n");
		mkdirSync(join(fixture, "skills"), { recursive: true });
		symlinkSync(join(fixture, "area"), join(fixture, "skills/link"));

		const found = ignoreFilesUnder(join(fixture, "skills"));
		assert.deepEqual(
			found.map((f) => basename(f)),
			[".gitignore"],
			"the ignore file behind the link was not seen — the walker follows that link, so this is the case that matters",
		);

		// A link back up the tree is a loop, not a finding: the scan must come back.
		symlinkSync(join(fixture, "skills"), join(fixture, "area/up"));
		assert.ok(ignoreFilesUnder(join(fixture, "skills")).length > 0, "the scan did not terminate with a loop in the tree");
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});

test("skill names are unique in this package", () => {
	// pi resolves symlinks before it looks at names (`addSkills` in `core/skills.js`:
	// "Skip silently if we've already loaded this exact file (via symlink)"), so one
	// file reachable twice — a directory linked back into the tree — is one skill to it.
	// Counting it twice here would red a symlink loop as a naming collision and send the
	// reader hunting for a second SKILL.md that does not exist.
	const paths = new Set();
	const seen = new Map();
	for (const skill of loadSkills()) {
		const key = realpathOrNull(skill.file) ?? skill.file;
		if (paths.has(key)) continue;
		paths.add(key);
		const prior = seen.get(skill.name);
		assert.equal(
			prior,
			undefined,
			`"${skill.name}" is declared by both ${prior && relative(ROOT, prior)} and ${relative(ROOT, skill.file)} — pi keeps the first and drops the second with a warning`,
		);
		seen.set(skill.name, skill.file);
	}
});
