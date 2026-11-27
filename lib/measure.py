#!/usr/bin/env python3
"""The §4 runner: run the command, stamp the line, and NEVER read the output.

§4 STATE is the one section of a handoff the model does not write
(`notes/handoff-protocol.md`): every line is a reading, and its authority is that a
program took it. This is that program. It runs one command and prints the one line
the section accepts:

    - `<cmd> -> exit <N>: <out>` at <Z> (wall <N.NN>s)

`lib/handoff.py` owns the shape of the FILE and is frozen across T4b; this module owns
the shape of the LINE. The two meet at one point and it is tested there: the lines this
program writes are pasted into `handoff.py`'s own EXAMPLE §4 (`tests/measure.test.mjs`).

NEVER PARSE A NUMBER OUT OF OUTPUT. The only number this program asserts about the
result is the exit code the kernel reported, because that one it did not read. No
`passed`, no `failed`, no `tok/s`, no "the output says 1109 OK so the gate passed": a
command that prints `0 failed, 3 passed` and exits 1 is recorded as `exit 1` with those
words quoted, and the words are the reader's to weigh. The dead numbers in
`SESSION_G.md` were numbers a model wrote down; the failure mode this runner exists to
close is the runner becoming the second one.

QUOTE VERBATIM, OR DO NOT QUOTE. Up to the byte cap the quote is byte-exact, modulo the
four substitutions a one-line record needs (`quote`): colour is dropped, a line break
becomes `⏎`, a backtick becomes `ˋ` so the code span survives, and a control character
becomes `·`. Nothing else is touched, and nothing is added INSIDE the quote — a
truncation is said in a parenthetical outside it, so a reader can tell the program's
voice from the command's.

THE LINE MUST SURVIVE THE LINTER. A §4 line that `handoff.py` refuses costs the send,
and the runner is the only party that knows what it just quoted. So it asks the frozen
linter about its own line (a probe handoff holding nothing but that line, resolved
against the repo the handoff will be sent from) and, when the quote is what would be
refused — output naming `other/repo/x.py:99` is a pointer to the linter, and an output
line reading `I think it failed` is a diary marker — it DROPS the quote rather than
editing it. The line keeps the command, the exit code, the stamp and the wall time, and
says the output was dropped. A quote edited to please a checker is evidence edited; a
quote dropped is a fact about the record, and it is reported (`quoted`, `dropped`).
The invariant every branch keeps: `quoted` is true EXACTLY WHEN the line carries the
quote — a record that names a quote the reader cannot find in the line is the runner
writing down something that did not happen.
When the COMMAND itself is what the linter refuses there is nothing to drop, and the
exit code says so (4) instead of handing over a line that will kill a send minutes
later. If the linter cannot be imported or crashes, nothing was decided: the quote
stays and `lint` reads `unchecked` — a crash is not a verdict.

ENGINE VERBS ARE REFUSED BEFORE EXEC. One engine is resident and stopping it kills the
session that asked (spike P3 Decided 2, and the AGENTS.md rule), so a measurement may
not reach the engine: `splash*`, `strata*`, `*-up`, `launchctl`, and the `pibar` verbs
that reach the same port through another door (`restore`, `run`, `stop-jobs`, …). The
test is on the whole command STRING, not on word 0, because the runner cannot know what
the shell will execute — `sh -c`, `$( … )`, `eval`, an alias — and a guard that believes
it has parsed the command is the hole it is meant to close. The cost is over-refusal:
`grep splash-ctl README.md` is refused, and one grep typed by hand is the cheapest
finding in this file. It is a NAME check, not a sandbox: a caller who already holds the
engine's pid can `kill` it, and nothing here sees that coming. What it does guarantee is
that no measurement this runner is asked to take reaches the engine controls by name.

Usage:
  measure.py run [--label L] [--cwd DIR] [--timeout S] [--cap N] [--repo DIR]
                 [--no-lint] [--json] -- COMMAND
  measure.py example            the §4 lines the runner is told to match

Exit codes (about the RECORD, never about the command's verdict — that is in the line):
  0  the line was recorded and the linter accepts it
  1  refused before exec, nothing ran (an engine verb)
  2  usage, or the command cannot be run here (no cwd, empty command, bad cap)
  3  internal error, nothing was decided
  4  the command ran, but the line would be refused — do not paste it
"""

