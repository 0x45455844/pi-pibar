/**
 * A backtick the shell expands is not punctuation — it is a command being RUN.
 *
 * Two shapes shipped in this repo and neither was caught by `bash -n`, because both
 * are VALID syntax:
 *
 *   ylw "conductor does not earn `done`."   (a live-gate note, before the fix)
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

/** How many backslashes the line ends with; an ODD run means the last one escapes the
 *  newline, so bash splices the next line into this one. */
function trailingBackslashes(line) {
  let n = 0;
  while (line.length > n && line[line.length - 1 - n] === "\\") n++;
  return n;
}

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
 * last two `<` of `<<<"$snap"` (bin/pibar:2235) as `<<"$snap"` is what made the first
 * version of this scanner blind from that line to EOF, and `sed -n "/<<'PYEOF'/…"` is a
 * STRING that mentions a heredoc, which did the same thing to a splash-tel test.
 */
function scanLine(line, frames, lineNo, raw, hits, boundaryAtZero) {
  let cur = frames[frames.length - 1]; // the innermost open $( ... ), or the file frame
  const opened = [];                   // every heredoc this line opens, in operator order
  let wasEscaped = false;              // the previous character was consumed by a `\` escape
  let substClose = false;              // the previous `)` closed a `$(`, not a `(` group
  let closedSubst = false;             // ... and nothing structural has happened since
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const prevEscaped = wasEscaped;
    wasEscaped = false;
    if (c === "\\") { i++; wasEscaped = true; continue; } // an escaped char is never structural
    if (cur.inS) { if (c === "'") cur.inS = false; continue; }
    // `#` starts a comment only at a word boundary — and the boundary matters twice: an
    // escaped space (`echo a\ # …`) is not one, and `)` is one only when it closed a `(`
    // group, never when it closed a `$( ` (bash: `x=$(echo a)# x` expands, `(echo a)# x`
    // does not; both run under bash to prove it).
    const atWordStart = i === 0
      ? boundaryAtZero // spliced in from the line above, which ended in a backslash
      : (!prevEscaped && (/[\s;|&(`]/.test(line[i - 1])
        || (line[i - 1] === ")" && !substClose)));
    substClose = false;
    closedSubst = false;
    if (c === "#" && !cur.inD && atWordStart) break;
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
      if (cur.paren > 0) { cur.paren--; substClose = false; }
      else if (frames.length > 1 && !cur.inD) {
        frames.pop(); cur = frames[frames.length - 1]; substClose = true; closedSubst = true;
      }
      else if (frames.length > 1) { cur.paren = 0; substClose = false; }
      else { substClose = false; } // a stray `)` in outer code — a `case` pattern's `*)`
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
    if (c === "<" && line[i + 1] === "<" && !cur.inD) {
      if (line[i + 2] === "<") { i += 2; continue; } // here-string, not a heredoc
      const h = parseHeredoc(line, i + 2);
      if (h) opened.push(h); // ALL of them: `cat <<A <<B` opens two bodies, and a scanner
      i += 1;                // that reads the second one as code can lose a quote in it
      continue;
    }
  }
  // What a `#` at column 0 of a SPLICED-IN line would see. A trailing odd run of
  // backslashes removes the newline, so the next line does not start a new word — and the
  // character it inherits is the one before the backslashes, with the same rule as inside a
  // line: `)` is a boundary only when it closed a `(` group, never when it closed a `$(`.
  // Bash, both spliced forms run: `(echo a)\` + "# …" is a comment, `x=$(echo a)\` + "# …"
  // is not. A known limit sits beside this: a heredoc OPENED on a line that ends in `\`
  // splices the next line into the COMMAND, so this model treats that line as body.
  const trailing = trailingBackslashes(line);
  const splices = trailing % 2 === 1;
  // A run of backslashes is PAIRED, not read whole: `\\\` is two literal backslashes plus a
  // continuation, so the spliced-in line inherits a literal `\`, which is never a word
  // boundary — `#` after it is not a comment and the backtick runs (run under bash: it
  // prints `a \#` and executes boom). Only a run of exactly ONE backslash inherits the
  // character before it, and that character carries the `)`-rule above.
  const lastChar = trailing === 1 ? line.slice(0, line.length - 1).slice(-1) : "";
  const spliceBoundary = !splices ? true
    : trailing > 1 ? false // a literal `\` is inherited, and it is never a word boundary
    : lastChar === "" ? true
    : lastChar === ")" ? !closedSubst
    : /[\s;|&(`]/.test(lastChar);
  return { opened, splices, spliceBoundary };
}

/** Parse a heredoc operator starting just after its `<<`. */
function parseHeredoc(line, j) {
  const word = (k) => (/[A-Za-z_]/.test(line[k] ?? "") ? /^[A-Za-z0-9_]+/.exec(line.slice(k))[0] : null);
  const dash = line[j] === "-"; // `<<-` strips LEADING TABS, and only tabs
  if (dash) j++;
  while (line[j] === " " || line[j] === "\t") j++;
  const q = line[j];
  if (q === "'" || q === '"') {
    const close = line.indexOf(q, j + 1);
    return close < 0 ? null : { delim: line.slice(j + 1, close), quoted: true, dash };
  }
  if (q === "\\") { const w = word(j + 1); return w ? { delim: w, quoted: true } : null; }
  const w = word(j);
  return w ? { delim: w, quoted: false, dash } : null;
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
  const queue = []; // heredocs opened and not yet terminated, in the order bash reads them
  let heredoc = null;
  // A \ at the end of a code line removes the newline, so the next line does NOT
  // start at a word boundary: "echo a\" then "# `v1`" splices into
  // `echo a#`v1``, where the `#` follows a letter and so does not open a comment —
  // and the backtick runs (probed under bash). Inside a single-quoted string the backslash
  // is literal and the newline survives, so nothing splices.
  let prevSplice = false;   // the previous code line ended in `\`, so this one is spliced in
  let prevBoundary = true;  // ... and this is whether the character it inherits is a boundary
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const n = i + 1;
    if (heredoc) {
      // The terminator is an EXACT line: bash compares it before any trimming, so "A   "
      // does not close a heredoc opened with <<A (probed under bash: the body stays open,
      // so a backtick inside it is literal text and reporting it would be a false
      // positive). `<<-` strips leading TABS and nothing else — not spaces, not trailing
      // whitespace.
      const terminator = heredoc.dash ? raw.replace(/^\t+/, "") : raw;
      if (terminator === heredoc.delim) { heredoc = queue.shift() ?? null; continue; }
      // A quoted delimiter (`<<'TXT'`) expands nothing, which is the safe way to write one.
      // In an unquoted body a backslash still escapes, so `\`` is a literal backtick: strip
      // exactly the escapes a heredoc honours ($, backtick, backslash) before looking.
      if (!heredoc.quoted && raw.replace(/\\[$`\\]/g, "").includes("`")) {
        hits.push({ n, kind: "heredoc-body", line: raw });
      }
      continue;
    }
    // Inside a single-quoted string the backslash is literal and the newline survives, so
    // nothing splices and the next line starts a fresh word.
    const boundaryAtZero = prevSplice && !frames[frames.length - 1].inS ? prevBoundary : true;
    const out = scanLine(raw, frames, n, raw, hits, boundaryAtZero);
    for (const h of out.opened) queue.push({ ...h, openedAt: n });
    heredoc = heredoc ?? queue.shift() ?? null;
    prevSplice = out.splices;
    prevBoundary = out.spliceBoundary;
  }
  for (const open of [heredoc, ...queue].filter(Boolean)) {
    hits.push({ n: open.openedAt, kind: "unterminated-heredoc", line: lines[open.openedAt - 1] });
  }
  return hits.map((h) => `${name}:${h.n} [${h.kind}] ${String(h.line).trim()}`);
}

/** Every tracked file whose first line is a shell shebang. */
function shellFiles() {
  const git = spawnSync("git", ["-C", REPO, "ls-files", "-z"], { encoding: "utf8" });
  const listed = git.status === 0
    ? git.stdout.split("\0").filter(Boolean)
    : ["bin/pibar", "tests/live/census.sh", "tests/live/measure.sh"]; // the suite must still bite outside git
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
    // A here-string is not a heredoc. `<<<"$snap"` (bin/pibar:2235, verbatim) is the line
    // that defeated the first version of this scanner: read as `<<"$snap"` it opened a
    // phantom quoted heredoc that swallowed the file to EOF and reported nothing at all.
    { want: ["double-quoted-string"],
      src: "IFS=$'\\x1f' read -r ph holder expires grace term now_us <<<\"$snap\"\nylw \"and `c` here\"\n" },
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
    // Two heredocs on ONE line: bash reads both bodies, and the second one is where the
    // quote that hides a backtick lives. A scanner that registers only the first operator
    // reads the second body as code — and with quote state now carried across lines, the
    // apostrophe on its second line silences everything after it. Verified under bash: the
    // backtick RUNS, so it must be reported (as a body line, which is what it is).
    { want: ["heredoc-body"], src: 'cat <<A <<B\nA\nit\'s\n`boom`\nB\n' },
    // Where `#` starts a comment — three cases, each run under bash first: an escaped space
    // is not a word boundary (the first expands), and `)` is a boundary only when it closed
    // a `(` group, never when it closed a `$( ` (the second expands, the third does not).
    { want: ["command-substitution"], src: 'echo a\\ # `boom`\n' },
    { want: ["command-substitution"], src: 'x=$(echo a)# `boom`\n' },
    { want: [], src: '(echo a)# `boom`\n' },
    // A trailing `\` splices the next line in, so that line does not start at a word
    // boundary: `echo a\` + "# …" becomes `echo a# …`, where `#` follows a letter, is not a
    // comment, and the backtick runs (run under bash: it prints `a#` and executes boom).
    { want: ["command-substitution"], src: 'echo a\\\n# `boom`\n' },
    // A heredoc terminator is an EXACT line. `A   ` with trailing spaces does not close
    // `<<'A'`, so the body is still open and its backtick is literal text — run under bash,
    // which prints the body verbatim and never executes n4. Trimming the terminator here
    // used to close early and report a body line as code.
    { want: [], src: "cat <<'A'\nA   \n`n4`\nA\n" },
    // A spliced-in line inherits the character before its backslashes, and with it the
    // `)`-rule: `(echo a)\` + "# …" is a comment (bash prints `a`, runs nothing), while
    // `x=$(echo a)\` + "# …" is not (bash runs boom). Both spliced forms executed under bash;
    // the in-line twins above pin the same rule without the continuation.
    // Backslashes at EOL are PAIRED, not read whole: `\\\` is two literal backslashes plus a
    // continuation, so the spliced line inherits a literal `\` — never a word boundary, so
    // the `#` is not a comment and the backtick runs (run under bash: prints `a \#`, executes
    // boom). Reading the whole run as one escape was a false negative.
    { want: ["command-substitution"], src: 'echo a \\\\\\\n# `boom`\n' },
    { want: [], src: '(echo a)\\\n# `boom`\n' },
    { want: ["command-substitution"], src: 'x=$(echo a)\\\n# `boom`\n' },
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
  // The scan must cover the conductor AND the live scripts: the two shapes this file
  // pins came out of one of each, and a scan that only walks bin/ is a scan that can
  // pass while the next one ships in a harness.
  assert.ok(files.includes("bin/pibar"), `the scan must cover the conductor, saw: ${files.join(", ")}`);
  assert.ok(files.some((f) => f.startsWith("tests/live/")),
    `the scan must cover the live scripts, saw: ${files.join(", ")}`);
  const found = files.flatMap((f) => expandableBackticks(readFileSync(join(REPO, f), "utf8"), f));
  assert.deepEqual(found, [], `expandable backtick(s) — the shell RUNS these:\n${found.join("\n")}`);
});
