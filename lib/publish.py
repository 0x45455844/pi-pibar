#!/usr/bin/env python3
"""The pen: run the measures, compose the handoff, ask the linter, THEN write.

`pibar handoff` is one verb with two modes. The LINT mode is `handoff.py check` with the
repo resolved: it answers a question about a file that already exists. This is the
WRITER mode. It takes the brief SM wrote (§1 TASK, §2 REASONING, §3 JOB, §5 RULINGS,
§6 NEXT, from a file or stdin) plus the measurements the caller declared
(`label::command`, repeatable) and produces a handoff the same frozen linter accepts, at
a path, plus the four values the receipt is made of.

WHAT GOES IN §4 is not this module's question to answer — `measure.ladder` answers it, the
same resolver whose rungs `pibar ask` PREVIEWS with `measure.rung` (same rungs, same order,
nothing executed), so the two verbs cannot disagree about the rung: declared
measures, else the repo's gate file (which composes the single line
`- inherited: <path>`), else nothing. The pen's own rule holds whatever the rung is: it
writes nothing the linter refuses, so a ladder that answers NOTHING leaves the writer with
a refusal, not with a handoff whose §4 is empty. `--no-measure` says the emptiness is
meant, and the thing it waives is the SEND (`pibar ask --no-measure` records it on the
request for `run` to read), never this write.

WHY ONE PROCESS. The path — measures, compose, check, relocate, write — is one decision,
not a pipeline. Handing it to bash would mean shipping the measure RECORDS through a JSON
round-trip to reach compose, re-assembling a refusal out of three exit codes, and worst of
all opening a window in which the file is written and the linter has not answered yet.
Nothing here writes a byte before `handoff.check` returns ok: a refusal leaves the repo
and `$PIBAR_HOME` exactly as they were, which is the pin the suite calls
`a refusal writes nothing`.

WHAT THIS MODULE OWNS, and the list is short on purpose:

  * §0, the front matter — the only front-matter WRITER in the repo. compose formats it,
    the linter judges it, and nobody else is allowed to type it;
  * the GATE LINE, derived from what the ladder answered (`gate_line`): the commands that
    ran and the statuses the kernel gave them, or the file the repo's gate lives in;
  * the refusal: which reasons, in whose numbering, at which exit code;
  * the pairing id -> path, so §0's `id:`, the `.md`, and the `.json` receipt are one
    thing named three ways. `bin/pibar` owns the directory, the id and the receipt — the
    receipt is named after the FILE it receipts, because the id is per-second (`ask` mints
    its request ids the same way) and two writes in one second to two different `--out`
    would otherwise share one receipt path, which is how R1-F2 left a linted handoff with
    no record at all. This module never invents a path it was not handed, which is why
    `--out` is required. Because the receipt lands AFTER the file, the file is created
    `O_EXCL`: one handoff, one receipt, and a second write to a taken path is a refusal
    rather than a clobber that leaves the first receipt describing bytes that are no longer
    there.

WHAT IT DELIBERATELY DOES NOT OWN:

  * the SHAPE — `handoff.check`, frozen across T4b, is asked about the COMPOSED bytes, so
    the writer is gated by the same program that will gate the sent file at the swap. A
    second implementation of the shape is the defect `lib/handoff.py` names for its own
    two callers, and the pen would be the third copy;
  * the COMPOSITION — `compose.compose`, frozen, map included. A refusal from the linter
    names a line of the COMPOSED file and what SM has to fix is a line of the BODY, so
    every reason goes through `compose.relocate` before it is printed;
  * the READING and the LADDER — `measure.run_measure` and `measure.ladder`, one
    implementation each: the only thing in this repo that execs a measured command, the
    only thing that refuses an engine verb before it execs, and the one answer to "what
    goes in §4". The pen runs whatever rung 1 declared; it never pastes a §4 line a hand
    typed, and it never runs an inherited gate it was not told to run;
  * the RECORD of the write — `state.py`, from `bin/pibar`, under the `handoff` writer.
    This module prints the four values and exits. A pen that also wrote its own receipt
    would be one process stamping both the artifact and the verdict on it.

A measure that CANNOT run is a refusal, not a skipped line. §4 is the section that says
what was measured, so a §4 that quietly lacks the measurement its own caller declared
under-reports — which is the defect class the protocol's two dead numbers were. The same
holds for a measure the runner marked `unsafe` (its own §4 line would be refused; exit 4,
do not paste): compose names it by label and index, and nothing is pasted around it. And
the same holds one rung up: a ladder that found nothing to say is refused with the three
ways to answer it, because "§4 is empty" is an answer the writer can only act on if it
names what would have filled it.

Exit codes follow `handoff.py`, because a caller must never read a crash as a verdict:

      0  wrote the file — stdout is one line: path, bytes, verdict, stamp, 0x1f-separated;
      1  refused — every reason on stderr, in the BODY's numbering, nothing written;
      2  the call itself is bad: no body to read, no repo to measure in;
      3  internal error — nothing was decided, and nothing was written.
"""

