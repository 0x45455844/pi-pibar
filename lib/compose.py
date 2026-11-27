#!/usr/bin/env python3
"""The composer: the heading list is the authorship boundary.

A handoff has two authors and one file (`notes/handoff-protocol.md`). SM writes the brief
— §1 TASK, §2 REASONING, §3 JOB, §5 RULINGS, §6 NEXT. The conductor writes §0 front
matter and §4 STATE: §0 because it names the session, the scope and the gate the tool was
handed, §4 because every line of it is a READING a program took (`lib/measure.py`), not a
sentence SM remembers. `compose` is where the two meet:

    compose(record, measures, body) -> (bytes, {composed line: body line})

Pure: no subprocess, no record, no CLI. `handoff.py` owns the shape of the FILE and is
frozen across T4b, so every pattern that decides what a heading, a section number, or a
front-matter line IS is IMPORTED from it. A second implementation of the shape is the
defect class `lib/handoff.py` names for its own two callers (draft and swap), and the
composer would be the third copy, drifting.

WHAT COMPOSE OWNS:

  * §0 and §4 are INSERTED, so a body carrying either is a COLLISION and is refused BY
    NAME. A typed §4 would compose a file with two §4 sections — the linter calls that
    `appears twice`, three lines away from the truth — and a typed §0 is worse, because
    the linter cannot SEE it: compose's own block is read first, so whatever the body
    typed above §1 lands in the composed file's preamble, where `parse_sections` gives it
    to no section and no rule reads it. A hand-typed `gate:` would survive the send as
    decoration and the record would say nothing about it. So the rule is the shape of the
    hazard: above the body's first section heading, only headings and blanks — and
    `parse_front_matter` is what calls a line front matter rather than prose.
  * the five body sections must be present, and each missing one is named.
  * §4 goes at the SEAM — after §3 JOB, before §5 RULINGS, the protocol's position for a
    section written at creation. A body where §5 precedes §3 has no seam, and compose
    refuses rather than dropping a measurement section into the middle of the brief. And
    the seam has to be a line the linter will READ: `fence_state` is imported because a
    fenced line is skipped by every §4 rule, so a §4 written at a fenced heading is a §4
    that passes the gate with nothing measured — compose takes the first §5 after §3 that
    is not inside a fence, and refuses when the only ones are fenced.
  * the MAP is the other half of the return value. A refusal from the linter names a line
    of the COMPOSED file; what SM has to fix is a line of the BODY. `relocate` translates
    with this map and says whose numbering each number names. Lines compose wrote (§0, §4)
    have no body line, and a refusal landing there is about a measurement or the record,
    not about SM's prose.
  * a measure the runner itself marked `unsafe` is refused HERE. The runner's exit 4 says
    DO NOT PASTE; a composer that pastes it spends the swap and then reports the linter's
    reason for a line SM never wrote.

WHAT COMPOSE DELIBERATELY DOES NOT CHECK: §7 RESULT is the linter's rule (RESULT ABSENT at
send time), so a §7 in the body composes, the linter refuses, and the map relocates the
refusal to the body line that carried it. Compose never reorders or rewrites a body line
either — it copies them, so every reason about §1/§2/§3/§5/§6 is about what SM wrote. And
it writes no §4 of its own: no measures, an empty §4, and the linter's own empty-section
rule says so.

The record is written with the parser's own rules: a key that `FM_LINE` cannot read back
is refused, and so is a value that `splitlines()` would cut in two, because a front-matter
line that is two lines is a §0 that no longer parses. Anything WELL-FORMED but wrong — an
empty value, a missing key, a `deadline_s` that is not a number — composes and the linter
refuses it: compose owns what would corrupt the block, the linter owns what is legal and
wrong.

The composed file is LF, ends in exactly one newline, and puts exactly one blank line
wherever two sections meet: blank padding at either end of the body is not carried, and
interior spacing is the body's own. Line numbers are `splitlines()` numbers, which is
exactly how `handoff.check` counts them, so the map and the linter cannot disagree about
which line a refusal names.
"""

import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

# The frozen shape, imported and never re-typed: what a heading is, what a section number
# is, what a front-matter key is, and what a §0 is.
from handoff import (FM_KEYS, FM_LINE, HEADING, SECTIONS, fence_state, parse_front_matter,
                     section_of)

