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

/** Strip a trailing `# comment` — only when the `#` is outside quotes and preceded by
 *  whitespace or line start, which is the only place bash treats it as a comment. */
function codeOnly(line) {
  let inD = false, inS = false, out = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") { out += c + (line[i + 1] ?? ""); i++; continue; }
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS) inD = !inD;
    else if (c === "#" && !inD && !inS && (i === 0 || /\s/.test(line[i - 1]))) break;
    out += c;
  }
  return out;
}

/** Index of the `)` closing the `$(` that starts at `open` (index of the `$`). */
function closeParen(s, open) {
  let depth = 0, inD = false, inS = false;
  for (let i = open + 1; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (inS) { if (c === "'") inS = false; continue; }
    if (c === "$" && s[i + 1] === "(") { depth++; i++; continue; }
    if (c === '"' && !inS) { inD = !inD; continue; }
    if (c === "'" && !inD) { inS = true; continue; }
    if (c === ")" && !inD && depth === 0) return i;
    if (c === ")" && depth > 0) depth--;
  }
  return s.length;
}

/**
 * Walk one line of code, reporting every backtick the shell would expand.
 * `$( ... )` is entered with fresh quote state, because it is parsed on its own.
 */
function walk(s, lineNo, raw, kind, hits) {
  let inD = false, inS = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (inS) { if (c === "'") inS = false; continue; }
    if (c === "$" && s[i + 1] === "(") {
      const end = closeParen(s, i);
      walk(s.slice(i + 2, end), lineNo, raw, kind, hits);
      i = end;
      continue;
    }
    if (c === '"') { inD = !inD; continue; }
    if (c === "'") { inS = true; continue; }
    if (c === "`") {
      // Inside double quotes this is a word someone meant to QUOTE; outside, it is an
      // old-style substitution the house style writes as $(...). One finding per quoted
      // word, not per backtick: the pair is the thing that runs. (A heredoc body reports
      // once per line, since there is no string boundary to count there.)
      hits.push({ n: lineNo, kind: inD ? "double-quoted-string" : kind, line: raw });
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === "\\") { j += 2; continue; }
        if (s[j] === "`") break;
        j++;
      }
      i = j;
      continue;
    }
  }
}

/** Positions of `line` that are OUTSIDE any quote — a heredoc operator only counts there.
 *  Without this, `sed -n "/<<'PYEOF'/,/^PYEOF$/p"` reads as a heredoc and swallows the file. */
function unquotedMask(line) {
  const mask = new Array(line.length).fill(true);
  let inD = false, inS = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") { mask[i] = false; if (i + 1 < line.length) mask[i + 1] = false; i++; continue; }
    if (c === "'" && !inD) { inS = !inS; mask[i] = false; continue; }
    if (c === '"' && !inS) { inD = !inD; mask[i] = false; continue; }
    if (inD || inS) mask[i] = false;
  }
  return mask;
}

/** The first heredoc opened on this line, and whether its delimiter is quoted.
 *  The lookbehind and the `(?!<)` are load-bearing: `<<<WORD` is a HERE-STRING, and a
 *  matcher that reads the last two `<` of `<<<"$snap"` as `<<"$snap"` opens a phantom
 *  quoted heredoc that then swallows the rest of the file and reports nothing about it.
 *  That is how this scanner first passed over the real bug at `bin/pibar:1323`. The
 *  unquoted mask is the second half of the same lesson: `sed -n "/<<'PYEOF'/…"` is a
 *  string that MENTIONS a heredoc, and it opened a phantom one too. */
function heredocStart(line) {
  const code = codeOnly(line);
  const mask = unquotedMask(code);
  const re = /(?<![<\w])<<(?!<)(-?)[ \t]*(?:(['"])([^\s'"]+)\2|\\?([A-Za-z_][A-Za-z0-9_]*))/g;
  for (let m = re.exec(code); m !== null; m = re.exec(code)) {
    if (!mask[m.index]) continue; // the `<<` sits inside a quoted string: not an operator
    const delim = m[3] ?? m[4];
    return { delim, quoted: m[2] !== undefined || m[0].includes("\\") };
  }
  return null;
}

/** Every expandable backtick in `text`, as `file:line [kind] source`.
 *  A heredoc still open at EOF is reported too: the alternative is a scanner that loses
 *  its place and goes quiet, and a lint that passes because it stopped reading is worse
 *  than no lint, because it is trusted. */
export function expandableBackticks(text, name) {
  const lines = text.split("\n");
  const hits = [];
  let heredoc = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const n = i + 1;
    if (heredoc) {
      const terminator = raw.replace(/^\t+/, "").trim();
      if (terminator === heredoc.delim) { heredoc = null; continue; }
      // A quoted delimiter (`<<'TXT'`) expands nothing, which is the safe way to write one.
      // Inside an unquoted body a backslash still escapes, so `\`` is a literal backtick —
      // strip exactly the escapes a heredoc honours ($, backtick, backslash) before looking.
      const body = raw.replace(/\\[$`\\]/g, "");
      if (!heredoc.quoted && body.includes("`")) hits.push({ n, kind: "heredoc-body", line: raw });
      continue;
    }
    if (/^\s*#/.test(raw)) continue; // a whole-line comment is never expanded
    walk(codeOnly(raw), n, raw, "command-substitution", hits);
    const h = heredocStart(raw);
    if (h) heredoc = { delim: h.delim, quoted: h.quoted, openedAt: n };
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
    // A here-string is not a heredoc. `<<<"$snap"` (bin/pibar:765) is the line that
    // defeated the first version of this scanner: read as `<<"$snap"` it opened a phantom
    // quoted heredoc that swallowed the file to EOF and reported nothing at all.
    { want: ["double-quoted-string"], src: 'IFS=$\\x1f read -r a b <<<"$snap"\nylw "and `c` here"\n' },
    { want: ["double-quoted-string", "double-quoted-string"],
      src: 'read -r x <<< "a `b`"\nylw "and `c` here"\n' },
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