import argparse
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import compose as C
import handoff as H
import measure as M

US = "\x1f"
REFUSED, USAGE, INTERNAL = 1, 2, 3
# How many measurements §0 names before the gate line points at §4 instead of going on.
# Three is the longest gate this repo has ever declared (one command, one test count, one
# sha) plus room for a second suite; past that a front-matter line stops being readable.
GATE_MAX = 3
# `key: value` with no value is a key the reader guesses at, and compose writes an empty
# one out, so the pen leaves the key OUT and lets the linter name what is missing.
SCOPE_SPLIT = re.compile(r"[,\s]+")
# A stamp that carries a time, which is the only kind `measure.state_line` writes and the
# only kind that can be compared for "newest". `handoff.STAMP` also takes a bare date, and
# a date is a claim about a DAY — see `newest_stamp`.
HAS_TIME = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")


class Usage(Exception):
    """The call is bad before anything is decided: no body, no repo, no such file."""


def gate_line(records, inherited=None):
    """§0's `gate:` — the commands that ran and what they answered, or where the gate lives.

    Derived, never typed. The protocol makes the declared measure the source of truth for
    the gate ("`ask --measure \"label::command\"`, repeatable, is the source of truth"), so
    a `--gate` the caller typed would be a second claim about what was run, and the second
    claim is the one that goes stale. Each part is `command -> status` with the runner's
    own status, which is the kernel's exit code or the timeout, never a number read out of
    the output. Past `GATE_MAX` the line points at §4, where every reading keeps its own
    line, stamp and wall time.

    With nothing measured and a gate the repo declares, the line names the FILE and nothing
    else: `inherited: .gate`, no arrow and no status, because rung 2 ran nothing here. A
    `gate:` that read like a reading would be exactly the second claim the paragraph above
    refuses, and §4's own line carries the same path with the linter's stamp on it.
    """
    if not records:
        return f"inherited: {inherited}" if inherited else None
    parts = [f"{one['command']} -> {one['status']}" for one in records[:GATE_MAX]]
    line = "; ".join(parts)
    if len(records) > GATE_MAX:
        line += f" (+{len(records) - GATE_MAX} more, in §4)"
    return line


def front_matter(args, records, inherited=None):
    """§0's keys, from the call and what the ladder answered.

    A value that was not given is left as `None`, which compose skips, which makes the
    linter say `front matter has no X` — one owner for "required", and it is not this
    file. `cwd` is the repo resolved to an absolute path: the leg opens there, and a
    relative one would mean the leg and this writer disagreed about where the pointers are.
    """
    scope = [one for group in args.scope for one in SCOPE_SPLIT.split(group) if one]
    return {
        "id": args.id,
        "role": args.role,
        "engine": args.engine,
        "parent_session": args.session,
        "cwd": args.repo,
        "scope": scope or None,
        "gate": gate_line(records, inherited),
        "deadline_s": args.deadline,
    }


