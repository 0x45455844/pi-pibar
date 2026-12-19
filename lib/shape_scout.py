#!/usr/bin/env python3
"""The scout's RESULT shape — locations, not narrative.

A scout's RESULT is a map: every fact on its own line with the file:line it was
seen at, grouped under whatever headers the scout likes, and what was NOT found
is its own line — an honest gap costs the parent less than a wrong path, and
"there is no such layer" is a finding, usually the valuable one. The family
verdict rule and the output contract are shape.py's; this file is the scout's
evidence grammar and nothing else.

Usage:
  shape_scout.py check FILE | -    check a file
  shape_scout.py example           print the example the extension documents
  shape_scout.py describe          print the shape description the extension documents

Exit 0 and `verdict<US>findings` on stdout when the shape holds; exit 1 and one
reason per line on stderr when it does not.
"""

import re
import sys

import shape

NOT_FOUND = re.compile(r"^not found\s*:", re.IGNORECASE)


def is_header(line):
    """A group header, not a fact: markdown, or a line that ends on a colon."""
    s = line.strip()
    return s.startswith("#") or s.endswith(":")


def grammar(text):
    """-> (reasons, findings). findings = the claims the map carries."""
    reasons = []
    claims = not_founds = 0
    for number, line in enumerate(text.splitlines(), 1):
        norm = shape.normalize(line)
        if not norm or shape.VERDICT.match(norm):
            continue
        if NOT_FOUND.match(norm):
            not_founds += 1
            if not norm.split(":", 1)[1].strip():
                reasons.append("a `not found:` line names what was not found — the absence, "
                               "not the tag")
            continue
        if is_header(line):
            continue
        claims += 1
        if not shape.FILE_LINE.search(line):
            reasons.append(f"line {number}: a claim names the `file:line` it was seen at — "
                           f"{line.strip()[:72]}")
    if not not_founds:
        reasons.append("no `not found:` line — what was NOT found is a finding; state it even "
                       "when the answer is none")
    return reasons, claims


def describe():
    print("""The RESULT is the whole answer the main session will read, in this shape:
- locations, not narrative: every fact on its own line with the `file:line` it was seen at,
  grouped under whatever headers you like.
- `not found:` lines for what you looked for and did not find — an honest gap, its own line;
  "there is no such layer" is a finding.
- exactly one line starting `VERDICT:` — where to look first, and whether the map is settled.""")
    return 0


def example():
    print("""## Where the verdict is read
lib/shape.py:63 the verdict regex is applied to the normalized line
lib/shape.py:70 the position rule: the verdict must be the last non-empty line
## What was not found
not found: no shape program outside lib/ answers describe and example
VERDICT: the family rule lives in shape.py check_text(); the seam reads it in two places""")
    return 0


def check(text):
    """-> (ok, reasons, verdict, findings)."""
    return shape.check_text(text, grammar)


def main(argv):
    return shape.main("shape_scout.py", __doc__.strip().splitlines()[0],
                      check, example, describe, argv)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))