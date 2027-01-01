/**
 * The frontmatter contract this package's checks read SKILL.md through.
 *
 * pi parses YAML (`utils/frontmatter.js` → the `yaml` package); this reads one line
 * per key and nothing else, because the host is a `peerDependency` that is never
 * installed and the gate has to run on a box that has never heard of pi. A parser
 * that quietly mis-reads its own input is worse than no parser, so anything this one
 * cannot model is **named**, not guessed at — `plainScalarProblem` says which values
 * YAML would hand pi something other than the characters on the line.
 *
 * `probe/frontmatter-parity.mjs` pins both directions of that claim against the
 * installed host: every value YAML mangles must be a problem here, and a value YAML
 * reads verbatim must not be a problem here unless the message says why it is refused
 * anyway.
 *
 * Imported by `tests/skill.test.mjs` and by that probe; not a test file, so the
 * runner never picks it up on its own.
 */

/** pi's split (`extractFrontmatter`): BOM and CRLF normalized, fence must start the file, closing fence on its own line. */
export function frontmatterOf(raw) {
	const normalized = raw.replace(/^﻿/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	if (!normalized.startsWith("---")) return null;
	const end = normalized.indexOf("\n---", 3);
	if (end === -1) return null;
	return normalized.slice(4, end);
}

/** Per Agent Skills spec, as `validateName` in `core/skills.js` applies it (warnings only). */
export const NAME_MAX = 64;
/** Spec cap on a description (`MAX_DESCRIPTION_LENGTH`); pi warns over it. */
export const DESCRIPTION_MAX = 1024;
/**
 * This package's own cap, tighter than pi's: the skills block goes into EVERY session
 * that starts, and the description is the whole of it — pi 1.5.2 truncates nothing, so
 * a long description is paid in full, every session, forever.
 */
export const LOCAL_DESCRIPTION_MAX = 500;

/**
 * YAML structural indicators: a value opening with one is not the string written here.
 * `]` and `}` are both in the set and both throw alone — `Unexpected flow-seq-end token`
 * / `Unexpected flow-map-end token`, because at the start of a line they close a flow
 * collection that was never opened. Measured, and re-measured on every
 * `probe/frontmatter-parity.mjs` run, which sweeps this rule against the installed host.
 */
const LEADING_INDICATOR = /^["'`[{\]}|>&!*%@#,]/;
/**
 * The two indicators that only bite in context: `-` opens a block sequence and `?` a
 * complex key, and each does that only when a space or the end of the value follows it
 * — `-foo` and `?foo` are plain strings, `- foo` and `? foo` throw
 * (`Unexpected block-seq-ind on same line with key`, `Nested mappings are not allowed
 * in compact mappings`). A leading dash is a normal thing to want to write: a
 * description that starts with a list, or with a hyphenated clause.
 */
const CONTEXT_INDICATOR = /^[-?](?:\s|$)/;
/** `key: value` needs the colon-space pair to be the ONLY one on the line, or YAML sees a nested mapping. */
const MAPPING_AMBIGUITY = /:\s|:$/;
/** A space before `#` starts a YAML comment, so pi's value stops there. */
const INLINE_COMMENT = /\s#/;
/** Scalars YAML resolves to null / a boolean / a number, so pi's `typeof description !== "string"` drops the skill. */
const NOT_A_PLAIN_STRING =
	/^(?:null|Null|NULL|~|true|True|TRUE|false|False|FALSE|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;

/**
 * Why YAML would not hand pi this exact string, or `null` when it would.
 *
 * Deliberately conservative: it refuses a few values YAML happens to read as written
 * (a `#` after a space in a sentence, for one). Red where pi is green is the safe
 * direction — the fix is to reword, and the message says so.
 */
export function plainScalarProblem(value) {
	if (value === "") return null; // an empty value is the description-is-required case
	if (LEADING_INDICATOR.test(value)) {
		return 'opens with a YAML indicator (quote, flow marker, anchor, tag…) — pi parses that as something other than these characters';
	}
	if (CONTEXT_INDICATOR.test(value)) {
		return "opens with `-` or `?` followed by a space (or nothing) — YAML reads a block sequence or a complex key there and throws, and pi turns the throw into a warning, so the skill is gone and nothing says so";
	}
	if (MAPPING_AMBIGUITY.test(value)) {
		return "contains a `: ` — YAML reads a nested mapping and throws, and pi catches the throw into a warning, so the skill is dropped and the run says nothing";
	}
	if (INLINE_COMMENT.test(value)) {
		return "has a space before a `#` — YAML starts a comment there, so pi gets a truncated description";
	}
	if (NOT_A_PLAIN_STRING.test(value)) {
		return "resolves to a YAML null, boolean, or number, so pi sees a non-string description and drops the skill";
	}
	return null;
}

/**
 * One `key: value` per line.
 *
 * Returns the raw field values, having refused anything it cannot model: a line that is
 * not a `key: value` pair (a folded or block value, which YAML would fold and this would
 * mis-read), a repeated key (which YAML rejects outright), and a value
 * `plainScalarProblem` flags.
 */
export function parseSimple(yamlString, file) {
	const fields = new Map();
	for (const [i, line] of yamlString.split("\n").entries()) {
		if (line.trim() === "" || line.trim().startsWith("#")) continue;
		const kv = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/.exec(line);
		assertContract(kv !== null, `${file}: frontmatter line ${i + 1} is not one "key: value" pair — ${line}\n` +
			`  pi parses YAML and would fold a wrapped value into one string; this check reads lines, so it refuses the file instead of reading it wrongly.`);
		const value = (kv[2] ?? "").trim();
		// A repeated key is not "the later one wins". YAML throws (`Map keys must be
		// unique`), pi catches the throw into a warning, and the skill is gone. The easy
		// way to arrive here is a description that wrapped onto a second line and lost
		// its indentation, so its tail reads like a key.
		assertContract(
			!fields.has(kv[1]),
			`${file}: frontmatter line ${i + 1} repeats "${kv[1]}" — YAML throws on a duplicate key, pi turns the throw into a warning, and the skill is dropped. If the value wrapped onto this line, join it back: this reader allows one key per line.`,
		);
		const problem = plainScalarProblem(value);
		assertContract(
			problem === null,
			`${file}: frontmatter line ${i + 1} (${kv[1]}): ${problem}\n  value as written: ${JSON.stringify(value)}`,
		);
		fields.set(kv[1], value);
	}
	return fields;
}

/**
 * Throws with the contract's own message.
 *
 * Written here rather than imported from `node:assert` so this module stays loadable
 * outside a test run — the probe imports it to ask the same questions.
 */
function assertContract(holds, message) {
	if (!holds) throw new Error(message);
}