def newest_stamp(text):
    """The newest §4 stamp the FILE carries — how fresh the measurements are.

    Not this process's clock: `state.py` stamps the receipt's own fact with the time it was
    written, so a second clock here would say only "the pen ran now", which the reader can
    already infer from the receipt. The fact worth keeping is how old the READINGS are, and
    it is read through the linter's own section parse and its own `STAMP` pattern, so the
    receipt cannot report a stamp the gate never read.
    """
    lines = text.splitlines()
    _fields, start = H.parse_front_matter(lines)
    sections, _extras = H.parse_sections(lines, start)
    state = sections.get(4)
    if state is None:
        return None
    # `H.STAMP` is the linter's "does this line carry a stamp at all", and it takes a bare
    # date — right for a waiver, wrong for a MAXIMUM: a gate command that names a date
    # (`git log --since 2027-01-01`) would out-rank the reading's own stamp. So the
    # candidates split into stamps that carry a time (which is what `measure.state_line`
    # always writes) and dates that carry none, and the loose ones only answer when there
    # is nothing better.
    precise, epoch, loose, markers = [], [], [], []
    for _lineno, line in state["body"]:
        # The stamp lives in STAMP POSITION, which is after the CLOSING backtick.
        # `measure.state_line` puts the whole reading — the command AND the quoted output —
        # inside one pair of backticks, and `quote()` has already replaced any backtick the
        # output carried with a lookalike, so the last backtick on the line IS its closing
        # one. Everything before it is what the command SAID, and a date the command printed
        # (`2030-01-01T00:00:00Z` out of a log) is not the reading's time — R1-F3, where a
        # gate whose output was a future timestamp dated the receipt three years out.
        tail = line.rsplit("`", 1)[-1] if "`" in line else line
        for match in H.STAMP.finditer(tail):
            token = match.group(0)
            if token.startswith("@"):
                # Returned AS THE FILE CARRIES IT. Converting `@1764230472` to a `…Z` string
                # would put a stamp in the receipt that the handoff does not contain, which
                # is the one thing a receipt of a stamp must not do (R1-F5).
                epoch.append(token)
            elif HAS_TIME.match(token):
                precise.append(token)
            else:
                loose.append(token)
        # The protocol's OTHER stamp, read the way the linter reads it: the bullet off,
        # then the marker LEADING the line or standing in a parenthetical of its own. Rung
        # 2 of the ladder composes exactly this line, and the marker IS its stamp — so the
        # receipt of an inherited §4 says `inherited: <path>`, the marker as the file
        # carries it, rather than a time that was never taken. It is asked LAST: a marker
        # claims no moment, so any line that carries one outranks it.
        stripped = H.LIST_START.sub("", line.strip(), count=1).strip()
        marker = H.INHERITED_LEAD.match(stripped) or H.INHERITED_PAREN.search(stripped)
        if marker and H.gate_path(marker):
            markers.append(f"inherited: {H.gate_path(marker)}")
    # A stamp that carries a time beats an epoch, and either beats a bare date: a date is a
    # claim about a DAY and cannot be compared for "newest".
    if precise:
        return max(precise)
    if epoch:
        # NUMERIC, not lexicographic: `@999999999` (Sep 2001, nine digits) sorts ABOVE
        # `@1764230472` (Nov 2025, ten) as text, so a max over strings can pick the older
        # reading out of two (R2-D4). Unreachable from the CLI — `run_measure` always writes
        # a `…Z` — but the function answers for whatever the linter accepted.
        return max(epoch, key=lambda token: int(token[1:]))
    if loose:
        return max(loose)
    # First, not max: an inherited §4 is ONE line and one marker, and a marker is not a
    # time, so "newest" has no meaning across two of them. Taking the first is the honest
    # answer to a question that only makes sense once.
    return markers[0] if markers else None


def read_body(args):
    """The brief, verbatim. Compose copies body lines and refuses to reorder them, so the
    pen does not touch them either — no strip, no newline added, no tab expanded."""
    if args.body == "-":
        return sys.stdin.read()
    path = os.path.expanduser(args.body)
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except FileNotFoundError as exc:
        raise Usage(f"no body file {path} — the brief is what the leg reads; write it, or "
                    "pass - to read it from stdin") from exc
    except OSError as exc:
        raise Usage(f"cannot read the body {path}: {exc.strerror}") from exc
    except UnicodeDecodeError as exc:
        raise Usage(f"the body {path} is not UTF-8 text ({exc.reason}) — a handoff is read "
                    "by a program, and a file it cannot decode is not a brief") from exc


def refuse(reasons):
    """Every reason, one per line, on stderr — a writer fixes a file in ONE pass."""
    for reason in reasons or ["the handoff was refused and no reason came with it"]:
        print(reason, file=sys.stderr)