import argparse
import json
import os
import re
import selectors
import signal
import subprocess
import sys
import time
from datetime import datetime, timezone

# The reason text a caller sees is the linter's, and the linter numbers the PROBE — a
# handoff that exists only inside this process. "line 27" of a file nobody can open is a
# fiction, so the position is taken off the front and the reason is kept whole.
PROBE_AT = re.compile(r"^line \d+( \([^)]*\))?: ")


DEFAULT_TIMEOUT = 120.0
DEFAULT_CAP = 1024 * 1024
CHUNK = 65536
# How long a killed group gets to die after SIGTERM before it is SIGKILLed, and how long
# a reaped process gets to be waited for. Both are bounds on the runner's own tail, not
# on the command's: a leg that cannot be killed is reported, not waited on forever.
TERM_GRACE = 1.0
WAIT_GRACE = 5.0

# What may never be exec'd for a measurement. The name is matched anywhere in the string
# (docstring: the runner does not pretend to know what the shell will run), case-folded,
# at a token edge so `unsloth` is not `sloth` and a path segment is its own token.
REFUSE = (
    ("engine control", re.compile(r"(?<![\w.-])(?:splash|strata)[\w.-]*", re.I)),
    # `*-up` is the launcher family: `splash-up`, `strata-up`, and whatever a box names
    # after the pattern. A bare `up` is a word, not a launcher, so the dash is required.
    ("engine launcher", re.compile(r"(?<![\w.-])[\w.-]*-up(?![\w-])", re.I)),
    ("service control", re.compile(r"(?<![\w.-])launchctl(?![\w-])", re.I)),
    # The conductor's mutating verbs are the same engine verbs one level up: `pibar
    # restore` runs the exit rule, which is `splash-ctl` in a loop. Read-only verbs
    # (`status`, `handoff`, `help`) are legal measurements — asking is not swapping.
    # `stop` is not a verb today (`stop-jobs` is); it is here for the day it is, because
    # the cost of refusing a name that does not exist yet is one refused non-command.
    ("conductor verb", re.compile(r"(?<![\w.-])pibar\s+(?:ask|run|guard|restore|stop-jobs|"
                                  r"stop|hold|unhold|doctor)\b", re.I)),
)

# The one-line encoding. Colour is not information about a gate; a line break is; a
# backtick would close the code span the quote lives in; a control character would be
# read as nothing at all (or as a terminal's own instruction). Each substitution is
# visible, and none of them removes a character — `·` stands where one stood.
ANSI = re.compile(r"\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"
                  r"|\x1b[@-Z\\-_]")
BREAK = re.compile(r"\r\n|[\r\n\u2028\u2029]")
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0080-\u009f]")
NEWLINE_MARK = "\u23ce"        # ⏎
TICK_MARK = "\u02cb"           # ˋ — a grave that is not a backtick
DOT_MARK = "\u00b7"            # ·

# A handoff with no pointers, no shas and no prose of its own, so that EVERY reason the
# linter returns about it is a reason about the one §4 line inside it. The front matter
# keys are the required set; `scope: [HEAD]` is a word, not a sha (`HEAD` is not hex),
# and `cwd: .` keeps a temp-directory path out of the scanned text.
PROBE = """---
id: r-probe
role: reviewer
engine: ED/Splash:8100
parent_session: 00000000-0000-4000-8000-000000000000
cwd: .
scope: [HEAD]
gate: "probe -> nothing was decided here"
deadline_s: 60
---

## 1. TASK

Ask whether the one §4 line below is a STATE line. Nothing else in this file is a claim.

## 2. REASONING

- The runner writes a line and the linter owns the section; the probe is where the two
  are made to agree, in the same process, before a send is paid for.

## 3. JOB

- Read the §4 line and report on it alone.

## 4. STATE

@@LINE@@

## 5. RULINGS

- A quote is never edited to satisfy a checker; it is dropped, and the drop is said.

## 6. NEXT

1. Report the reasons, or none.
"""


class Refused(Exception):
    """A policy refusal: nothing was executed, and nothing was recorded."""


class CannotRun(Exception):
    """The measurement cannot be taken here — usage, or the ground is missing."""


def engine_verb(command):
    """-> (kind, token) for the first engine-verb name in the command, else (None, None)."""
    for kind, pattern in REFUSE:
        match = pattern.search(command)
        if match:
            return kind, match.group(0)
    return None, None


