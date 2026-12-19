#!/usr/bin/env python3
"""The worker's RESULT shape — files, the gate, and every finding.

A worker's RESULT is a report of a change: the files it touched, the check that
was run and its result, and every finding at every tier the work produced — the
finding grammar IS the review grammar, so the worker does not re-implement it,
it borrows it (lib/shape.py owns both). The family verdict rule and the output
contract are shape.py's; this file is the worker's evidence grammar and nothing
else.

Usage:
  shape_worker.py check FILE | -   check a file
  shape_worker.py example          print the example the extension documents
  shape_worker.py describe         print the shape description the extension documents

Exit 0 and `verdict<US>findings` on stdout when the shape holds; exit 1 and one
reason per line on stderr when it does not.
"""

import re
import sys

import shape

FILE_TAG = re.compile(r"^file\s*:", re.IGNORECASE)
GATE_TAG = re.compile(r"^gate\s*:", re.IGNORECASE)


def grammar(text):
    """-> (reasons, findings). findings = the tier-tagged findings, review grammar."""
    reasons = []
    files = gates = 0
    for line in text.splitlines():
        norm = shape.normalize(line)
        if not norm or shape.VERDICT.match(norm):
            continue
        if FILE_TAG.match(norm):
            files += 1
            if not norm.split(":", 1)[1].strip():
                reasons.append("a `file:` line names the file it touched — the path after the tag")
        elif GATE_TAG.match(norm):
            gates += 1
            if not norm.split(":", 1)[1].strip():
                reasons.append("a `gate:` line names the command AND its result — the check "
                               "that ran, not the check that will run")
    if not files:
        reasons.append("no `file:` line — the RESULT names the files touched; a run that "
                       "touched none says so on the line")
    if not gates:
        reasons.append("no `gate:` line — the command run and its result: the record's own "
                       "doctrine, numbers are commands")
    extra, findings = shape.findings_grammar(text)
    return reasons + extra, findings


def describe():
    print("""The RESULT is the whole answer the main session will read, in this shape:
- `file:` lines — every file the change touched, one path each; a run that touched none names that.
- `gate:` lines — the check you ran and its result: the command, then the outcome.
- findings in the review grammar when you have them: `tier | file:line | what breaks | the fix`,
  tier one of blocker, major, minor, trivial — every finding, nothing dropped for being small.
- exactly one line starting `VERDICT:` — complete, or blocked with the one thing that must happen first.""")
    return 0


def example():
    print("""file: lib/state.py
file: tests/state-record.test.mjs
gate: npm test -> 619 pass, 0 fail
minor | lib/state.py:44 | the stamp is written before the claim | take the claim first
noted: the temp file is renamed, not written in place
VERDICT: complete — the change is gated and the one finding is named""")
    return 0


def check(text):
    """-> (ok, reasons, verdict, findings)."""
    return shape.check_text(text, grammar)


def main(argv):
    return shape.main("shape_worker.py", __doc__.strip().splitlines()[0],
                      check, example, describe, argv)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))