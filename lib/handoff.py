#!/usr/bin/env python3
"""The handoff's SHAPE, in ONE program, asked by TWO callers.

`pibar handoff` asks it BEFORE the file is written — while the brief is still a draft and
re-writing it costs a minute — and `pibar run` asks it AGAIN at the boundary, before the
first engine verb, because a handoff a hand typed never passed through the tool and the
leg would otherwise read a brief nobody checked. One rule, one implementation: the same
class of defect is on the record in pi-patchkit (`patch -R --dry-run` and a per-file line
check calling one half-applied tree two different things), and here the two sides of the
drift are a draft and a swap.

WHAT IS CHECKED IS SHAPE, NEVER QUALITY. The protocol is `docs/handoff-protocol.md`, and this program is the only
place its rules are implemented. A handoff is
valid when:

  * §0–§6 are present and non-empty and §7 RESULT is ABSENT — the conductor appends the
    RESULT when the leg ends, so a handoff that arrives with an answer already in it was
    typed, not run;
  * the front matter carries the keys the protocol names, so the record stays traceable
    to the session that asked (`id role engine parent_session cwd scope gate deadline_s`);
  * every measurement-shaped number in §1/§2/§3/§5/§6 sits beside the command that
    produces it — the highest-value rule in the protocol, and the one `SESSION_G.md` paid
    for twice, with two dead numbers found by hand;
  * every §4 STATE line carries a command AND a stamp. §4 is the tool's section, so a §4
    that reads like prose is a §4 somebody typed. The protocol's own `inherited: <path>`
    line is its exception and its own stamp — but ONLY in stamp position, leading the line
    or standing in a parenthetical of its own, and there the named gate file must EXIST;
    a marker mentioned inside a sentence or a code span is prose ABOUT a gate, not a stamp
    ON a line;
  * no diary markers: a handoff is a message to a session that was not in the room;
  * every pointer resolves in `--repo`: `file:line` exists and is that long, `§` names a
    heading that exists, a sha is `git cat-file -e`-able. A pointer to a place that is
    not there is the one defect a cold reader cannot tell from a pointer it has simply
    not followed yet — and a wrong pointer the brief carried is on the record.

A BARE PATH IS NOT A POINTER. `lib/handoff.py` inside a command line is a thing to run,
and nothing here can tell that from a thing to read; only the `file:line` shape is a
pointer, and only pointers are resolved. A number is measurement-shaped when it carries
two digits or a decimal point — the shape the dead numbers had (`459`, `144 247`, `5.6`) —
so prose about "two boxes" is not refused. A `~` in FRONT of one means *approximately*, not
*not measured*: this house writes its measured prose as `~176 tok/s`, so a tilde does not
excuse a number. A `file:line` or a stamp on a line does not make a number attended: a
location is not a command.

The stamp is checked for PRESENCE, not authenticity — a hand can type a timestamp. What
makes a hand-typed §4 impossible is that it has to survive the boundary in `run`, where
this same program asks again and there is no engine left to blame for the refusal.

Usage:
  handoff.py check FILE|‑ [--repo DIR]   check a handoff (DIR default: cwd)
  handoff.py example                     print the example the writer is told to match

Exit 0 and `ok` with its counts on stdout when the shape holds; exit 1 and one reason per
line on stderr when it does not; exit 2 on a usage or IO error — a file that is not there
is never reported as a handoff that is wrong; exit 3 when the CHECKER itself failed, since
a crash is not a verdict and a caller that reads one as a refusal is guessing.
"""

import os
import re
import subprocess
import sys

US = "\x1f"

# §0 is the front matter and has no heading of its own. §7 is the conductor's, appended
# when the leg ends: at send time its ABSENCE is the check, and a REFERENCE to it is
# legal, because §6 is where "read the answer here" belongs.
SECTIONS = {1: "TASK", 2: "REASONING", 3: "JOB", 4: "STATE", 5: "RULINGS", 6: "NEXT",
            7: "RESULT"}
SENT = (1, 2, 3, 4, 5, 6)
# Where a bare number is a claim that needs its command. §4 has the stricter rule of its
# own (command AND stamp), so it is not in this list.
NUMBERED = (1, 2, 3, 5, 6)
FM_KEYS = ("id", "role", "engine", "parent_session", "cwd", "scope", "gate", "deadline_s")
# Front matter whose VALUE is an identifier, not a pointer: a session id is 8 hex chars
# that look exactly like a short sha and resolve nowhere.
FM_OPAQUE = ("parent_session", "id", "sent_at_fill")

FM_LINE = re.compile(r"^\s*([A-Za-z_][\w.]*)\s*:\s*(.*)$")
HEADING = re.compile(r"^\s{0,3}#{1,6}\s+(.*?)\s*$")
LIST_START = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+")
SEC_NUM = re.compile(r"^[§\s.#]*(\d)\b")
FENCE = re.compile(r"^\s*(```|~~~)")

