#!/usr/bin/env python3
"""The reviewer's RESULT shape — the family rule plus the review grammar.

`finish` (the extension SD loads) asks it IN TURN, while ED is warm and one more
turn costs nothing, and refuses the delegate in front of it. `pibar run` asks it
AGAIN at the boundary, because the file on disk may have been typed by a hand that
never went through the tool — and a forward SM opened on a verdict-less RESULT is
the failure this whole fork exists to catch.

One rule, one implementation — and the rule has one home: `lib/shape.py` owns the
family invariant (exactly one `VERDICT:` line, last) and the finding grammar (a
tier tag counts as a finding; every finding names its `file:line`), because the
worker's shape reports in the same grammar and a second implementation of either
would drift the way pi-patchkit's did. This file is the REVIEWER: it names the
role, wires the grammar, and carries the documentation (`example`, `describe`)
the extension shows — pinned against the checker by a test, not by two people
agreeing.

The shape is `docs/handoff-protocol.md`'s RESULT, and the tiers are
`profiles/reviewer.md`'s. WHAT IS CHECKED IS SHAPE, NEVER A COUNT: a run with
zero findings and one verdict line is a clean review, and a minimum number of
findings is a cap wearing the other sign.

Usage:
  result.py check FILE            check a file
  result.py check -               check stdin
  result.py example               print the example the extension documents
  result.py describe              print the shape description the extension documents

Exit 0 and `verdict<US>findings` on stdout when the shape holds; exit 1 and one
reason per line on stderr when it does not.
"""

import sys

import shape


def check(text):
    """-> (ok, reasons, verdict, findings)."""
    return shape.check_text(text, shape.findings_grammar)


def describe():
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


def example():
    # The example lives HERE so the extension's own documented sample and this checker
    # are pinned against each other by a test, not by two people agreeing.
    print("""blocker | lib/state.py:84 | a fact appended after the terminal phase is read as history | refuse the append
major | bin/pibar:612 | the log claims "typed" when send-keys failed | return the exit code
minor | README.md:40 | the seam table names a variable that does not exist | name `PIBAR_SD_WINDOW`
trivial | bin/pibar:88 | two comments say the same thing | delete one
noted: the pane name is long, and that is fine
VERDICT: safe to reintegrate once the blocker is fixed""")
    return 0


def main(argv):
    return shape.main("result.py", __doc__.strip().splitlines()[0], check, example, describe, argv)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))