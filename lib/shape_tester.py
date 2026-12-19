#!/usr/bin/env python3
"""The tester's RESULT shape — scenarios exercised, behavior observed.

A tester's RESULT is evidence, not opinion: what was exercised and what was
OBSERVED, the command or interaction and its result, and a verdict the parent
can branch on — pass, fail, or blocked, and nothing else, because the word is
the interface. The family verdict rule and the output contract are shape.py's;
this file is the tester's evidence grammar and nothing else.

Usage:
  shape_tester.py check FILE | -   check a file
  shape_tester.py example          print the example the extension documents
  shape_tester.py describe         print the shape description the extension documents

Exit 0 and `verdict<US>findings` on stdout when the shape holds; exit 1 and one
reason per line on stderr when it does not.
"""

import re
import sys

import shape

SCENARIO_TAG = re.compile(r"^scenario\s*:", re.IGNORECASE)
VERDICT_WORDS = ("pass", "fail", "blocked")


def grammar(text):
    """-> (reasons, findings). findings = the scenarios exercised."""
    reasons = []
    scenarios = 0
    for number, line in enumerate(text.splitlines(), 1):
        norm = shape.normalize(line)
        if not norm:
            continue
        if shape.VERDICT.match(norm):
            rest = norm.split(":", 1)[1].strip() if ":" in norm else ""
            words = rest.split()
            first = words[0].strip(":.,;-").lower() if words else ""
            if first not in VERDICT_WORDS:
                reasons.append(f"the tester's verdict opens with pass, fail, or blocked — got "
                               f"{first or 'nothing'}: the parent branches on the word")
            continue
        if SCENARIO_TAG.match(norm):
            scenarios += 1
            if not norm.split(":", 1)[1].strip():
                reasons.append(f"line {number}: a `scenario:` line names what was exercised AND "
                               "what was observed — the interaction and its result")
    if not scenarios:
        reasons.append("no `scenario:` line — the RESULT reports the behavior exercised: the "
                       "command or interaction, then the result")
    return reasons, scenarios


def describe():
    print("""The RESULT is the whole answer the main session will read, in this shape:
- `scenario:` lines — what you exercised and what you OBSERVED: the command or interaction, then the result.
  Observed behavior, not code-based inference; label an inference as one.
- exactly one line starting `VERDICT:` — pass, fail, or blocked, nothing else: the parent branches on the word.""")
    return 0


def example():
    print("""scenario: the seam resolves the reviewer's shape -> PIBAR_RESULT_CHECK is lib/result.py on the launch line
scenario: an old record without request.shape -> the leg defaults to lib/result.py, byte-identical
scenario: a declared-but-gone shape program -> ask refuses before anything stops
VERDICT: pass — the seam holds on all three paths (gate: npm test 614 pass 0 fail)""")
    return 0


def check(text):
    """-> (ok, reasons, verdict, findings)."""
    return shape.check_text(text, grammar)


def main(argv):
    return shape.main("shape_tester.py", __doc__.strip().splitlines()[0],
                      check, example, describe, argv)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))