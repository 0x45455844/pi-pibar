/**
 * A backtick the shell expands is not punctuation — it is a command being RUN.
 *
 * Two shapes shipped in this repo and neither was caught by `bash -n`, because both
 * are VALID syntax:
 *
 *   ylw "conductor does not earn `done`."   (tests/live/pibar-l1l2.sh, c1426f9)
 *       -> the note printed `syntax error near unexpected token `done'` into the LIVE
 *          GATE LOG and ate the rest of its own sentence.
 *   cat <<TXT ... PIBAR_PI=$PI  the client `pibar main` execs ...  (bin/pibar, usage)
 *       -> an UNQUOTED heredoc expands, so `pibar help` ran `pibar main`, which read
 *          /v1/models, wrote a MAIN row to the request log, and exec'd a pi session —
 *          a help screen starting a session on the engine, and splicing that session's
 *          stdout into the help text. Measured before the fix: a stub `pi` first on
 *          PATH recorded `--provider Splash --model <main leg>`.
 *
 * So the rule is mechanical, and this file is where it is enforced: no backtick in a
 * shell file may sit where the shell would expand it. Quote the word with no marks at
 * all, or escape it (`\`word\``), and use `$(...)` when you really mean substitution.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");

/**
 * One pass over one line, with the string state CARRIED IN from the line before.
 *
 * Carrying it is the whole design. Bash lets a quoted string span lines, and a scanner
 * that resets its quote state every line reads the continuation as code — which was the
 * second review round's finding, in both directions: a `<<'X'` sitting in a string
 * continuation opened a phantom QUOTED heredoc that reports nothing (and when a later line
 * happens to equal `X` it closes again, so the file's middle is skipped in total silence),
 * while the same phantom left open fails the suite on bash that runs clean.
 *
 * Heredocs are detected here, mid-walk, because this is the only place we know the `<<`
 * sat outside every quote and outside a comment. `<<<WORD` is a HERE-STRING: reading the
 * last two `<` of `<<<"$snap"` (bin/pibar:765) as `<<"$snap"` is what made the first
 * version of this scanner blind from that line to EOF, and `sed -n "/<<'PYEOF'/…"` is a
 * STRING that mentions a heredoc, which did the same thing to a splash-tel test.
 */
function scanLine(line, frames, lineNo, raw, hits) {
  let cur = frames[frames.length - 1]; // the innermost open $( ... ), or the file frame
  let opened = null;                   // the first heredoc this line opens, as an operator
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") { i++; continue; } // an escaped character is never structural
    if (cur.inS) { if (c === "'") cur.inS = false; continue; }
    const atWordStart = i === 0 || /[\s;|&(`]/.test(line[i - 1]);
    if (c === "#" && !cur.inD && atWordStart) break; // the rest of the line is a comment
    if (c === '"') { cur.inD = !cur.inD; continue; }
    if (c === "'" && !cur.inD) { cur.inS = true; continue; } // inside "..." an apostrophe is literal
    if (c === "$" && line[i + 1] === "(") {
      frames.push({ inD: false, inS: false, paren: 0 }); // bash parses $( ) with its own state
      cur = frames[frames.length - 1];
      i++;
      continue;
    }
    if (c === "(" && !cur.inD) { cur.paren++; continue; }
    if (c === ")") {
      if (cur.paren > 0) cur.paren--;
      else if (frames.length > 1 && !cur.inD) frames.pop(); // closes the $( we are inside
      else if (frames.length > 1) cur.paren = 0;
      // a stray `)` in outer code — a `case` pattern's `*)` — closes nothing
      cur = frames[frames.length - 1];
      continue;
    }
    if (c === "`") {
      hits.push({ n: lineNo, kind: cur.inD ? "double-quoted-string" : "command-substitution", line: raw });
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") { j += 2; continue; }
        if (line[j] === "`") break;
        j++;
      }
      i = j;
      continue;
    }
    if (c === "<" && line[i + 1] === "<" && !cur.inD && !opened) {
      if (line[i + 2] === "<") { i += 2; continue; } // here-string, not a heredoc
      opened = parseHeredoc(line, i + 2);
      i += 1;
      continue;
    }
  }
  return opened;
}