# The five sections the brief is made of. §0 and §4 are compose's; §7 is the delegate's
# answer and is not written at send time by anybody.
BODY_SECTIONS = (1, 2, 3, 5, 6)
# §0 has no entry in SECTIONS because it has no heading, and compose has to name it when
# it refuses one, so the name is added here rather than in the frozen file.
NAME = {0: "front matter", **SECTIONS}
# `parse_front_matter` reads either fence; compose writes this one, the one the linter's
# own EXAMPLE shows.
FENCE = "---"

# The line a refusal names, wherever the linter put it: the `line N …` prefix, and the
# `(line N)` a section-level reason carries. `measure.PROBE_AT` is the sibling that
# DELETES the same prefix, because a probe's number names no file a reader can open; here
# the number names the composed file and there IS a body to translate back to.
LINE_REF = re.compile(r"\bline (\d+)\b")


class ComposeError(Exception):
    """The body, the record, or the measurements cannot make a handoff. `.reasons` is the
    whole list — one refusal per problem, so a writer fixes the file in one pass."""

    def __init__(self, reasons):
        self.reasons = list(reasons)
        super().__init__("\n".join(self.reasons))


def front_matter(record, reasons):
    """§0 as lines, in the protocol's key order, then any extra keys in the record's.

    The order is compose's, not the caller's, so the same record always composes the same
    bytes. A `None` value is SKIPPED: a key with no value is a key the reader has to guess
    at, and the linter says so about the key that is missing, which is the honest reason.
    """
    try:
        fields = dict(record)
    except (TypeError, ValueError):
        reasons.append(f"the record is a {type(record).__name__}, not front-matter keys "
                       "and values — §0 is machine-readable and this is not")
        return []
    keys = [one for one in FM_KEYS if one in fields]
    keys += [one for one in fields if one not in FM_KEYS]
    lines = [FENCE]
    for key in keys:
        value = fields[key]
        if value is None:
            continue
        if isinstance(value, (list, tuple)):
            value = "[" + ", ".join(str(one) for one in value) + "]"
        elif not isinstance(value, str):
            value = str(value)
        read = FM_LINE.match(f"{key}: x")
        if read is None or read.group(1) != key:
            reasons.append(f"record key {key!r} is not a front-matter key — the parser "
                           "reads `key: value` and would not read this back")
            continue
        value = value.strip()
        if len(value.splitlines()) > 1:
            reasons.append(f"record {key}: is more than one line — a front-matter line "
                           "that is two lines is a §0 that no longer parses")
            continue
        lines.append(f"{key}: {value}")
    lines.append(FENCE)
    return lines


def state_lines(measures, reasons):
    """§4's lines, taken from T4b.1's records verbatim — the runner wrote them, not us."""
    if measures is None:
        measures = []
    if isinstance(measures, (str, bytes, dict)):
        measures = [measures]
    out = []
    try:
        items = list(enumerate(measures, 1))
    except TypeError:
        reasons.append(f"the measurements are a {type(measures).__name__}, not a list of "
                       "measure records or §4 lines")
        return []
    for index, one in items:
        label = f"measurement #{index}"
        if isinstance(one, bytes):
            try:
                one = one.decode("utf-8")
            except UnicodeDecodeError as exc:
                reasons.append(f"{label} is not UTF-8: {exc}")
                continue
        if isinstance(one, str):
            line = one
        elif isinstance(one, dict):
            if one.get("label"):
                label = str(one["label"])
            if one.get("lint") == "unsafe":
                why = "; ".join(str(each) for each in (one.get("lint_reasons") or []))
                reasons.append(f"{label}: the runner said its own §4 line would be "
                               f"refused (exit 4: do not paste)"
                               + (f" — {why}" if why else ""))
                continue
            line = one.get("line")
            if isinstance(line, bytes):
                try:
                    line = line.decode("utf-8")
                except UnicodeDecodeError as exc:
                    reasons.append(f"{label} has a line that is not UTF-8: {exc}")
                    continue
            if not isinstance(line, str):
                reasons.append(f"{label} has no line — §4 records what a program took, and "
                               "this record carries nothing it took")
                continue
        else:
            reasons.append(f"{label} is a {type(one).__name__}, not a §4 line or a "
                           "measure record")
            continue
        if not line.strip():
            reasons.append(f"{label} is an empty line — §4 is a list of readings and an "
                           "empty one is a bullet with nothing in it")
            continue
        if len(line.splitlines()) > 1:
            reasons.append(f"{label} is more than one line — §4 is one line per reading, "
                           "and a pasted block is refused as a paste")
            continue
        out.append(line)
    return out


