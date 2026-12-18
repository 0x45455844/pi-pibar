/**
 * "Is this pane a shell" has ONE owner.
 *
 * Six readers (close, polite-close wait, ctrl+D wait, reopen typing, delegate-exit
 * watch, leg watch) once each carried the shell list as a byte-identical `case`
 * copy. Adding tcsh was six edits, and a miss in one copy makes close and watch
 * disagree about what a shell is — the file's own named defect class: a second
 * reader that knows the shape is a second rule about it. `is_shell()` in
 * bin/pibar is now the rule; this file pins it from both directions:
 *
 *   * SHAPE: the list literal occurs exactly once in the conductor, and every
 *     pane reader calls the owner instead of restating the list;
 *   * MEMBERSHIP: run under bash, the owner answers yes for every name the old
 *     copies matched (including tmux's `-zsh` login-shell form and the bare
 *     `login` wrapper) and no for live programs and the empty answer a gone
 *     target returns — the empty case matters twice: the reopen treats a
 *     non-shell as "not yet" and the leg watch must not count it as seen.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const BIN = new URL("../bin/pibar", import.meta.url).pathname;
const src = readFileSync(BIN, "utf8");

const root = mkdtempSync(join(tmpdir(), "pibar-is-shell-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("the shell list lives in exactly one place in the conductor", () => {
  const copies = src.match(/zsh \| bash \| sh \| dash \| ksh \| login \| fish \| -zsh/g) ?? [];
  assert.equal(copies.length, 1,
    `the shell list appears ${copies.length} times — the owner is is_shell(), a second copy is the six-copies bug back`);
  // The one copy is inside the owner, not in a caller.
  const owner = src.match(/^is_shell\(\)[\s\S]*?^}/m);
  assert.ok(owner, "is_shell() is missing from bin/pibar");
  assert.match(owner[0], /zsh \| bash \| sh \| dash \| ksh \| login \| fish \| -zsh/,
    "the single list copy is not inside is_shell()");
  // No reader restates the shape as a case on the pane answer.
  assert.equal(src.match(/case "\$pane" in/g), null,
    'a `case "$pane" in` reader is back — call is_shell "$pane" instead');
  // The six readers ask the owner (close, polite wait, ctrl+D wait, reopen typing,
  // exit watch, leg watch).
  const calls = src.match(/is_shell "\$pane"/g) ?? [];
  assert.equal(calls.length, 6,
    `expected 6 call sites asking the owner, found ${calls.length}`);
});

test("the owner answers the list, run under bash", () => {
  const fn = src.match(/^is_shell\(\)[\s\S]*?^}/m)[0];
  const file = join(root, "is_shell.sh");
  writeFileSync(file, `#!/bin/bash\n${fn}\nfor a in "$@"; do\n  if is_shell "$a"; then echo "$a yes"; else echo "$a no"; fi\ndone\n`);
  const answers = (inputs) => {
    const r = spawnSync("/bin/bash", [file, ...inputs], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return Object.fromEntries(r.stdout.trim().split("\n").map((l) => l.split(" ")));
  };
  const SHELLS = ["zsh", "bash", "sh", "dash", "ksh", "login", "fish", "-zsh"];
  const NOT = ["pi", "python3", "vim", "node", "tmux", "cat", "", "-bash"];
  const got = answers([...SHELLS, ...NOT]);
  for (const s of SHELLS) assert.equal(got[s], "yes", `${s} must read as a shell`);
  for (const p of NOT) assert.equal(got[p], "no", `${p || "(empty)"} must not read as a shell`);
});