# A command is something you could paste: a backticked span of two or more words, the
# protocol's `label::command` measure form, an arrow carrying a value out of a command, or
# an assignment to a call. Cheap on purpose — the defect is the BARE number in prose, and
# a rule that audited every span would refuse prose until somebody switched it off.
CODE = re.compile(r"`([^`\n]+)`")
ARROW = re.compile(r"->|→")
CALL = re.compile(r"=\s*[A-Za-z_][\w.]*\(")
MEASURE = re.compile(r"[\w.-]+::\s*[^\s`]")
# The protocol's §4 shape for a gate the repo declares: `§4 stamps inherited: <path>`.
# The marker is a STAMP in two positions only — leading the line, or a parenthetical that
# holds nothing else — and that position test is the whole answer to that shape: a marker that
# counts anywhere it appears is a marker you can hide in a code span, and
#     - `the gate is inherited: .gate and it passed`
# passed with nothing measured, because the span satisfied the command rule and the marker
# waived the stamp. Prose ABOUT a gate is not a stamp ON a line.
# `]` is NOT in the excluded classes, and that is why: a gate name may legally contain one
# (`weird].gate`), and excluding it truncated the name so the real file was refused as
# missing. It was never load-bearing for the mismatched-bracket case — with the closer
# required to match the opener, and the command waiver gated on a surviving stamp, `(x]` and
# `[x)` fall through to the normal rules whatever the path class swallows.
INHERITED = re.compile(r"\binherited:\s*[`'\"]*([^\s`'\",;)]+)", re.I)
INHERITED_LEAD = re.compile(r"^inherited:\s*[`'\"]*([^\s`'\",;)]+)", re.I)
# The closer must MATCH the opener: one character class for both brackets let
# `(inherited: .gate]` read as a parenthetical of its own.
INHERITED_PAREN = re.compile(
    r"(?:\(\s*inherited:\s*[`'\"]*([^\s`'\",;)]+)[`'\"]*\s*\)"
    r"|\[\s*inherited:\s*[`'\"]*([^\s`'\",;)]+)[`'\"]*\s*\])", re.I)
# The line IS nothing but the stamp, so the command lives in the file it names and the
# command rule is waived too. Trailing punctuation is allowed on EITHER side of the closing
# quote (`- inherited: ".gate,"` was refused while `- inherited: .gate,` passed), and
# the pattern is lazy so a sentence's own full stop does not end up inside the path.
INHERITED_ONLY = re.compile(
    r"^inherited:\s*[`'\"]*([^\s`'\",;)]+?)[.,;]?[`'\"]*[.,;]?\s*$", re.I)
SURROUND = re.compile(r"^[(\[]\s*|\s*[)\]]\s*$")


def gate_path(match):
    """The gate a stamp names, with the sentence's punctuation taken off its tail — so
    `- inherited: .gate.` means `.gate`, the same file `- inherited: .gate` means. The two
    bracket alternations capture in different groups, so every group is asked."""
    if not match:
        return ""
    named = [one for one in match.groups() if one]
    return named[0].rstrip(".,;") if named else ""

# Measurement-shaped: two digits or a decimal, not attached to a word (§4, Q6_K_XL),
# not a port (:8100), not a version (1.2.3), not a date, not a `file:line` location.
#
# The run is matched WITHOUT a trailing assertion and its TAIL is tested in code, and that
# is a correctness choice, not a style one. A trailing assertion is what made the pattern
# quadratic: `…(?![\w.])` or a trailing `[x×]` forces the engine to backtrack the whole run
# at every start position the lookbehind admits, and a comma-separated list admits one at
# every comma (measured on a 200 KB list: 82.9 s for the `[x×]` form, and 79.4 s for the
# guarded version once a single `1x` sat earlier on the line — the guard is per-line, so it
# re-armed the whole run). Match the run once, look at the one character after it: linear
# on every input, and the same rule.
#
# `~` is NOT in the lookbehind class, and that is the point: a tilde in front of a number means
# approximately, and this house writes its measured prose exactly that way (`~176 tok/s`,
# `~1800 s`), so keeping `~` out hid every approximate measurement from the highest-value
# rule in the protocol. Paths are safe: a `file:line` is scrubbed before this runs, and a
# home-relative path puts `/` after the tilde, not a digit.
RUN = re.compile(r"(?<![\w.:@/§#-])\d[\d,]*(?:\.\d+)?")
ISO = re.compile(r"\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?Z?)?")
STAMP = re.compile(r"\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?Z?)?|(?<![\w.])@\d{9,11}(?!\w)")

URL = re.compile(r"\b\w+://\S+")
UUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
                  r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