def compose(record, measures, body):
    """-> (bytes, {composed line: body line}). Raises `ComposeError` with every reason.

    The map covers EVERY line of the composed bytes: the body's lines point at the line
    they came from, and the lines compose wrote (§0, §4, the blank separators) point at
    `None` — which is the answer SM needs, because it says the refusal is about a
    measurement or the record, not about their prose.
    """
    if isinstance(body, bytes):
        try:
            body = body.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ComposeError([f"the body is not UTF-8: {exc}"]) from exc
    if not isinstance(body, str):
        raise ComposeError([f"the body is a {type(body).__name__}, not text"])

    reasons = []
    fm_lines = front_matter(record, reasons)
    state = state_lines(measures, reasons)
    lines = body.splitlines()
    # Which lines a code fence hides. The linter does not lint a fenced line, so a §4
    # written inside a fence is a §4 that was never checked — `state=0` and a clean exit.
    # Compose has to know what the fence hides or it can write an unchecked measurement
    # section into a handoff that passes the gate (R1-F1, demonstrated on a body whose only
    # §5 heading sat inside a fence).
    skip, opened = fence_state(lines, 0)

    # ---- the headings, by the linter's own reading of a heading and a section number.
    headings = []
    for index, text in enumerate(lines):
        match = HEADING.match(text)
        if match:
            headings.append((index + 1, section_of(match.group(1)), match.group(1)))

    # ---- §0 in the body is a collision, and the hazard is being UNREAD, not being wrong.
    # Compose writes its §0 first, so a line the body typed above §1 sits in the composed
    # file's preamble: `parse_sections` hands it to no section, and the number rules and
    # the §4 rules never look there. A typed `gate: whatever` therefore survives the send
    # as decoration — which is why compose, and not the linter, owns this line. A `#`
    # title is allowed up there (a heading is a heading); prose and `key: value` are not.
    fields, _unused = parse_front_matter(lines)
    parsed = {number for number, _key, _value in fields}
    top = next((number for number, section, _text in headings if section is not None),
               len(lines) + 1)
    above = [(number, text) for number, text in enumerate(lines, 1)
             if number < top and text.strip() and not HEADING.match(text)]
    if above:
        number, text = next((one for one in above if one[0] in parsed), above[0])
        more = f" ({len(above)} lines above §1 in all)" if len(above) > 1 else ""
        read = (f" — §0 {NAME[0]}, as the parser reads it" if number in parsed
                else " — and compose writes §0 there")
        reasons.append(
            f"body line {number}: {text[:56]!r} sits above the body's first section "
            f"heading{more}{read}, and a line up there is read by no rule once the "
            "handoff is composed: front matter goes in the record, and the body starts "
            "at §1")

    at = {}
    for number in BODY_SECTIONS:
        found = [one for one in headings if one[1] == number]
        if not found:
            reasons.append(f"the body has no §{number} {NAME[number]} heading — compose "
                           "writes §0 and §4; §1, §2, §3, §5 and §6 are the brief")
        else:
            at[number] = found[0][0]
    for lineno, number, text in headings:
        if number == 4:
            # A fenced `## 4. STATE` is still a §4 heading: `parse_sections` is fence-blind,
            # so the frozen file would call the composed handoff a duplicate. The ADVICE
            # differs, though — a quoted §4 is not a section somebody typed, and telling
            # them to "pass the measures in" for a code sample is advice for a different
            # mistake (R1-F1 noted, R2-F2).
            if lineno in skip:
                reasons.append(f"body line {lineno}: the body carries §4 {NAME[4]} "
                               f"({text!r}) inside a code fence — a quoted §4 collides just "
                               "the same, because the parser reads a heading in a fence "
                               "too: delete the quote, or make it not a heading")
            else:
                reasons.append(f"body line {lineno}: the body carries §4 {NAME[4]} "
                               f"({text!r}) — §4 is composed from the measurements, so a "
                               "typed one is a collision: delete it and pass the measures "
                               "in")

    # ---- the seam: §4 belongs between §3 and §5, so the seam has to exist, and it has to
    # be somewhere the linter will actually read.
    seam = None
    if 3 in at and 5 in at:
        after = [one[0] for one in headings if one[1] == 5 and one[0] > at[3]]
        open_ones = [one for one in after if one not in skip]
        if open_ones:
            seam = open_ones[0]
        elif opened:
            # A fence that never closes hides everything below its opener, and the linter
            # says so itself — so this refusal must not claim the gate would have passed it
            # unread, and "move the heading out of the fence" is advice for a fence that has
            # no far end to move it out of (R2-F1).
            reasons.append(
                f"body line {after[0]}: §5 {NAME[5]} sits inside a fence that OPENS AT "
                f"BODY LINE {opened} AND NEVER CLOSES, and §4 {NAME[4]} written there would "
                "be quoted, not read. Close the fence: it is the fence that is wrong here, "
                "not the heading")
        elif after:
            reasons.append(
                f"body line {after[0]}: §5 {NAME[5]} sits inside a code fence, and §4 "
                f"{NAME[4]} written at that seam would be QUOTED, not read — the linter "
                "skips every fenced line, so a §4 inside a fence is a §4 no rule ever "
                "checks and the gate passes it with nothing measured. Move the heading out "
                "of the fence, or move the fenced example below §5")
        else:
            reasons.append(
                f"body line {at[5]}: §5 {NAME[5]} comes before §3 {NAME[3]} — §4 {NAME[4]} "
                "goes between them and there is no seam to write it at")

    if reasons:
        raise ComposeError(reasons)

    out, mapping = [], {}

    def emit(text, origin):
        # `splitlines()` here for the same reason the whole module counts lines that way:
        # one line of the body can be two lines of the FILE (\v, U+2028), and a map that
        # called them one line would misplace every refusal after them.
        for piece in (text.splitlines() or [""]):
            out.append(piece)
            mapping[len(out)] = origin

    def blank():
        if out and out[-1].strip():
            emit("", None)

    for one in fm_lines:
        emit(one, None)
    blank()
    # Blank padding at either end of the body is not carried: the composed file has
    # exactly one blank line wherever two sections meet, and a body that arrives wrapped
    # in blank lines would otherwise arrive wrapped in three. Interior spacing is the
    # body's own and is copied.
    lead = next((index for index, one in enumerate(lines) if one.strip()), len(lines))
    for index, text in enumerate(lines):
        if index < lead:
            continue
        if index + 1 == seam:
            blank()
            emit(f"## 4. {NAME[4]}", None)
            emit("", None)
            for one in state:
                emit(one, None)
            blank()
        emit(text, index + 1)
    while out and not out[-1].strip():
        mapping.pop(len(out))
        out.pop()
    data = ("\n".join(out) + "\n").encode("utf-8") if out else b""
    return data, mapping