def quote(text):
    """The output, or the command, as one line of a record. See the docstring of the module.

    Applied to BOTH halves of the line: a command containing a backtick would otherwise
    open a span the output then escapes from, and a command is quoted so a reader can
    re-run it, which a folded command is not (so a multi-line command is refused upstream).

    Surrounding whitespace is trimmed, which is the one thing taken rather than replaced:
    it carries no reading, and a space before the closing backtick makes a quote look like
    it ended early. The RECORD (`out`) keeps the bytes as they came.

    A COMMAND that contains one of these characters is therefore not re-runnable from the
    line — a backtick in it shows as `ˋ`, a newline as `⏎`. That is the price of a one-line
    record, and it is why a multi-line command is refused outright rather than folded: who
    means to re-run a gate should get the command, not a substitution cipher of it.
    """
    text = ANSI.sub("", text)
    text = text.strip()
    text = BREAK.sub(NEWLINE_MARK, text)
    text = text.replace("`", TICK_MARK)
    text = CONTROL.sub(DOT_MARK, text)
    return text.strip()


def state_line(command, status, out, stamp, wall, truncated=False, total=0, cap=0):
    """The canonical §4 line. One line, one command, one reading, one stamp.

    Nothing is quoted when there is nothing to quote: no output, output that is all
    whitespace once trimmed, or a quote the runner dropped because the linter would have
    refused it. The gate is on the QUOTED text, not the bytes — `quote()` can turn
    non-empty input into an empty string (a run of newlines, a line that is nothing but
    colour), and a dangling `: ` with nothing after it reads as a quote of something.

    The cap notice is the runner's own voice and therefore sits OUTSIDE the backticks,
    never inside the quote. It bounds the BYTES KEPT, not the length of the line: a
    folded newline costs three UTF-8 bytes where it cost one, so a quote of folded
    output can be longer than the cap it was cut to, and the parenthetical says what was
    kept either way.
    """
    body = f"{quote(command)} -> {status}"
    shown = quote(out)
    if shown:
        body += f": {shown}"
    line = f"- `{body}` at {stamp} (wall {wall:.2f}s)"
    if truncated:
        line += f" (output capped at {cap} of {total} bytes)"
    return line


def group_gone(pgid, proc, grace):
    """True when there is nothing left in the process group to kill.

    A reaped leader is NOT a dead group: a backgrounded child is still a member, still
    holding the pipe's write end, and still resident on this box. So the check is the
    group's, and the leader is polled inside the loop because a zombie leader — exited,
    not yet waited for — is still a member as far as `killpg` is concerned.
    """
    deadline = time.monotonic() + grace
    while True:
        proc.poll()
        try:
            os.killpg(pgid, 0)
        except ProcessLookupError:
            return True
        except PermissionError:
            return True        # not ours to signal, and waiting on it would be forever
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.02)


def kill_group(proc, pgid):
    """Kill the process GROUP, because killing the shell does not kill its children.

    `sleep 30 & sleep 30` survives a kill of the leader and keeps the pipe's write end
    open, so the runner's own read would never see EOF: the leg would hang on the thing
    it was timed out for. `start_new_session` made the child a group leader, so the whole
    tree is one signal away — and the signal is verified against the GROUP, not against
    the leader, for the same reason (see `group_gone`).

    `pgid` is the child's pid, captured at spawn, and NOT looked up with `getpgid` when
    the killing is needed: macOS takes a process out of its group when it exits, so
    `getpgid` on a leader that has already exited answers ESRCH — and a runner that looks
    its group up only after the leader is gone has no handle left on the children it came
    to kill. The child is its own group leader, so its pid IS the group id.
    """
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(pgid, sig)
        except (ProcessLookupError, PermissionError):
            return
        if group_gone(pgid, proc, TERM_GRACE):
            return