FILE_LINE = re.compile(r"(?<![\w/.~-])((?:[~.]?[\w@+-]+)(?:/[\w@.+-]+)*\.\w{1,8}|"
                       r"[\w@+-]+(?:/[\w@.+-]+)+):(\d+)")
# `ED/Splash:8100` and `127.0.0.1:8100` are an endpoint and a port, not a file and a line:
# a NAME whose every segment starts upper-case has no dot and no lowercase head, and an
# address is all digits and dots. `bin/pibar:612` — the house pointer shape, no extension —
# stays a pointer.
NOT_A_PATH = re.compile(r"^(?:[A-Z][\w+-]*/)+[A-Z][\w+-]*$|^\d+(?:\.\d+){3}$")
# A sha must hold a letter AND a digit: `1073741824` is a byte count, `deadbeef` is a
# joke, and a real short sha that is all digits is rare enough to be worth the miss.
SHA = re.compile(r"(?<![\w.~/-])([0-9a-f]{7,40})(?![\w.~/-])")
SECREF = re.compile(r"§\s*([A-Za-z][\w.-]*(?:[ -][A-Za-z][\w.-]*){0,3}|\d+)")
MD_PATH = re.compile(r"[\w@.~/+-]+\.md(?![\w])")
# A `§ Gates for the surface` is a reference to "Gates" plus a sentence.
STOP = {"the", "a", "an", "of", "for", "to", "and", "or", "in", "on", "is", "are", "that",
         "this", "which", "see", "with", "at", "by", "as", "it", "its", "names", "says"}

# The shapes a transcript leaves behind. Every one of them costs a cold reader a turn to
# skip, and none of them is a fact about the code.
DIARY = [
    re.compile(r"\bI(?:'ll|\s+(?:think|thought|felt|feel|believe|guess|reckon|tried|was "
               r"going|decided|realized|noticed|am not sure|will))\b", re.I),
    re.compile(r"\bwe (?:think|thought|felt|feel|believe|decided|discussed|talked|"
               r"agreed|tried|ended up|went with|settled on)\b", re.I),
    re.compile(r"\bas (?:I|we) (?:said|noted|mentioned|discussed|agreed)\b", re.I),
    re.compile(r"\b(?:recap|tl;?dr|by the way|btw|fwiw|for context|long story short|"
               r"at this point|going forward)\b", re.I),
    # An apostrophe is required: "let's" is a diary voice, "this lets the reader" is prose.
    re.compile(r"\blet['\u2019]s\b|\blet us\b", re.I),
    re.compile(r"^\s*(?:user|assistant|SM|SD|human)\s*:", re.I),
    re.compile(r"\b(?:anyway|so yeah|ok so|basically|actually|honestly)\b", re.I),
]


# ------------------------------------------------------------------- the parse

def parse_front_matter(lines):
    """-> (fields [(lineno, key, value)], body_start_index).

    A fenced block (`---` … `---`) or a bare run of `key: value` lines, and at most one
    leading `#` title above it. The fence is optional because the protocol names the keys,
    not a format, and a writer that pastes them under the title is writing a legal
    handoff; a title is allowed for the same reason.
    """
    i = 0
    while i < len(lines) and not lines[i].strip():
        i += 1
    # A `#` title above the block is allowed — but only when a block actually follows it.
    # Consuming any leading heading would swallow `## 1. TASK` on a handoff with no front
    # matter, and the reader would be told §1 is missing when the truth is §0 is.
    save = i
    if i < len(lines) and HEADING.match(lines[i]):
        probe = i + 1
        while probe < len(lines) and not lines[probe].strip():
            probe += 1
        if probe < len(lines) and (lines[probe].strip() in ("---", "~~~")
                                   or FM_LINE.match(lines[probe])):
            i = probe
        else:
            i = save

    fields = []
    if i < len(lines) and lines[i].strip() in ("---", "~~~"):
        fence = lines[i].strip()
        i += 1
        while i < len(lines) and lines[i].strip() != fence:
            m = FM_LINE.match(lines[i])
            fields.append((i + 1, m.group(1) if m else "",
                           m.group(2).strip() if m else lines[i].strip()))
            i += 1
        i += 1
        return fields, i
    while i < len(lines):
        m = FM_LINE.match(lines[i])
        if not m or HEADING.match(lines[i]):
            break
        fields.append((i + 1, m.group(1), m.group(2).strip()))
        i += 1
    return fields, i


def section_of(heading):
    m = SEC_NUM.match(heading)
    if m:
        return int(m.group(1))
    upper = heading.upper()
    for number, name in SECTIONS.items():
        if re.search(r"\b%s\b" % name, upper):
            return number
    return None


