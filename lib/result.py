#!/usr/bin/env python3
"""The RESULT shape, in ONE program, asked by TWO callers.

`finish` (the extension SD loads) asks it IN TURN, while ED is warm and one more
turn costs nothing, and refuses the delegate in front of it. `pibar run` asks it
AGAIN at the boundary, because the file on disk may have been typed by a hand that
never went through the tool — and a forward SM opened on a verdict-less RESULT is
the failure this whole fork exists to catch.

One rule, one implementation. The same class of defect is on the record in
pi-patchkit (`patch -R --dry-run` and a per-file line check calling one half-applied
tree two different things): a rule with two implementations drifts, and the drift is
invisible until a run is decided differently on the two sides of the swap.

The shape is `docs/handoff-protocol.md`'s RESULT, and the tiers are
`profiles/reviewer.md`'s. WHAT IS CHECKED IS SHAPE, NEVER A COUNT: a run with
zero findings and one verdict line is a clean review, and a minimum number of
findings is a cap wearing the other sign.

Usage:
  result.py check FILE            check a file
  result.py check -               check stdin
  result.py example               print the example the extension documents
  result.py describe              print the shape description the extension documents

The extension asks `describe` and `example` at registration, so the shape the
delegate is SHOWN and the shape this file CHECKS are one text — the
two-implementation defect class one level up from `check`'s two callers.

Exit 0 and `verdict<US>findings` on stdout when the shape holds; exit 1 and one
reason per line on stderr when it does not.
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


def check(text):
    """-> (ok, reasons, verdict, findings)."""
    reasons = []
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return False, ["the RESULT is empty — a run that found nothing still reports"], "", 0

    verdicts = [ln for ln in lines if VERDICT.match(normalize(ln))]
    if not verdicts:
        reasons.append("no verdict line: the RESULT must close with one line starting "
                       "`VERDICT:` — safe to reintegrate, or the one thing that must happen first")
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

    return not reasons, reasons, (verdicts[0].strip() if verdicts else ""), findings


def main(argv):
    if len(argv) < 2:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        return 2
    cmd = argv[1]
    if cmd == "example":
        return example(argv[2:])
    if cmd == "describe":
        return describe(argv[2:])
    if cmd != "check" or len(argv) < 3:
        print(f"result.py: unknown command {cmd!r}", file=sys.stderr)
        return 2
    text = sys.stdin.read() if argv[2] == "-" else open(argv[2], encoding="utf-8").read()
    ok, reasons, verdict, findings = check(text)
    for reason in reasons:
        print(reason, file=sys.stderr)
    if not ok:
        return 1
    print(f"{verdict}{US}{findings}")
    return 0


def describe(_argv):
    # The description lives HERE for the same reason the example does: the text the
    # delegate is shown and the rule this file checks are pinned against each other
    # by a test, not by two people agreeing.
    print("""The RESULT is the whole answer the main session will read, in this shape:
- one line per finding, at every tier you can support: `tier | file:line | what breaks | the fix`,
  tier one of blocker, major, minor, trivial. Nothing dropped for being small; nothing invented
  to fill a number — a review with nothing wrong in it is a RESULT with no finding lines.
- optional `noted:` lines for observations that are not defects.
- exactly one line starting `VERDICT:` — safe to reintegrate, or the one thing that must happen first.""")
    return 0


def example(_argv):
    # The example lives HERE so the extension's own documented sample and this checker
    # are pinned against each other by a test, not by two people agreeing.
    print("""blocker | lib/state.py:84 | a fact appended after the terminal phase is read as history | refuse the append
major | bin/pibar:612 | the log claims "typed" when send-keys failed | return the exit code
minor | README.md:40 | the seam table names a variable that does not exist | name `PIBAR_SD_WINDOW`
trivial | bin/pibar:88 | two comments say the same thing | delete one
noted: the pane name is long, and that is fine
VERDICT: safe to reintegrate once the blocker is fixed""")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