def run_command(command, cwd, timeout, cap):
    """Run one shell line, bounded in BYTES and in SECONDS. -> (exit|None, out, wall, …)

    The shell is `/bin/sh`, the one the conductor's own verbs are built for; a gate that
    needs bash says so in its own first line. `stdin` is `/dev/null`: a command that waits
    for input would hold the leg open for nothing, and EOF is the honest answer.

    The cap bounds MEMORY, not just the quote: the loop keeps reading past it and throws
    the bytes away, because a child that blocks on a full pipe never reaches the exit code
    this record is about, and the runner would report a timeout for a command that finished.

    The mirror of that rule: a command that leaves a child HOLDING the pipe open has not
    finished producing output either, so the deadline is what stops it and the record says
    `timeout`, not the exit code the leader happened to return. A leader that backgrounds
    its work and exits 0 while the work is still printing is a gate that has not answered,
    and the honest record is the one that says the answer never came.

    The limit of that rule is what the pipe can see, and the two ways a child escapes it
    are different, so they are said apart. A child that REDIRECTS its output away from the
    pipe is invisible to the reading: the leader's `exit 0` is recorded while that work is
    still running — and the child is still in the group, so a timeout WOULD have reached
    it. A child that calls `setsid` is the other way round: it holds the pipe, so it does
    cause the timeout, and then survives the kill because it left the group. What the
    runner owns is its own deadline and its own process group; a process that leaves either
    has left it, and nothing in the record can tell you so.
    """
    started = time.monotonic()
    try:
        proc = subprocess.Popen(["/bin/sh", "-c", command], cwd=cwd,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, start_new_session=True)
    except OSError as exc:
        # The ground moved under the check (a directory deleted between the two), or there
        # is no /bin/sh. That is a measurement that cannot be taken, not a crash — and an
        # OSError from the READ side stays a crash, because there the record was started
        # and left half-written, which is a different thing to tell the caller.
        raise CannotRun(f"{command!r} could not be started in {cwd}: "
                        f"{exc.strerror or exc}") from exc
    # `start_new_session` makes the child the group leader, so its pid is the group id —
    # remembered here, because it cannot be looked up once the leader has exited.
    pgid = proc.pid
    buf = bytearray()
    total = 0
    truncated = False
    timed_out = False
    deadline = started + timeout
    selector = selectors.DefaultSelector()
    selector.register(proc.stdout, selectors.EVENT_READ)
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                timed_out = True
                break
            if selector.select(min(left, 0.25)):
                chunk = os.read(proc.stdout.fileno(), CHUNK)
                if not chunk:
                    break
                total += len(chunk)
                room = cap - len(buf)
                if len(chunk) > room:
                    truncated = True
                    buf += chunk[:room]
                else:
                    buf += chunk
            # No `proc.poll()` shortcut here, and that is the whole point: EOF on this pipe
            # means EVERY writer has closed it, and a leader that exits while a backgrounded
            # child still holds the write end has not finished producing output. Waiting for
            # the leader to exit and calling that the end of the reading is how a gate that
            # backgrounded its work gets recorded as `exit 0`.
        if timed_out:
            kill_group(proc, pgid)
        try:
            code = proc.wait(timeout=WAIT_GRACE if timed_out else
                             max(0.1, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            kill_group(proc, pgid)
            code = None
            timed_out = True
    finally:
        selector.close()
        proc.stdout.close()
    wall = time.monotonic() - started
    # A negative code is a signal (Python's wait-status convention): the command did not
    # exit, and `exit -9` says so rather than inventing 137 for the shell to be believed.
    # OUR OWN kill is not the command's fate, though: a command we timed out has no exit
    # code at all, and reporting the -15 we caused as its verdict is the runner putting
    # words in the command's mouth.
    if timed_out:
        code = None
    return code, buf.decode("utf-8", "replace"), wall, total, truncated, timed_out


def unposition(reason):
    """A linter reason with the probe's line number taken out of it."""
    return PROBE_AT.sub("", reason)


def lint_line(line, repo):
    """Ask the frozen §4 rules about one line. -> (True | False | None, reasons).

    None means NOTHING WAS DECIDED, and the caller must not read it as a pass or a
    refusal: `handoff.py` is a separate file, and a runner that treats its own absence as
    a verdict is a runner that passes whatever it likes whenever the import breaks.
    """
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    try:
        from handoff import check          # the frozen rules, one implementation
    except Exception as exc:               # noqa: BLE001 — absence is not a verdict
        return None, [f"handoff.py could not be imported: {type(exc).__name__}: {exc}"]
    try:
        ok, reasons, _ = check(PROBE.replace("@@LINE@@", line), repo)
    except Exception as exc:               # noqa: BLE001 — a crash is not a verdict
        return None, [f"handoff.py raised, nothing was decided: "
                      f"{type(exc).__name__}: {exc}"]
    return ok, [unposition(one) for one in reasons]


def run_measure(label, command, cwd=None, timeout=DEFAULT_TIMEOUT, cap=DEFAULT_CAP,
                repo=None, lint=True):
    """Take one measurement. -> the record, and the §4 line that carries it.

    `repo` is where the line will be linted — the repo the handoff is sent from, which is
    the repo the pointers in the output resolve against. It defaults to `cwd`, which is
    the same directory for every gate named in a handoff so far; a caller that runs the
    command somewhere else and sends from somewhere else says so here.

    `label` is the caller's name for the measurement — the protocol's `label::command`
    measure form — and it lives in the RECORD, never in the line: the line has to be
    reproducible from the command alone, and a second name for one command is a second
    source of truth about what was run.
    """
    if command is None or not command.strip():
        raise CannotRun("a measure command is empty — §4 records the command that ran")
    if BREAK.search(command):
        raise CannotRun("a measure command is one line — the line quotes it so a reader "
                        "can re-run it, and a folded command cannot be re-run")
    if not quote(command):
        # Colour is dropped and control characters are replaced on the way into the line,
        # so a command made of nothing else would leave `- ` -> exit …`` — a reading with no
        # command in it, which is the one thing §4 cannot be: the command is what a reader
        # re-runs. The shell would not have run it either (an escape sequence is not a
        # program name — `/bin/sh` answers 127, and a couple of exotic shapes answer 2), but
        # a refusal that names its reason beats a recorded failure.
        raise CannotRun("a measure command that leaves nothing in the line names no "
                        "command — strip the escapes and try again")
    kind, token = engine_verb(command)
    if kind:
        raise Refused(f"refused before exec: the command names {kind} ({token!r}). One "
                      "engine is resident and a measurement must not be able to stop it. "
                      "Name a command that only reads, or run the engine act yourself.")
    where = os.path.abspath(os.path.expanduser(cwd)) if cwd else os.getcwd()
    if not os.path.isdir(where):
        raise CannotRun(f"no such directory to measure in: {where}")
    if cap < 1:
        raise CannotRun(f"--cap wants at least one byte, got {cap}")
    if not timeout or timeout <= 0:
        raise CannotRun(f"--timeout wants a positive number of seconds, got {timeout}")

    where_repo = os.path.abspath(os.path.expanduser(repo)) if repo else where
    if not os.path.isdir(where_repo):
        raise CannotRun(f"no such directory to lint against: {where_repo} — the line's "
                        "pointers resolve there, so guessing is not an option")
    code, out, wall, total, truncated, timed_out = run_command(command, where, timeout, cap)
    status = f"timeout after {timeout:g}s" if timed_out else f"exit {code}"
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def build(with_out):
        return state_line(command, status, out if with_out else "", stamp, wall,
                          truncated=truncated, total=total, cap=cap)

    quoted = bool(quote(out))
    line = build(quoted)
    # `unchecked` is the honest default: a caller that switches the asking off must not
    # be handed a record that reads as though it had been asked.
    state = "checked" if lint else "unchecked"
    reasons = [] if lint else ["the runner was asked not to ask (--no-lint); the send "
                               "asks anyway, and that is where this line gets judged"]
    dropped = ""
    if lint:
        ok, why = lint_line(line, where_repo)
        if ok is None:
            state, reasons = "unchecked", why
        elif ok is False:
            # The quote is the only part of this line the runner CHOSE, so it is the only
            # part it may lose — and it is lost WHOLE or not at all, never edited. The
            # invariant the record keeps: `quoted` is true exactly when the line carries
            # the quote, on every branch, so a reader is never told about a quote they
            # cannot find and never shown one the record does not mention.
            if not quoted:
                # Nothing to drop: the line IS the bare line, so the COMMAND is what the
                # linter refuses, and the first answer is the only one.
                state, reasons = "unsafe", why
            else:
                bare = build(False)
                again, again_why = lint_line(bare, where_repo)
                if again is True:
                    # The quote was the whole objection. Drop it, say every reason for it
                    # (a diary marker AND an unresolvable pointer are two things the writer
                    # has to know), and hand over a line that still carries the reading's
                    # command, exit code, stamp and wall time.
                    line, quoted = bare, False
                    # Every reason, not the first: a diary marker AND an unresolvable
                    # pointer are two things the writer has to know about, and a refusal
                    # always carries at least one — `check` returns `not reasons`.
                    dropped = "; ".join(why)
                elif again is None:
                    # Nothing was decided about the bare line, so dropping the quote would
                    # buy a certification that did not arrive. Keep the reading and say
                    # that nothing was checked — the CLI prints these reasons out loud.
                    state, reasons = "unchecked", again_why
                else:
                    # The COMMAND is what the linter refuses, and the command is the one
                    # part of the line the record cannot lose. The line is not pasteable
                    # either way, so the quote stays in it: exit 4 tells the caller, and a
                    # fuller line beats a thinner one for whoever reads the log at 3 a.m.
                    state, reasons = "unsafe", again_why

    return {
        "label": label or "",
        "command": command,
        "cwd": where,
        "exit": code,
        "timed_out": timed_out,
        "timeout": timeout,
        "status": status,
        "out": out,
        "bytes": total,
        "cap": cap,
        "truncated": truncated,
        "wall": round(wall, 3),
        "stamp": stamp,
        "quoted": quoted,
        "dropped": dropped,
        "lint": state,
        "lint_reasons": reasons,
        "line": line,
    }


def example():
    """The §4 lines a writer is shown — and every one of them is a line the linter takes.

    Three lines, because the shape has three cases and a sample that shows only the easy
    one teaches a writer to write the easy one: a pass, a command that outlived its
    timeout (no exit code exists, so none is invented), and output past the cap (the cut
    is said outside the quote). No comments: this output is pasted into §4 by a test.
    """
    print("- `python3 -m pytest -q -> exit 0: 12 passed` at 2026-11-27T10:11:12Z "
          "(wall 4.02s)")
    print("- `python3 slow.py -> timeout after 5s` at 2026-11-27T10:12:03Z (wall 5.00s)")
    print("- `make -> exit 0: gcc -c main.c -o main.o` at 2026-11-27T10:13:44Z "
          "(wall 12.00s) (output capped at 1048576 of 2345678 bytes)")
    return 0


def main(argv=None):
    # A launchd one-shot starts with no locale, and this program prints `⏎` and `ˋ` in the
    # line: the record is UTF-8 whatever the job's environment says, or a measurement of a
    # multi-line command dies on its own output.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):    # already UTF-8, or not a text stream
            pass

    parser = argparse.ArgumentParser(prog="measure.py",
                                     description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="run one command and print its §4 line")
    run.add_argument("--label", default="", help="the caller's name for the measurement")
    run.add_argument("--cwd", default=None, help="where to run (default: here)")
    run.add_argument("--repo", default=None, help="where the line will be linted "
                                                  "(default: --cwd)")
    run.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)
    run.add_argument("--cap", type=int, default=DEFAULT_CAP)
    run.add_argument("--no-lint", action="store_true", help="do not ask handoff.py about "
                                                            "the line (it will still be "
                                                            "asked at the send)")
    run.add_argument("--json", action="store_true", help="print the whole record")
    run.add_argument("command", nargs="+", help="the command line, after --")
    sub.add_parser("example", help="print the §4 lines the runner is told to match")

    args = parser.parse_args(argv)
    if args.cmd == "example":
        return example()

    command = " ".join(args.command)
    try:
        record = run_measure(args.label, command, cwd=args.cwd, timeout=args.timeout,
                             cap=args.cap, repo=args.repo, lint=not args.no_lint)
    except Refused as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except CannotRun as exc:
        print(f"cannot measure: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:               # noqa: BLE001 — a crash is not a measurement
        print(f"measure.py: internal error, nothing was decided: "
              f"{type(exc).__name__}: {exc}", file=sys.stderr)
        return 3

    if args.json:
        print(json.dumps(record, ensure_ascii=False))
    else:
        print(record["line"])
    if record["dropped"]:
        print(f"dropped the output quote: {record['dropped']}", file=sys.stderr)
    if record["lint"] == "unsafe":
        for reason in record["lint_reasons"] or ["the line is refused"]:
            print(f"the line would be refused, do not paste it: {reason}", file=sys.stderr)
        return 4
    if record["lint"] == "unchecked":
        for reason in record["lint_reasons"]:
            print(f"the line was not checked: {reason}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