def parse_sections(lines, start):
    """-> ({number: {at, heading, body}}, extras).

    A section ends at the next heading of ANY kind, so an unnumbered heading inside §2
    closes §2 rather than extending it: the reader of a handoff navigates by headings, and
    so does this parse. A section that appears twice is an extra, not a merge — the reader
    takes the first and the writer meant the second.
    """
    sections, extras = {}, []
    current = None
    for index in range(start, len(lines)):
        line = lines[index]
        m = HEADING.match(line)
        if m:
            number = section_of(m.group(1))
            if number is None:
                extras.append({"at": index + 1, "heading": m.group(1)})
                current = None
                continue
            if number in sections:
                extras.append({"at": index + 1, "heading": m.group(1), "duplicate": number})
                current = None
                continue
            sections[number] = {"at": index + 1, "heading": m.group(1), "body": []}
            current = number
            continue
        if current is not None:
            sections[current]["body"].append((index + 1, line))
    return sections, extras


def fence_state(lines, start):
    """(the line numbers inside a ``` fence, the line an UNCLOSED fence opened on).

    Verbatim output is not the writer's prose, so it is not linted. But a fence that never
    closes would hide the REST of the file from every rule, and a validator with a bypass
    is not a gate — so the unclosed case is reported, not silently honoured.
    """
    inside, opened, skip = False, None, set()
    for index in range(start, len(lines)):
        line = lines[index]
        if FENCE.match(line):
            inside = not inside
            opened = index + 1 if inside else None
            skip.add(index + 1)
            continue
        if inside:
            skip.add(index + 1)
    return skip, opened


def join_wraps(pairs):
    """Physical lines joined the way a reader joins them.

    A bullet that wraps at the column limit is ONE claim, and a command written on its
    second line is beside the number on its first. Judging physical lines instead would
    refuse every handoff written in this house's wrapped prose — and a rule that refuses
    correct input is a rule that gets switched off. A heading, a fence, or a new list
    marker starts a new item; anything else continues the one before it.

    Each item keeps the offset its lines start at inside the joined text, because a
    refusal has to name the PHYSICAL line the token sits on, and the only honest map from
    a match in the joined text back to a line is the offset it came from.
    """
    items = []
    for number, line in pairs:
        if not items or HEADING.match(line) or FENCE.match(line) or LIST_START.match(line):
            items.append({"lines": [(number, line)], "text": line, "at": [0]})
        else:
            item = items[-1]
            item["at"].append(len(item["text"]) + 1)
            item["lines"].append((number, line))
            item["text"] += " " + line
    return items


def item_text(item):
    return item["text"]


def locate(item, offset):
    """The physical line a match falls in, from its offset in the joined text.

    Substring search was the first attempt and it lies: `48` is inside `480`, so a refusal
    about the second line named the first. A match is named by the line its START falls in;
    only an unknown (None) offset falls back to the item's first line.
    """
    if offset is None:
        return item["lines"][0][0]
    found = item["lines"][0][0]
    for (number, _), start in zip(item["lines"], item["at"]):
        if start > offset:
            break
        found = number
    return found


# ------------------------------------------------------------------ the rules

def has_command(line):
    for span in CODE.findall(line):
        body = span.strip()
        if not body:
            continue
        if len(body.split()) >= 2 or "->" in body or "→" in body or body.endswith("()"):
            return True
        if re.search(r"[|&$><=]", body) or re.match(r"^-{1,2}\w", body):
            return True
    if MEASURE.search(line) or CALL.search(line):
        return True
    # `npm test -q -> 1109 OK`: the arrow is the protocol's own front-matter shape, and
    # what sits left of it is the command that produced what sits right of it.
    for match in ARROW.finditer(line):
        left = line[:match.start()]
        if re.search(r"[\w)]\s", left) or "/" in left:
            return True
    return False


def scrub(line):
    """Blank out the shapes that are not measurements, WITHOUT moving any offset: a
    refusal names the physical line a number sits on, and that map is only honest if the
    scrubbed text is the same length as the text it came from.
    """
    for pattern in (UUID, URL, FILE_LINE, ISO):
        line = pattern.sub(lambda match: " " * len(match.group(0)), line)
    return line


def shown(token):
    """A token short enough to put in a log line: a refusal about a 200 KB paste must not
    paste it back into pibar's log and into `result.exit`."""
    return token if len(token) <= 40 else token[:37] + "\u2026"