def write(args):
    """-> exit code. The whole path, and it writes nothing until the linter has said ok."""
    body = read_body(args)
    # ONE resolver for "what goes in §4", the same one `pibar ask` calls (T4b.3b): the rung
    # it answers on is what compose is handed, and rung 1 is the only rung that execs.
    answer = M.ladder(args.measure, args.repo, no_measure=args.no_measure,
                      timeout=args.timeout)
    if answer["reasons"]:
        # Either a declared measure that refused to run — the runner's reason, by label and
        # index — or rung 3 saying there is nothing to put in §4 and naming the three ways
        # to answer it. Both are refused BEFORE compose: compose cannot know that a
        # measurement the caller declared is missing from the list it was handed, and it
        # cannot invent one either.
        refuse(answer["reasons"])
        return REFUSED

    records = answer["records"]
    inherited = answer["inherited"]
    # Rung 1 hands compose the RECORDS, so one the runner called `unsafe` is named by label
    # and index; rung 2 hands it the single line the protocol reserves for an inherited
    # gate; rung 3 hands it nothing at all, and the linter's own empty-section rule is the
    # refusal the writer then reads.
    section = records if answer["rung"] == "declared" else answer["lines"]

    try:
        data, mapping = C.compose(front_matter(args, records, inherited), section, body)
    except C.ComposeError as exc:
        # Compose's reasons already name BODY lines — it never wrote the file, so there is
        # nothing to translate back from.
        refuse(exc.reasons)
        return REFUSED

    text = data.decode("utf-8")
    try:
        ok, lint_reasons, stats = H.check(text, args.repo)
    except Exception as exc:  # noqa: BLE001 — a crash is not a verdict (handoff.py's rule)
        print(f"publish.py: internal error, nothing was written: "
              f"{type(exc).__name__}: {exc}", file=sys.stderr)
        return INTERNAL
    if not ok:
        refuse(C.relocate(mapping, lint_reasons))
        if answer["rung"] == "waived":
            # The emptiness is the one the caller meant, and the frozen linter still
            # refuses an empty §4 — so say WHICH half of `--no-measure` this is, or the
            # reader concludes the flag is broken. It was never a licence to write: the pen
            # writes nothing the linter refuses, and the waiver lives on the REQUEST.
            print("publish.py: that emptiness is what --no-measure meant, and the linter "
                  "refuses an empty §4 whatever meant it — nothing is written. The waiver "
                  "is the SEND's: `pibar ask --no-measure` records it on the request, and "
                  "run waives the boundary check for that request alone.", file=sys.stderr)
        return REFUSED

    stamped = newest_stamp(text)
    if stamped is None:
        # Unreachable by construction: every §4 line comes either from
        # `measure.state_line`, which always appends a stamp, or from
        # `measure.inherited_line`, whose marker IS the stamp and is read above. Reaching
        # here means the two frozen modules stopped agreeing, and a receipt that says
        # `stamped=` with nothing after it is a fiction.
        print("publish.py: the composed §4 carries no stamp; nothing was written",
              file=sys.stderr)
        return INTERNAL

    out = os.path.abspath(os.path.expanduser(args.out))
    try:
        os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
        # O_EXCL, and 0600 like every other file this tool writes: the id is per-second, so
        # two writes in one second name the same path, and the one that arrives second must
        # refuse rather than replace a file another receipt already describes.
        fd = os.open(out, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        refuse([f"{out} already exists — one handoff, one receipt. Overwriting it would "
                "leave the receipt that names it describing bytes that are no longer "
                "there: delete the file, or write to a new path (every call gets a new "
                "id, so the default path is always free)."])
        return REFUSED
    except OSError as exc:
        raise Usage(f"cannot write {out}: {exc.strerror}") from exc
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)

    verdict = (f"ok sections={stats['sections']} state={stats['state']} "
               f"pointers={stats['pointers']}")
    print(US.join([out, str(len(data)), verdict, stamped]))
    return 0


