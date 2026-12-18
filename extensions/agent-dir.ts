/**
 * The ONE rule for where this package's config lives.
 *
 * Every config default in here — the repeat map, the role-temperature map — is
 * built from `agentDir()`, which resolves the way pi resolves its own agent
 * directory: `PI_CODING_AGENT_DIR` when set (a leading `~` expanded, a `file://`
 * URL turned into a path, empty treated as unset, a relative value left relative —
 * all as pi does), else `~/.pi/agent`.
 *
 * One branch of pi's `normalizePath` is deliberately NOT copied: the win32 rewrite
 * of a Git-BASH / WSL shell path (`/mnt/c/x` → `C:\x`). These boxes are macOS, and
 * dead platform code is a claim about a platform nothing here runs.
 *
 * WHY HONOUR THE VARIABLE: `PI_CODING_AGENT_DIR=<dir> pi …` runs a whole pi
 * against a scratch config — pi reads the variable itself, so its `models.json`,
 * `settings.json` and profiles all come from `<dir>`. A guard that kept reading
 * `~/.pi/agent` was the one part of such a run that still obeyed this box: the
 * scratch `models.json` declared one provider while the guard judged engines from
 * the live one, and a probe of a scratch config measured the install instead of
 * the code. Now one variable moves the whole run, and a suite needs no per-file
 * override to keep off the real files.
 *
 * WHY NOT IMPORTED FROM PI: the host exports `getAgentDir()` and, inside a
 * running pi, the specifier resolves — `loadExtensionModule` aliases
 * `@earendil-works/pi-coding-agent` to the host's own `index.js` for every extension
 * path. But the suites here run under plain `node --experimental-strip-types` with no
 * `node_modules` in the package (local-path packages are never installed), where that
 * specifier does not resolve. A runtime host import would trade a
 * working gate for six lines, and the six lines are the whole rule.
 *
 * The per-file env overrides (`DELEGATE_GUARD_CONFIG` / `_MODELS` / `_DELEGATOR`
 * / `_OFF`, `DELEGATE_ROLE_TEMPERATURE_CONFIG`) still win: they are the narrower
 * switch, and a test that names the file it wants should not lose to a variable
 * that names the directory. (`ext-scout` carries its own copy of this rule: a
 * package that imports its sibling's file is not a package, so the shared library
 * that would hold it is rejected.)
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function agentDir(): string {
	const dir = process.env.PI_CODING_AGENT_DIR;
	if (!dir) return join(homedir(), ".pi", "agent");
	if (dir === "~") return homedir();
	if (dir.startsWith("~/") || (process.platform === "win32" && dir.startsWith("~\\"))) {
		return join(homedir(), dir.slice(2));
	}
	if (/^file:\/\//.test(dir)) return fileURLToPath(dir);
	return dir;
}