def bare_numbers(line):
    """[(token, offset)] — the measurement-shaped numbers in a line, with the
    non-measurements taken out. The offset is in the SAME text the caller searched, so a
    refusal can name the physical line the number sits on."""
    text = scrub(line)
    out = []
    for match in RUN.finditer(text):
        token = match.group(0)
        end = match.end()
        tail = text[end:end + 1]
        after = text[end + 1:end + 2]
        if tail in ("x", "\u00d7"):
            # A multiplier keeps its `x` glued to it (`5.6x`, `7\u00d7`); the word guard that keeps
            # `v1.2` and `Q6_K_XL` out of the measurements would keep it out too, so the tail is
            # tested here rather than asserted in the pattern.
            if after.isalnum() or after == "_":
                continue
            token += tail
        elif (tail.isalnum() or tail in "._") and tail:
            # Glued to a word (`27B`, `128GB`) or a longer version (`v1.2.3`): not a claim
            # this rule can check, and refusing it would refuse ordinary prose.
            continue
        if len(re.sub(r"\D", "", token)) < 2 and "." not in token:
            continue
        if re.search(r"\blines?\s*$|\bat\s*$|\bL$", text[:match.start()], re.I):
            continue
        out.append((token, match.start()))
    return out


def strip_noise(line):
    return UUID.sub(" ", URL.sub(" ", line))


def pointers(line):
    """(file:line, sha) candidates on one line."""
    text = FILE_LINE.sub(" ", strip_noise(line))
    found = [(m.group(1), int(m.group(2))) for m in FILE_LINE.finditer(line)
             if not NOT_A_PATH.match(m.group(1))]
    shas = []
    for match in SHA.finditer(text):
        token = match.group(1)
        if re.search(r"[a-f]", token) and re.search(r"\d", token):
            shas.append(token)
    return found, shas


def resolve_path(repo, path):
    expanded = os.path.expanduser(os.path.expandvars(path))
    return expanded if os.path.isabs(expanded) else os.path.join(repo, expanded)


def secref_words(ref):
    """Trim the TRAILING stop words off a §-reference: `Gates of the repo` -> `Gates of
    the` -> `Gates`. A reference runs to the end of its phrase and the phrase is not part
    of the heading's name; a leading word is kept, because `The rules` IS a heading's
    name. Resolution is a two-way substring test, so an over-long reference still matches
    a heading it contains."""
    words = re.split(r"[ -]+", ref.strip())
    while len(words) > 1 and words[-1].lower() in STOP:
        words.pop()
    return " ".join(words)


def matches(ref, heading):
    ref, heading = ref.lower().strip(), heading.lower().strip()
    return bool(ref) and (ref in heading or heading in ref)


def check_pointers(scan, sections, repo, reasons, counters):
    """Every `file:line`, sha and `§` reference resolves — or the send is refused.

    Front matter and body are scanned together by the caller: `scope:` is where the shas
    live and §3 is where the files are, and a rule that read only the body would miss half
    of what a reader is asked to believe.
    """
    own = [info["heading"] for info in sections.values()]
    headings = {}
    git = {}

    def headings_of(path):
        key = resolve_path(repo, path)
        if key not in headings:
            try:
                with open(key, encoding="utf-8") as fh:
                    headings[key] = {m.group(1) for m in
                                     (HEADING.match(one) for one in fh) if m}
            except OSError:
                headings[key] = None
        return headings[key]

    def git_ok():
        if "ok" not in git:
            git["ok"] = subprocess.call(["git", "-C", repo, "rev-parse", "--git-dir"],
                                        stdout=subprocess.DEVNULL,
                                        stderr=subprocess.DEVNULL) == 0
        return git["ok"]

    for number, line in scan:
        files, shas = pointers(line)
        for path, line_no in files:
            counters["pointers"] += 1
            target = resolve_path(repo, path)
            if not os.path.isfile(target):
                reasons.append(f"line {number}: the pointer {path}:{line_no} names a file "
                               f"that is not in {repo} — say where it is, or drop it")
                continue
            try:
                with open(target, "rb") as fh:
                    enough = sum(1 for _ in fh) >= line_no
            except OSError:
                enough = False
            if not enough:
                reasons.append(f"line {number}: {path} has fewer than {line_no} lines — "
                               "the pointer points past the end of the file")
        for sha in shas:
            counters["pointers"] += 1
            if not git_ok():
                reasons.append(f"line {number}: {repo} is not a git repository, so the sha "
                               "in this handoff cannot be resolved")
                continue
            if subprocess.call(["git", "-C", repo, "cat-file", "-e", sha],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) != 0:
                reasons.append(f"line {number}: sha {sha} is not an object in {repo} "
                               "(`git cat-file -e` fails) — a sha a reader cannot check is "
                               "a claim, not a pointer")
        for match in SECREF.finditer(strip_noise(line)):
            ref = match.group(1).strip().rstrip(".,;:)")
            if ref.isdigit():
                counters["pointers"] += 1
                # A §-reference with more digits than a section number can never be one —
                # and `int()` of a string longer than 4300 digits RAISES in Python 3.11+, so
                # the length is tested before the conversion. A linter that crashes on absurd
                # input is worse than one that refuses it: the caller cannot tell a crash
                # from a verdict.
                if len(ref) <= 4 and int(ref) in (0, 7):
                    continue
                if len(ref) > 4 or int(ref) not in sections:
                    reasons.append(f"line {number}: §{shown(ref)} names a section this "
                                   "handoff does not have")
                continue
            name = secref_words(ref)
            if len(name) < 3:
                continue
            counters["pointers"] += 1
            resolved = False
            for path in MD_PATH.findall(line):
                found = headings_of(path)
                if found is None:
                    reasons.append(f"line {number}: {path} is not in {repo}, so §{ref} "
                                   "names a heading in a file that is not here")
                    resolved = True
                    break
                if any(matches(name, one) for one in found):
                    resolved = True
                    break
            if not resolved and any(matches(name, one) for one in own):
                resolved = True
            if not resolved:
                reasons.append(f"line {number}: §{ref} names no heading — not in this "
                               "handoff, and no file named on the line has it")