def relocate(mapping, reasons):
    """The linter's reasons about the COMPOSED file, told in the body's numbering.

    Every reason `handoff.check` returns names a line of the file it read, and the file it
    read is the composed one. Each number is rewritten to say WHICH file it names and what
    the same place is in the other: a body line becomes `line 12 of the body (line 31 of
    the composed handoff)`, and a line compose wrote says so, because there is no body
    line to fix. A number that is in neither is left exactly as it came — a translator
    that guesses is worse than one that shrugs.

    ONE reference per reason, and it is always the first: a reason about a §4 line quotes
    the line it refused, and the quote is command output that may well read `line 5`. The
    same rule `lib/measure.py` holds for its own quotes — a quote edited is evidence
    edited — so only the reference the reason is ABOUT is translated, and anything later is
    left as the command wrote it. Every reason format in `handoff.py` carries exactly one
    real reference and it leads, so nothing is left untranslated in practice; a future
    reason with a second one would leave it in the composed file's numbering, which is
    still true, merely unlabeled.
    """
    moved = []
    for reason in reasons:
        def swap(match, mapping=mapping):
            number = int(match.group(1))
            if number not in mapping:
                return match.group(0)
            body_line = mapping[number]
            if body_line is None:
                return (f"line {number} of the composed handoff, which compose wrote "
                        "and the body has no line for")
            return f"line {body_line} of the body (line {number} of the composed handoff)"
        moved.append(LINE_REF.sub(swap, reason, count=1))
    return moved
