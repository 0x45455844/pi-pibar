#!/usr/bin/env python3
"""The oracle's RESULT shape — a recommendation with a reason and a flip.

An oracle's RESULT is advice that can be wrong in a named way: the strongest
reasons for the recommendation, the one measurement or fact that would change
it, and the recommendation itself as the verdict. A recommendation no
measurement could change is an opinion, not advice — the `flip:` line is where
falsifiability lives. The family verdict rule and the output contract are
shape.py's; this file is the oracle's evidence grammar and nothing else.

Usage:
  shape_oracle.py check FILE | -   check a file
  shape_oracle.py example          print the example the extension documents
  shape_oracle.py describe         print the shape description the extension documents

Exit 0 and `verdict<US>findings` on stdout when the shape holds; exit 1 and one
reason per line on stderr when it does not.
"""

import re
import sys

import shape

REASON_TAG = re.compile(r"^reason\s*:", re.IGNORECASE)
FLIP_TAG = re.compile(r"^flip\s*:", re.IGNORECASE)


def grammar(text):
    """-> (reasons, findings). findings = the reasons the recommendation carries."""
    reasons = []
    why = flips = 0
    for number, line in enumerate(text.splitlines(), 1):
        norm = shape.normalize(line)
        if not norm or shape.VERDICT.match(norm):
            continue
        if REASON_TAG.match(norm):
            why += 1
            if not norm.split(":", 1)[1].strip():
                reasons.append(f"line {number}: a `reason:` line carries the reason — not the tag alone")
        elif FLIP_TAG.match(norm):
            flips += 1
            if not norm.split(":", 1)[1].strip():
                reasons.append(f"line {number}: a `flip:` line carries the measurement or fact — "
                               "not the tag alone")
    if not why:
        reasons.append("no `reason:` line — the strongest reasons for the recommendation, one each")
    if not flips:
        reasons.append("no `flip:` line — the one measurement or fact that would change the "
                       "answer: a recommendation no measurement could change is an opinion")
    return reasons, why


def describe():
    print("""The RESULT is the whole answer the main session will read, in this shape:
- `reason:` lines — the strongest reasons for the recommendation, one each.
- `flip:` line — the one measurement or fact that would change the answer.
- exactly one line starting `VERDICT:` — the recommendation itself, in one sentence.""")
    return 0


def example():
    print("""reason: the record is the artifact both hands read — resolving twice is the drift class result.py documents
reason: the default keeps the reviewer path byte-identical, so the daily run measures nothing new
flip: a role declared without a shape program would fail at the boundary instead of at ask — measure that a shapeless role still launches
VERDICT: ship the seam with the conductor's default; moving the default into profile.py makes the conductor's policy a reporter's invention""")
    return 0


def check(text):
    """-> (ok, reasons, verdict, findings)."""
    return shape.check_text(text, grammar)


def main(argv):
    return shape.main("shape_oracle.py", __doc__.strip().splitlines()[0],
                      check, example, describe, argv)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))