def check(text, repo="."):
    """-> (ok, reasons, stats)."""
    reasons = []
    counters = {"pointers": 0, "state": 0}
    lines = text.splitlines()
    fields, start = parse_front_matter(lines)

    # ---- §0: the front matter, and the keys the protocol names.
    keys = {}
    for number, key, value in fields:
        if key:
            keys.setdefault(key.lower(), (number, value))
        else:
            reasons.append(f"line {number}: {value[:48]!r} is in the front matter but is "
                           "not `key: value` — the reader of this block is a program")
    if not fields:
        reasons.append("no front matter: §0 is the machine-readable block and it is what "
                       "makes a handoff traceable — " + ", ".join(FM_KEYS) + " are required")
    # With no block at all, the one reason IS the missing block: nine more lines naming
    # every key it would have held is noise on top of the answer.
    for key in (FM_KEYS if fields else ()):
        if key not in keys:
            reasons.append(f"front matter has no {key}: the protocol names it and the "
                           "conductor reads it")
        elif not keys[key][1]:
            reasons.append(f"front matter {key}: is empty — a key with no value is a key "
                           "the reader has to guess at")
    if keys.get("deadline_s", ("", ""))[1]:
        if not re.fullmatch(r"\d+", keys["deadline_s"][1].split("#")[0].strip()):
            reasons.append("front matter deadline_s wants whole seconds — the leg's "
                           "deadline is arithmetic, not prose")

    # The fence map is read BEFORE the sections: the parse stays fence-blind — that is
    # the pinned design, a heading in a fence IS a heading — but a duplicate refusal
    # whose line sits in a fence can name its cause, because the writer who fenced a
    # `#` shell comment deserves better than a line number and a shrug.
    skip, opened = fence_state(lines, start)
    sections, extras = parse_sections(lines, start)
    for extra in extras:
        if "duplicate" in extra:
            if extra["at"] in skip:
                reasons.append(
                    f"line {extra['at']}: §{extra['duplicate']} appears twice — and this "
                    "line sits inside a code fence: a quoted heading is still a heading, "
                    "because the parser reads a heading in a fence too (a `#` shell "
                    "comment is the usual culprit — its words can name a section). "
                    "Delete the quote, or make it not a heading")
            elif sections[extra["duplicate"]]["at"] in skip:
                reasons.append(
                    f"line {extra['at']}: §{extra['duplicate']} appears twice — and the "
                    "FIRST heading is inside a code fence: a quoted heading is still a "
                    "heading, because the parser reads a heading in a fence too (a `#` "
                    "shell comment is the usual culprit — its words can name a section). "
                    "Delete the quoted heading or make it not a heading; the section "
                    "named here is the real one")
            else:
                reasons.append(f"line {extra['at']}: §{extra['duplicate']} appears twice — a "
                               "reader takes the first and the writer meant the second")

    # ---- the sections, and the RESULT that must not be there yet.
    for number in SENT:
        info = sections.get(number)
        if info is None:
            reasons.append(f"§{number} {SECTIONS[number]} is missing — the delegate reads "
                           "1/2/3/5/6 and the tool writes 4, so a section that is not "
                           "there is a question the leg cannot answer")
            continue
        if not any(line.strip() for _, line in info["body"]):
            reasons.append(f"§{number} {SECTIONS[number]} (line {info['at']}) is empty — a "
                           "heading nobody filled in is a section the reader cannot use")
    if 7 in sections:
        reasons.append(f"line {sections[7]['at']}: §7 RESULT is present at send time — the "
                       "conductor appends it when the leg ends, so a handoff that arrives "
                       "with an answer already in it was typed, not run")

    # ---- fences: verbatim output is not linted, and a fence that never closes is a
    # refusal, because the alternative is a way to hide a claim from this checker.
    if opened:
        reasons.append(f"line {opened}: a code fence opens here and never closes — "
                       "everything after it would be read as verbatim output and never "
                       "checked, which is a bypass of every rule in this file")
    opaque = {n for n, key, _ in fields if key.lower() in FM_OPAQUE}
    scan = [(number, line) for number, line in enumerate(lines, 1)
            if line.strip() and number not in skip and number not in opaque]

    # ---- numbers beside commands, and the diary. Both read LOGICAL lines: a bullet that
    # wraps at the column limit is one claim, and the refusal names the physical line the
    # token sits on so the writer can find it.
    for number in NUMBERED:
        info = sections.get(number)
        if info is None:
            continue
        pairs = [(n, l) for n, l in info["body"]
                 if n not in skip and l.strip() and not HEADING.match(l)]
        for item in join_wraps(pairs):
            text = item_text(item)
            if has_command(text):
                continue
            for token, offset in bare_numbers(text):
                reasons.append(f"line {locate(item, offset)} (§{number} "
                               f"{SECTIONS[number]}): {shown(token)} is a number with no "
                               "command beside it — put the command that produces it on "
                               "the line, or drop the number")
    for item in join_wraps(scan):
        text = item_text(item)
        for pattern in DIARY:
            found = pattern.search(text)
            if found:
                reasons.append(f"line {locate(item, found.start())}: "
                               f"{found.group(0).strip()!r} is a diary marker — a handoff "
                               "is a message to a session that was not in the room, not a "
                               "transcript of the one that was")
                break

    # ---- §4: the tool's section, so command AND stamp, one claim at a time.
    state = sections.get(4)
    if state is not None:
        pasted = [n for n, line in state["body"] if FENCE.match(line)]
        if pasted:
            reasons.append(f"line {pasted[0]}: §4 STATE is a paste, not a list — every "
                           "line of it carries its own command and its own stamp, which is "
                           "what makes a hand-typed §4 impossible")
        pairs = [(n, l) for n, l in state["body"] if n not in skip and l.strip()]
        for item in join_wraps(pairs):
            text = item_text(item).strip()
            if text.startswith("|") and set(text) <= set("|-: "):
                continue
            counters["state"] += 1
            at = item["lines"][0][0]
            # The bullet is stripped first: every §4 line in the house shape is bulleted,
            # and testing the raw line made the `inherited:` branch unreachable.
            stripped = LIST_START.sub("", text, count=1).strip()
            # `inherited: <path>` is the protocol's own §4 shape for a gate the repo
            # declares — "§4 stamps `inherited: <path>`", so the marker IS the stamp and
            # the command lives in the file it names. THREE tests, because every waiver has
            # cost a round: the marker counts only in STAMP POSITION (leading the
            # line, or a parenthetical of its own), it waives the TIMESTAMP (and the named
            # gate file is then checked to EXIST), and it waives the COMMAND only when the
            # line is nothing but the stamp. A marker you may mention anywhere is a
            # hand-typed §4 with a stamp-shaped hole in it.
            lead = INHERITED_LEAD.match(stripped)
            stamp = lead or INHERITED_PAREN.search(stripped)
            gate = gate_path(stamp)
            if stamp and not gate:
                stamp = None            # `inherited: .` names no gate: not a stamp at all
            mentioned = stamp or INHERITED.search(stripped)
            if stamp:
                counters["pointers"] += 1
                if not os.path.isfile(resolve_path(repo, gate)):
                    # "looked for as written" for an absolute path: resolve_path hands an
                    # absolute path straight through, so naming the repo would point the
                    # reader at a directory that was never searched.
                    where = "as written" if os.path.isabs(gate) else f"from {repo}"
                    reasons.append(f"line {at} (§4 STATE): inherited: {gate} is not a file "
                                   "the leg can run — the gate this line inherits has to "
                                   f"be there (looked for {where})")
            # The command waiver belongs to a stamp that SURVIVED: one bypass was where
            # `- inherited: .` (path strips to nothing) and `- (inherited: .no-such` (an
            # unclosed bracket, so no stamp at all) reached this `continue` on the shape of
            # the text alone and passed §4 with nothing measured and no gate verified. A
            # waiver keyed on how the line LOOKS is a waiver a hand can type; keyed on the
            # stamp it has to be.
            if stamp and INHERITED_ONLY.match(SURROUND.sub("", stripped)):
                continue
            if not has_command(text):
                reasons.append(f"line {at} (§4 STATE): {text[:56]!r} states a fact with no "
                               "command — §4 is what was MEASURED, so name the command "
                               "that measured it"
                               + (" (an `inherited:` marker stamps a line; it does not "
                                  "measure one)" if stamp else ""))
            if not stamp and not STAMP.search(text):
                reasons.append(f"line {at} (§4 STATE): no stamp — the tool stamps every "
                               "STATE line with the time it took the reading "
                               "(2026-11-27T10:11:12Z or @1764230472), and an unstamped §4 "
                               "is a §4 somebody typed by hand"
                               + (" An `inherited:` marker stamps a line when it LEADS it "
                                  "or stands in a parenthetical of its own; inside a "
                                  "sentence or a code span it is prose about a gate."
                                  if mentioned else ""))

    check_pointers(scan, sections, repo, reasons, counters)
    stats = {"sections": sum(1 for n in SENT if n in sections),
             "state": counters["state"], "pointers": counters["pointers"]}
    return not reasons, list(dict.fromkeys(reasons)), stats


