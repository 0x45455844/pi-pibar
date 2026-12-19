#!/usr/bin/env python3
"""The RESULT family invariant — one rule, one implementation, for EVERY role.

Every role's RESULT answers the same two questions, and this file owns both: the
FAMILY RULE (exactly one line starting `VERDICT:`, and it is the last line — the
answer the parent reads, and nothing after it) and the FINDING GRAMMAR (a tier
tag counts as a finding; every finding names the `file:line` it breaks at). The
finding grammar lives HERE because TWO roles report in it — the reviewer's whole
RESULT and the worker's findings section — and a second implementation of one rule
is the drift pi-patchkit is on the record for: invisible until a run is decided
differently on the two sides of a swap.

The role programs (result.py for the reviewer, shape_worker.py, shape_scout.py, …)
own their evidence grammar, their `example` and their `describe`; this file owns
what they share. `main` owns the CLI and the output contract: exit 0 and
`verdict<US>findings` on stdout when the shape holds; exit 1 and one reason per
line on stderr when it does not.

WHAT IS CHECKED IS SHAPE, NEVER A COUNT: a run with zero findings and one verdict
line is a clean result, and a minimum number of findings is a cap wearing the
other sign.
"""

import re
import sys

US = "\x1f"

TIERS = ("blocker", "major", "minor", "trivial")

# `**blocker**`, `- blocker:`, `` `major` ``, `1. minor |` — a delegate decorates the
# tier however it likes; what it may not do is drop the location.
LIST_MARKER = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+")
NOISE = re.compile(r"[*_`~\[\]()>|]+")
FILE_LINE = re.compile(r"[\w./~$@-]+:\d+")
VERDICT = re.compile(r"^VERDICT\s*:", re.IGNORECASE)


def normalize(line):
    line = LIST_MARKER.sub("", line)
    return NOISE.sub("", line).strip()


def first_word(line):
    """The line's first word once the decoration is off — the tier tag, or not."""
    cleaned = NOISE.sub("", LIST_MARKER.sub("", line)).strip()
    if not cleaned:
        return None
    return cleaned.split()[0].strip(":.,;-").lower()


def check_text(text, grammar):
    """The family rule plus the role's grammar. -> (ok, reasons, verdict, findings).

    grammar: (text) -> (reasons, findings) — the role's evidence grammar and its
    count. The family reasons come first: the verdict rule is about the ANSWER, and
    an answer with no verdict is wrong before any of its evidence is read."""
    reasons = []
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return False, ["the RESULT is empty — a run that found nothing still reports"], "", 0

    verdicts = [ln for ln in lines if VERDICT.match(normalize(ln))]
    if not verdicts:
        reasons.append("no verdict line: the RESULT must close with one line starting "
                       "`VERDICT:` — the answer the parent reads")
    elif len(verdicts) > 1:
        reasons.append(f"{len(verdicts)} verdict lines: one verdict per RESULT — the SM "
                       "reads the file as the answer, not as a discussion")
    elif not VERDICT.match(normalize(lines[-1])):
        # The message said CLOSE WITH and the checker only asked for SOMEWHERE, which is
        # the two-implementations-of-one-rule defect inside a single file: the delegate
        # was told one shape and accepted on another. The position is the rule because
        # the reader is a session opening a file it did not write, and an answer with
        # more text under it reads as a discussion that continued past its own verdict.
        reasons.append("the verdict is not the last line: `VERDICT:` closes the RESULT — "
                       "anything after it is read as part of the answer, not before it")

    extra, findings = grammar(text)
    reasons += extra
    return not reasons, reasons, (verdicts[0].strip() if verdicts else ""), findings


def findings_grammar(text):
    """The finding grammar: a tier tag counts as a finding; every finding names the
    `file:line` it breaks at. -> (reasons, findings). Owned by shape.py because two
    roles report in it — see this file's docstring."""
    reasons = []
    findings = 0
    for number, line in enumerate(text.splitlines(), 1):
        if VERDICT.match(normalize(line)):
            continue
        if first_word(line) not in TIERS:
            continue
        findings += 1
        if not FILE_LINE.search(line):
            reasons.append(f"line {number}: a finding names the `file:line` it breaks at — "
                           f"{line.strip()[:72]}")
    return reasons, findings


def main(prog, usage, check, example, describe, argv=None):
    """The CLI and the output contract, for every role program. `prog` names the
    program in its own errors; `usage` is the role's docstring first line."""
    argv = sys.argv if argv is None else list(argv)
    if len(argv) < 2:
        print(usage, file=sys.stderr)
        return 2
    cmd = argv[1]
    if cmd == "example":
        return example()
    if cmd == "describe":
        return describe()
    if cmd != "check" or len(argv) < 3:
        print(f"{prog}: unknown command {cmd!r}", file=sys.stderr)
        return 2
    text = sys.stdin.read() if argv[2] == "-" else open(argv[2], encoding="utf-8").read()
    ok, reasons, verdict, findings = check(text)
    for reason in reasons:
        print(reason, file=sys.stderr)
    if not ok:
        return 1
    print(f"{verdict}{US}{findings}")
    return 0