def main(argv=None):
    # A launchd job and a test runner both start with no locale, and this module prints §
    # and 0x1f: the record is UTF-8 whatever the environment says.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):    # already UTF-8, or not a text stream
            pass

    parser = argparse.ArgumentParser(prog="publish.py",
                                     description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    pen = sub.add_parser("write", help="measure, compose, self-lint, and write the handoff")
    pen.add_argument("--body", required=True, metavar="FILE|-",
                     help="the brief: §1/§2/§3/§5/§6, or - for stdin")
    pen.add_argument("--out", required=True, metavar="FILE",
                     help="where to write it. The CALLER owns the default "
                          "($PIBAR_HOME/handoff/<id>.md) because it owns the receipt "
                          "beside it; this module never invents a path.")
    pen.add_argument("--id", required=True, help="§0's id, which names the file and the receipt")
    pen.add_argument("--repo", default=".", metavar="DIR",
                     help="where the measures run and where their pointers resolve")
    pen.add_argument("--measure", action="append", default=None, metavar="LABEL::COMMAND",
                     help="a measurement to take; repeatable")
    pen.add_argument("--no-measure", action="store_true",
                     help="say §4 being EMPTY is meant. It does not make the pen writable: "
                          "the frozen linter refuses an empty §4 and the pen writes nothing "
                          "it refuses. The waiver belongs to the SEND — `pibar ask "
                          "--no-measure` records it on the request for `run` to read.")
    pen.add_argument("--scope", action="append", default=None, metavar="SHA[,SHA]",
                     help="the commit range under review; repeatable")
    pen.add_argument("--role", default=None, help="§0 role: reviewer, worker, scout")
    pen.add_argument("--engine", default=None, metavar="ED/PROVIDER:PORT",
                     help="§0 engine — the leg this handoff is written for")
    pen.add_argument("--session", default=None, help="§0 parent_session")
    pen.add_argument("--deadline", default=None, help="§0 deadline_s, whole seconds")
    pen.add_argument("--timeout", type=float, default=M.DEFAULT_TIMEOUT,
                     help=f"seconds each measure may run (default {M.DEFAULT_TIMEOUT:g}; "
                          "a gate longer than that needs it — a timeout IS a legal "
                          "reading, so this is about the reading you meant to take)")
    args = parser.parse_args(argv)

    args.scope = args.scope or []
    args.measure = args.measure or []
    # One question, two opposite answers. A pen that ran the declared measures AND recorded
    # a waiver would leave a record saying both that something was measured and that the
    # emptiness was meant, and the reader could not tell which happened.
    if args.no_measure and args.measure:
        print("publish.py: --measure and --no-measure answer one question with opposite "
              "answers — declare the measurement, or say the emptiness is meant; not both",
              file=sys.stderr)
        return USAGE
    args.repo = os.path.abspath(os.path.expanduser(args.repo))
    if not os.path.isdir(args.repo):
        print(f"publish.py: --repo {args.repo} is not a directory — the measures run "
              "there and its pointers are what the linter resolves", file=sys.stderr)
        return USAGE
    # Resolved HERE, before the check that follows, so the value the check looks at is the
    # value `write()` writes and the receipt records: a cwd carrying a newline would
    # otherwise pass a check on the raw flag and still break the line the check exists to
    # protect. `bin/pibar` resolves the same way before it compares a path against a
    # receipt, and these are the two calls it mirrors (R3-D1).
    args.out = os.path.abspath(os.path.expanduser(args.out))
    # Asked HERE, beside the other bad-call checks, and not in `write`: a path that can
    # never hold a receipt must be refused BEFORE the gate it would have measured (R2-D3 —
    # the check used to sit after the measures ran, so a four-minute `npm test` ran, and
    # then the path was rejected, and the reading was thrown away). The same order holds now
    # that the measures sit behind `measure.ladder`: rung 1 is the only rung that execs, and
    # nothing of it runs before the call itself is sound.
    #
    # The receipt line is ONE 0x1f-separated line and `read` stops at a newline, so a path
    # carrying either shifts every field after it — a record whose `bytes` holds the verdict
    # and whose `verdict` holds part of a filename is a record that lies about its own file
    # (R1-F6).
    if any(ch in args.out for ch in ("\n", "\r", US)):
        print("publish.py: the output path carries a newline or the 0x1f separator — the "
              "receipt is one 0x1f-separated line, and a path that breaks that line breaks "
              "the record of the file", file=sys.stderr)
        return USAGE

    try:
        return write(args)
    except Usage as exc:
        print(f"publish.py: {exc}", file=sys.stderr)
        return USAGE
    except Exception as exc:  # noqa: BLE001 — a crash is not a verdict
        print(f"publish.py: internal error, nothing was written: "
              f"{type(exc).__name__}: {exc}", file=sys.stderr)
        return INTERNAL


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