EXAMPLE = """---
id: r-2026-11-27-101112
role: reviewer
engine: ED/Splash:8100
parent_session: 4f0a1e6c-2f0e-4a53-9b3a-7c0d3e9a1b24
cwd: ~/.pi-pkgs/pibar
scope: [524320f, c2272ca]
gate: "npm test -> 83 pass, 0 fail"
sent_at_fill: 0.488
deadline_s: 9000
---

## 1. TASK

Review the handoff linter: shape only, no engine and no writer. The scope is the two
commits named in the front matter, and the gate ran before the send.

## 2. REASONING

- A rule with two implementations drifts, and the drift stays invisible until a run is
  decided differently on the two sides of the swap. The precedent is `lib/result.py:1`,
  whose own docstring says so, and `bin/pibar:1` is the second hand that asks it.
- Shape, never a count: `tests/result-shape.test.mjs:70` pins that a RESULT with zero
  findings is a clean review, and a minimum count is a cap wearing the other sign.

## 3. JOB

- Read `lib/handoff.py` against the protocol's rules, then the fixtures in
  `tests/handoff.test.mjs:1`: does each refusal fail for its own reason?
- The gate already ran: `npm test -> 83 pass, 0 fail`.
- The leg's surface is the profile's; see README.md § Gates.
- Out of scope: writing the handoff, which is the next task, and the engine.

## 4. STATE

- `git rev-parse --short HEAD -> 524320f` at 2026-11-27T10:11:12Z
- `npm test -> 83 pass, 0 fail` at 2026-11-27T10:12:03Z
- `python3 -c 'import sys; print(sys.version_info[:2])' -> (3, 12)` at 2026-11-27T10:12:05Z

## 5. RULINGS

- Do not re-open the count question: a round returns every finding at every tier.
- A hand-typed §4 is the failure this shape exists for; do not soften the stamp rule to
  let a hand-written handoff pass.

## 6. NEXT

1. Fix every finding, commit the addressing, re-run the gate named in §3.
2. Reserved to dykzei: reintegrating into main, and any cap raise.
3. Read §7 when it lands — the conductor appends the RESULT there, verbatim.
"""