/** Parse a heredoc operator starting just after its `<<`. */
function parseHeredoc(line, j) {
  const word = (k) => (/[A-Za-z_]/.test(line[k] ?? "") ? /^[A-Za-z0-9_]+/.exec(line.slice(k))[0] : null);
  if (line[j] === "-") j++; // `<<-` allows tab-indented bodies and terminators
  while (line[j] === " " || line[j] === "\t") j++;
  const q = line[j];
  if (q === "'" || q === '"') {
    const close = line.indexOf(q, j + 1);
    return close < 0 ? null : { delim: line.slice(j + 1, close), quoted: true };
  }
  if (q === "\\") { const w = word(j + 1); return w ? { delim: w, quoted: true } : null; }
  const w = word(j);
  return w ? { delim: w, quoted: false } : null;
}

/**
 * Every expandable backtick in `text`, as `file:line [kind] source`.
 *
 * A heredoc still open at EOF is reported too. That is a self-check on the scanner: the
 * alternative is a scanner that loses its place and goes quiet, and a lint that passes
 * because it stopped reading is worse than no lint, because it is trusted.
 */
export function expandableBackticks(text, name) {
  const lines = text.split("\n");
  const hits = [];
  const frames = [{ inD: false, inS: false, paren: 0 }]; // one frame per open $( ... )
  let heredoc = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const n = i + 1;
    if (heredoc) {
      const terminator = raw.replace(/^\t+/, "").trim();
      if (terminator === heredoc.delim) { heredoc = null; continue; }
      // A quoted delimiter (`<<'TXT'`) expands nothing, which is the safe way to write one.
      // In an unquoted body a backslash still escapes, so `\`` is a literal backtick: strip
      // exactly the escapes a heredoc honours ($, backtick, backslash) before looking.
      if (!heredoc.quoted && raw.replace(/\\[$`\\]/g, "").includes("`")) {
        hits.push({ n, kind: "heredoc-body", line: raw });
      }
      continue;
    }
    const opened = scanLine(raw, frames, n, raw, hits);
    if (opened) heredoc = { delim: opened.delim, quoted: opened.quoted, openedAt: n };
  }
  if (heredoc) {
    hits.push({ n: heredoc.openedAt, kind: "unterminated-heredoc", line: lines[heredoc.openedAt - 1] });
  }
  return hits.map((h) => `${name}:${h.n} [${h.kind}] ${String(h.line).trim()}`);
}

/** Every tracked file whose first line is a shell shebang. */
function shellFiles() {
  const git = spawnSync("git", ["-C", REPO, "ls-files", "-z"], { encoding: "utf8" });
  const listed = git.status === 0
    ? git.stdout.split("\0").filter(Boolean)
    : ["bin/pibar", "tests/live/pibar-l1l2.sh"]; // the suite must still bite outside git
  return listed
    .filter((f) => {
      try {
        return /^#!.*\b(ba|z|da)?sh\b/.test(readFileSync(join(REPO, f), "utf8").split("\n", 1)[0]);
      } catch {
        return false;
      }
    })
    .sort();
}

test("the scanner catches the two shapes that shipped, and stays quiet about the rest", () => {
  // The scanner is the thing under test here, so it is pinned against both directions:
  // a fixture per shipped bug (it must bite) and a fixture per legitimate use (it must
  // not cry wolf, or the rule gets switched off the first time it annoys someone).
  const cases = [
    // the live-gate note, as it shipped: a quoted word inside a double-quoted string.
    { want: ["double-quoted-string"], src: 'ylw "conductor does not earn `done`."\n' },
    // the usage heredoc, as it shipped: an UNQUOTED delimiter expands its body.
    { want: ["heredoc-body"], src: 'cat <<TXT\nthe client `pibar main` execs\nTXT\n' },
    // real substitution is fine, at top level and inside a string.
    { want: [], src: 'x="$(date)"\ny="$(echo "$(hostname)")"\n' },
    // an escaped backtick is the way to print one.
    { want: [], src: 'ylw "a restore is called \\`restored\\`"\n' },
    // comments and quoted heredocs are never expanded.
    { want: [], src: "# a comment about `pibar main`\ncat <<'TXT'\nliteral `ticks` here\nTXT\n" },
    // single quotes are literal, and so is a trailing comment after real code.
    { want: [], src: "ylw 'the `ask` command'\necho \"a\" # and `not` this\n" },
    // a tab-indented body under `<<-` with an escaped tick, terminated by a tab.
    { want: [], src: 'cat <<-TXT\n\tcall \\`pibar main\\` first\n\tTXT\n' },
    // old-style substitution: legal, but the house style is $(...), so it is reported.
    { want: ["command-substitution"], src: 'x=`date`\n' },
    // a backtick buried in a string inside $( ) is still expanded, and still found.
    { want: ["double-quoted-string"], src: 'x=$(echo "run `pibar main` now")\n' },
    // A here-string is not a heredoc. `<<<"$snap"` (bin/pibar:765, verbatim) is the line
    // that defeated the first version of this scanner: read as `<<"$snap"` it opened a
    // phantom quoted heredoc that swallowed the file to EOF and reported nothing at all.
    { want: ["double-quoted-string"],
      src: "IFS=$'\\x1f' read -r ph holder expires grace term <<<\"$snap\"\nylw \"and `c` here\"\n" },
    { want: ["double-quoted-string", "double-quoted-string"],
      src: 'read -r x <<< "a `b`"\nylw "and `c` here"\n' },
    // A STRING THAT SPANS LINES is code to bash on every one of its lines, so quote state
    // has to be carried across them. Both cases below were run under bash first and the
    // expectation is bash's, not the scanner's: probe A prints `line 3: boom: command not
    // found` (so line 3 MUST be reported), probe B exits 0 in silence (so it must NOT be).
    // The old per-line scanner got both wrong: A it skipped behind the phantom `<<'X'`, and
    // B it failed the suite over.
    { want: ["double-quoted-string"], src: "s='\nb <<'X''\nboom \"earn `boom`.\"\nX\n" },
    { want: [], src: "s='\nb <<'X''\n" },
    // A `$( ... )` that spans lines, the shape that made the frame-stack rewrite
    // necessary: `free_port=$(python3 -c 'import socket` opens a substitution AND a
    // single-quoted string, and a scanner that resolves the substitution inside one line
    // loses the quote state for the rest of the file. Verified under bash: lines 1-2 are
    // the substitution's body (nothing to report), line 3 is code (reported).
    { want: ["double-quoted-string"],
      src: "free_port=$(python3 -c 'import socket\ns = socket.socket(); s.bind((\"127.0.0.1\", 0)); print(s.getsockname()[1]); s.close()')\nylw \"and `boom` here\"\n" },
    // A `case` pattern's `*)` closes nothing: it must not pop a substitution frame.
    { want: ["double-quoted-string"],
      src: 'x=$(echo one)\ncase "$x" in a*) y="run `boom`";; *) y="clean";; esac\n' },
    { want: [], src: 'case "$(echo a)" in a*) ok "fine";; esac\n' },
    // A heredoc that never terminates is the scanner losing its place, and it is reported
    // (here alongside the two real findings around it: the line before, and the body).
    { want: ["double-quoted-string", "heredoc-body", "unterminated-heredoc"],
      src: 'echo "`x`"\ncat <<TXT\nbody `y`\nno terminator here\n' },
    // A STRING that mentions a heredoc is not one: this exact line from a splash-tel test
    // opened a phantom heredoc and silenced the scanner for the rest of that file.
    { want: [], src: 'sed -n "/<<\'PYEOF\'/,/^PYEOF$/p" "$up" | sed \'1d;$d\' > w.py\nnext "clean"\n' },
    // A body line that merely resembles the delimiter does not end the heredoc, and the
    // line AFTER the real delimiter is code again — which is why the third finding is a
    // substitution and not a body line.
    { want: ["heredoc-body", "heredoc-body", "command-substitution"],
      src: 'cat <<TXT\nTXTX is not the end `x`\nstill body `y`\nTXT\nafter `z`\n' },
  ];
  for (const { want, src } of cases) {
    const got = expandableBackticks(src, "fixture").map((h) => h.match(/\[(\S+)\]/)[1]);
    assert.deepEqual(got, want, `source:\n${src}`);
  }
});

test("the repo's shell files contain no expandable backtick", () => {
  const files = shellFiles();
  assert.ok(files.includes("bin/pibar") && files.includes("tests/live/pibar-l1l2.sh"),
    `the scan must cover the two files that shipped bugs, saw: ${files.join(", ")}`);
  const found = files.flatMap((f) => expandableBackticks(readFileSync(join(REPO, f), "utf8"), f));
  assert.deepEqual(found, [], `expandable backtick(s) — the shell RUNS these:\n${found.join("\n")}`);
});