def main(argv):
    if len(argv) < 2:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        return 2
    cmd = argv[1]
    if cmd == "example":
        sys.stdout.write(EXAMPLE)
        return 0
    if cmd != "check":
        print(f"handoff.py: unknown command {cmd!r}", file=sys.stderr)
        return 2

    rest = list(argv[2:])
    repo = "."
    if "--repo" in rest:
        at = rest.index("--repo")
        if at + 1 >= len(rest):
            print("handoff.py: --repo needs a directory", file=sys.stderr)
            return 2
        rest.pop(at)
        repo = os.path.expanduser(rest.pop(at))
    if not rest:
        print("handoff.py: check wants FILE or -", file=sys.stderr)
        return 2
    target = rest[0]
    try:
        text = sys.stdin.read() if target == "-" else open(target, encoding="utf-8").read()
    except OSError as exc:
        print(f"handoff.py: cannot read {target}: {exc.strerror}", file=sys.stderr)
        return 2
    except UnicodeDecodeError as exc:
        # A file that is not text is a CANNOT-CHECK, not a verdict: the shape was never
        # read, so nothing here is entitled to call it wrong.
        print(f"handoff.py: cannot read {target}: not UTF-8 text ({exc.reason})",
              file=sys.stderr)
        return 2
    if not os.path.isdir(repo):
        print(f"handoff.py: --repo {repo} is not a directory", file=sys.stderr)
        return 2

    try:
        ok, reasons, stats = check(text, repo)
    except Exception as exc:  # noqa: BLE001 — a crash is not a verdict
        # Exit 3, not 1: a caller that reads a traceback as "the writer wrote a bad
        # handoff" sends the writer to fix a file that was never the problem.
        print(f"handoff.py: internal error, nothing was decided: "
              f"{type(exc).__name__}: {exc}", file=sys.stderr)
        return 3
    for reason in reasons:
        print(reason, file=sys.stderr)
    if not ok:
        return 1
    print(f"ok{US}sections={stats['sections']}{US}state={stats['state']}"
          f"{US}pointers={stats['pointers']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
