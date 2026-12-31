#!/usr/bin/env python3
"""The §4 runner and the ladder: run the command, stamp the line, NEVER read the output.

§4 STATE is the one section of a handoff the model does not write
(`docs/handoff-protocol.md`): every line is a reading, and its authority is that a
program took it. This is that program. It runs one command and prints the one line
the section accepts:

    - `<cmd> -> exit <N>: <out>` at <Z> (wall <N.NN>s)

`lib/handoff.py` owns the shape of the FILE and is frozen; this module owns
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
session that asked (docs/decisions.md ruling 2, and the AGENTS.md rule), so a measurement may
not reach the engine: every declared engine family (`engines.json` — `splash*`, `strata*`,
`omlx*` on this box, whatever a box declares), any `*-ctl` and `*-up`, `launchctl`, and the
`pibar` verbs that reach the same port through another door (`restore`, `run`, `stop-jobs`, …).
The
test is on the whole command STRING, not on word 0, because the runner cannot know what
the shell will execute — `sh -c`, `$( … )`, `eval`, an alias — and a guard that believes
it has parsed the command is the hole it is meant to close. The cost is over-refusal:
`grep splash-ctl README.md` is refused, and one grep typed by hand is the cheapest
finding in this file. It is a NAME check, not a sandbox: a caller who already holds the
engine's pid can `kill` it, and nothing here sees that coming. What it does guarantee is
that no measurement this runner is asked to take reaches the engine controls by name.

THE LADDER: WHAT GOES IN §4. `run` answers one command; `resolve` answers the question a
writer actually asks — "what goes in §4" — and there is ONE resolver because TWO verbs ask
it: `pibar handoff` writes the file from its answer (`ladder`), `pibar ask` previews it
(`rung`). Three rungs, in order, and the first that answers wins:

  1. DECLARED — `--measure "label::command"`, repeatable: every spec runs through `run`
     above and comes back stamped — or, under `rung`, is checked and NAMED, which is the
     only difference between the two callers. The declaration is the source of truth
     (`docs/handoff-protocol.md`, "Who declares the measurement").
  2. INHERITED — the repo's own gate file, discovered in ONE order: `<repo>/.gate`, else a
     non-empty `scripts.test` in `<repo>/package.json` (the command lives in
     `package.json`, not in prose). §4 then carries `- inherited: <path>`, the protocol's
     own shape, where the MARKER is the stamp and the file named holds the command. This
     rung RUNS NOTHING: it records where the gate lives, and the frozen linter is the one
     that checks the file exists. A rung that ran the inherited command would be a ladder
     running a command nobody declared, in a directory the caller did not choose.
  3. NOTHING — neither, and §4 is empty, which `handoff.py` refuses; `--no-measure` says
     the emptiness is MEANT. It does not make the pen writable — nothing does, while the
     linter stands — it puts the waiver on the REQUEST (`request.no_measure=1`) so the
     boundary check can be waived for that request and only that request. `waived` is the
     other half of that: it reads the checker's own reasons and answers whether EVERY one
     of them is the emptiness the waiver meant AND §4 itself is what refuses — so a broken
     §1 is never waved through behind an empty §4, and neither is a thin §0 beside a §4
     somebody typed out.

Discovery is a name and a non-blank line, and it is a CONVENTION, not a search: the ladder
never walks the tree, never reads a README, and never guesses a command. A gate file that
exists but names no command is not a gate — an empty `.gate` is a placeholder, and
inheriting it would record a gate that runs nothing, which is the quiet under-report §4
exists to prevent. What discovery looked at comes back with the answer (`looked`), so a
refusal can name the paths it tried instead of asserting that none existed.

THE PREVIEW: THE SAME RUNGS, NOTHING RUN. `rung` asks the same question, walks the same
three rungs in the same order, and EXECUTES NONE OF THEM, because its caller is `pibar ask`
standing in front of a swap: rung 1 is somebody's `npm test`, and a preview that ran it has
spent four minutes to answer "what would happen". So rung 1 is answered by CHECKING each spec
the way the runner checks it before exec (`precheck` — the one-line rule and the engine guard
are both checks on the STRING) and naming the commands instead of taking them. That is the
whole of the difference, and it is why there is ONE resolver: a second ordering of the rungs
is a preview and a writer holding different opinions about one §4, which is the defect the
resolver exists to close.

What `rung` CANNOT say is what §4 would CONTAIN. A §4 line is a reading with a stamp, and a
stamp is the time a command finished; naming a command invents neither, so the answer carries
`would` — label and command, nothing else — and its `lines` are EMPTY. A preview that printed
a stamped §4 line would be a tool writing down a measurement that did not happen, which is
the one thing this module exists to make impossible.

Usage:
  measure.py run [--label L] [--cwd DIR] [--timeout S] [--cap N] [--repo DIR]
                 [--no-lint] [--json] -- COMMAND
  measure.py ladder [--repo DIR] [--measure L::CMD]... [--no-measure] [--timeout S]
                    [--json]      what goes in §4, and which rung answered
  measure.py rung [--repo DIR] [--measure L::CMD]... [--no-measure] [--json]
                    the rung the SAME ladder would take, and NOTHING RUNS — no --timeout,
                    because a preview has no command left to time
  measure.py waived [FILE]        are the checker's reasons ONLY the emptiness the
                                  waiver meant? (FILE, or stdin: its stderr)
  measure.py example            the §4 lines the runner is told to match

Exit codes (about the RECORD, never about the command's verdict — that is in the line):
  0  the line was recorded and the linter accepts it; for the ladder and the rung, a rung
     answered; for `waived`, every reason named was the emptiness the waiver meant
  1  refused before exec, nothing ran (an engine verb); for the ladder and the rung, no rung
     answered or a declared measure would not run; for `waived`, a reason is something other
     than emptiness — or there were none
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
# The engine-control set is DECLARATION-DRIVEN: the families come from engines.json
# (`PIBAR_ENGINES_JSON`, else `$PIBAR_HOME/config/engines.json`, else the default config
# home — the declaration seam docs/engines.md states), loaded once and cached. A family
# added to the declaration is refused without a code change; a family removed stops being
# refused by name, though its `*-ctl` still is (below). With no readable declaration the
# family pattern is absent and only the `*-ctl` shape refuses — the guard never silently
# opens because a file was missing.
def _engines_json_path():
    if os.environ.get("PIBAR_ENGINES_JSON"):
        return os.path.expanduser(os.environ["PIBAR_ENGINES_JSON"])
    home = os.environ.get("PIBAR_HOME") or os.path.expanduser(
        "~/Library/Application Support/pibar")
    return os.path.join(home, "config", "engines.json")


def declared_families():
    """The sorted family names engines.json declares, or None if it cannot be read."""
    try:
        with open(_engines_json_path(), encoding="utf-8") as handle:
            engines = json.load(handle).get("engines")
        families = sorted({row["family"].strip() for row in engines.values()
                           if isinstance(row, dict)
                           and isinstance(row.get("family"), str)
                           and row["family"].strip()})
    except (OSError, ValueError, AttributeError, TypeError):
        return None
    return families or None


_REFUSE = None


def refuse_patterns():
    global _REFUSE
    if _REFUSE is not None:
        return _REFUSE
    patterns = []
    families = declared_families()
    if families:
        patterns.append(("engine control", re.compile(
            r"(?<![\w.-])(?:" + "|".join(re.escape(f) for f in families)
            + r")[\w.-]*", re.I)))
    # Every `*-ctl` is engine control by shape, declared family or not: the ctl layout
    # is `$PIBAR_CTL/<family>-ctl` (docs/engines.md), so a ctl of a family the
    # declaration has not caught up with is refused, not measured.
    patterns.append(("engine control", re.compile(
        r"(?<![\w.-])[\w.-]*-ctl(?![\w-])", re.I)))
    # `*-up` is the launcher family: `splash-up`, `strata-up`, and whatever a box names
    # after the pattern. A bare `up` is a word, not a launcher, so the dash is required.
    patterns.append(("engine launcher", re.compile(
        r"(?<![\w.-])[\w.-]*-up(?![\w-])", re.I)))
    patterns.append(("service control", re.compile(
        r"(?<![\w.-])launchctl(?![\w-])", re.I)))
    # The conductor's mutating verbs are the same engine verbs one level up: `pibar
    # restore` runs the exit rule, which is a `*-ctl` in a loop. Read-only verbs
    # (`status`, `handoff`, `help`) are legal measurements — asking is not swapping.
    # `stop` is not a verb today (`stop-jobs` is); it is here for the day it is, because
    # the cost of refusing a name that does not exist yet is one refused non-command.
    patterns.append(("conductor verb", re.compile(
        r"(?<![\w.-])pibar\s+(?:ask|run|guard|restore|stop-jobs|"
        r"stop|hold|unhold|doctor)\b", re.I)))
    _REFUSE = tuple(patterns)
    return _REFUSE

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
    for kind, pattern in refuse_patterns():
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


def precheck(command):
    """Every check that needs no exec, in the order the runner applies them. Raises.

    ONE implementation on purpose: `run_measure` raises these before it spawns anything, and
    `rung` — the preview, which must never spawn — asks the SAME questions, so a preview
    cannot promise a rung the writer would refuse. A copy of these rules is a preview that
    says "declared" about a measure the pen will bounce, and the operator finds that out
    after typing the brief.

    All four are checks on the STRING: the engine guard is a name match by construction (the
    runner does not pretend to know what the shell will run), and the three shape rules are
    about what would land in the line. The one filesystem read behind them is the
    `engines.json` declaration, loaded once and cached by `refuse_patterns`; nothing here
    touches the clock or a process, which is exactly what makes it safe to call from a
    preview.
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
    precheck(command)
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


# ------------------------------------------------------------------ the ladder

# The two names a repo may declare its gate under, in the order the ladder asks them:
# `.gate` is the repo saying it in its own words, and `scripts.test` in
# `package.json` is the convention every repo already has — the command lives
# there, not in a prose section nobody keeps current.
GATE_DOTFILE = ".gate"
GATE_PACKAGE = "package.json"


def gate_file(path, name):
    """One candidate gate file, read. -> (command|None, note|None).

    A file earns rung 2 by NAMING a command: the first line that is neither blank nor a
    comment. Existence is not enough — an empty `.gate` is a placeholder somebody made, and
    inheriting it would put `- inherited: .gate` in §4 for a gate that runs nothing, which
    is the quiet under-report §4 exists to prevent. The note says which of the two it was,
    because "no `.gate`" and "a `.gate` that says nothing" want different fixes.

    The command is READ and never run: rung 2 records where the gate lives, and whoever
    wants it run declares it on rung 1.
    """
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError as exc:
        return None, f"{name} could not be read ({exc.strerror})"
    for line in text.splitlines():
        one = line.strip()
        if one and not one.startswith("#"):
            return one, None
    return None, f"{name} holds no command line (blank or comments only)"


def discover_gate(repo):
    """The gate the repo declares. -> (name|None, command|None, looked:list[str]).

    Two names, in one order, and no search: the ladder does not walk the tree, read a
    README, or guess a command, because a gate found by guessing is a command the caller
    never declared. `looked` is what was tried and why each one failed, so a refusal names
    the paths instead of asserting that none existed.
    """
    looked = []
    dot = os.path.join(repo, GATE_DOTFILE)
    if os.path.lexists(dot):
        if os.path.isfile(dot):
            command, note = gate_file(dot, GATE_DOTFILE)
            if command:
                return GATE_DOTFILE, command, looked
            looked.append(note)
        else:
            # A directory, a socket, a dangling link: not a file the leg can read a command
            # out of, and saying `no .gate` would be a lie about what is sitting there.
            looked.append(f"{GATE_DOTFILE} exists but is not a regular file")
    else:
        looked.append(f"no {GATE_DOTFILE} in the repo")

    pkg = os.path.join(repo, GATE_PACKAGE)
    if os.path.isfile(pkg):
        try:
            with open(pkg, encoding="utf-8") as handle:
                data = json.load(handle)
        except OSError as exc:
            looked.append(f"{GATE_PACKAGE} could not be read ({exc.strerror})")
        except ValueError as exc:
            # Not JSON: the file is the repo's problem, but the LADDER's answer is still
            # "no gate here", and a crash would be read as the tool failing instead.
            looked.append(f"{GATE_PACKAGE} is not JSON ({type(exc).__name__})")
        else:
            scripts = data.get("scripts") if isinstance(data, dict) else None
            test = scripts.get("test") if isinstance(scripts, dict) else None
            if isinstance(test, str) and test.strip():
                return GATE_PACKAGE, test.strip(), looked
            looked.append(f"{GATE_PACKAGE} declares no scripts.test")
    else:
        looked.append(f"no {GATE_PACKAGE} in the repo")
    return None, None, looked


def inherited_line(path):
    """§4's line for an inherited gate — the protocol's shape, and the WHOLE line.

    Nothing is added to it, not even the command the file names: `handoff.py` waives the
    command rule only for a line that is NOTHING BUT the stamp, and a marker with a
    sentence attached is prose about a gate — the bypass now closed. The command the file
    holds is reported to the human (`gate_command`), never pasted into the record.
    """
    return f"- inherited: {path}"


# A SPEC is one line and one field. `BREAK` is the set the §4 line and the command are already
# checked against — a record that is read a line at a time cannot hold two measures in one
# value. 0x1f is added because this tool already reserves it as the field separator it joins
# its records with (`publish.py`'s US): a value carrying one cannot survive a round trip
# through any line-record the tool joins with it, and it is invisible in a log. It is checked
# on the WHOLE spec and not on the command alone: the label is recorded beside the command, so
# a separator in a label breaks the same record in the same way.
SPEC_BREAK = re.compile(rf"(?:{BREAK.pattern})|\x1f")


def split_measure(spec):
    """`label::command` -> (label, command). A bare command keeps an empty label.

    The split is on the FIRST `::` and only the first: a command may legally carry one
    (`grep -n 'A::B' src.rs`), and a splitter that took the last would name half a program.
    The label is the caller's name for the measurement and lives in the record, never in
    the §4 line — `run_measure` owns that rule and this does not re-derive it.

    It also owns the rule that a spec is ONE spec, because this is the function every spec
    passes through on its way into BOTH answers the resolver gives: the runner's record and
    the preview's `would`. A verb that has to refuse such a spec refuses it off THIS reason —
    `pibar ask` does not copy the character list, because a second list is a second opinion
    about one line, and a list is the thing that goes stale.
    """
    if SPEC_BREAK.search(spec):
        raise CannotRun("a measure spec is one line and holds no field separator — the record "
                        "stores one spec per line, and 0x1f is the byte this tool joins its "
                        "records with; split it, or put it in a script and measure the script")
    label, sep, command = spec.partition("::")
    if not sep:
        return "", spec.strip()
    return label.strip(), command.strip()


def run_specs(specs, repo, timeout=DEFAULT_TIMEOUT):
    """Take every declared measurement. -> (records, reasons).

    `repo` is both where the command runs and where its output is linted: the gate belongs
    to the repo under review, and a pointer in a gate's output resolves there or nowhere.

    A measure that CANNOT run is a reason, not a skipped line: §4 is the section that says
    what was measured, and a §4 that quietly lacks the measurement its own caller declared
    under-reports — the defect class the protocol's two dead numbers were.
    """
    records, reasons = [], []
    for index, spec in enumerate(specs, 1):
        # `split_measure` is INSIDE the try: a spec that is not one spec is a reason about
        # that measure, not an exception out of the resolver — a pen that answered "internal
        # error" to a typo would be read as the tool failing rather than the call being wrong.
        name = f"measure #{index}"
        try:
            label, command = split_measure(spec)
        except CannotRun as exc:
            reasons.append(f"{name}: {exc}")
            continue
        name += f" ({label})" if label else ""
        try:
            record = run_measure(label, command, cwd=repo, repo=repo, timeout=timeout)
        except Refused as exc:
            # An engine verb, refused before exec. The measurement does not exist, and a
            # handoff cannot declare one that does not.
            reasons.append(f"{name}: {exc}")
            continue
        except CannotRun as exc:
            reasons.append(f"{name}: cannot measure: {exc}")
            continue
        records.append(record)
        if record["dropped"]:
            # Not a refusal: the reading stands, the QUOTE was the linter's objection, and
            # the runner already decided to drop it whole. Said out loud because a §4 the
            # writer did not know was shortened is a surprise at the worst time.
            print(f"{name}: the output quote was dropped — {record['dropped']}",
                  file=sys.stderr)
    return records, reasons


def name_specs(specs, repo=None, timeout=DEFAULT_TIMEOUT):
    """Rung 1 answered with NOTHING RUN. -> (would:list, reasons:list).

    `repo` and `timeout` are accepted so this is interchangeable with `run_specs` as the
    rung-1 strategy; neither can be needed, because nothing runs — which is the whole
    contract of this function, and the reason it calls `precheck` and never `run_measure`.
    It is also why the CLI can call it with NO repo to check the specs before the ground: it
    reads nothing outside the strings it was handed.

    A spec that would be refused becomes a reason here exactly as `run_specs` makes one
    there, in the same words: the preview earns its keep by naming that refusal BEFORE the
    swap, and a preview that quietly dropped the unrunnable measure would be advertising a §4
    the pen refuses to write.
    """
    would, reasons = [], []
    for index, spec in enumerate(specs, 1):
        name = f"measure #{index}"
        try:
            label, command = split_measure(spec)
        except CannotRun as exc:
            reasons.append(f"{name}: {exc}")
            continue
        name += f" ({label})" if label else ""
        try:
            precheck(command)
        except Refused as exc:
            reasons.append(f"{name}: {exc}")
            continue
        except CannotRun as exc:
            reasons.append(f"{name}: cannot measure: {exc}")
            continue
        would.append({"label": label, "command": command})
    return would, reasons


# The two ways to answer rung 1, and the ONLY thing that differs between the resolver's two
# callers. A name rather than a callable, so a CLI cannot hand the resolver a strategy of its
# own and `rung` cannot be talked into running something.
RUNG_ONE = {"run": run_specs, "name": name_specs}


def resolve(measures, repo, no_measure=False, timeout=DEFAULT_TIMEOUT, take="run"):
    """What goes in §4 — ONE ordering of the rungs, two ways to answer rung 1.

    `take` is that way: "run" execs every declared measure through `run_specs` (that is
    `ladder`, what the pen calls before it writes a byte), "name" checks each spec and runs
    NOTHING (that is `rung`, what a preview calls). Anything else raises — a strategy nobody
    meant defaulting to "run" is a preview that execs.

    `measures` is the caller's declaration, a list of `label::command` specs (a bare string
    is one declaration, not a bag of characters); `repo` is where they run and where their
    pointers resolve. The answer names the RUNG so a caller can print what it decided, says
    whether rung 1 was RUN (`ran`), carries the records it ran or the commands it would have
    run (`records` / `would`, never both), and keeps `reasons` for what the caller has to
    print.

    It does not raise for a repo with no gate: rung 3 IS the answer, and the caller decides
    whether an empty §4 is a refusal (the pen) or a waiver (`ask`, which records it).
    """
    rung_one = RUNG_ONE.get(take)
    if rung_one is None:
        raise ValueError(f"unknown rung-1 strategy {take!r} "
                         f"(one of: {', '.join(sorted(RUNG_ONE))})")
    if isinstance(measures, (str, bytes)):
        # One declaration typed as a bare string is ONE spec, not a bag of characters.
        measures = [measures]
    # A blank spec is NOT filtered out. It is a spec the caller declared, and `split_measure`
    # and `precheck` answer it with a reason ("a measure command is empty"); a resolver that
    # dropped it would leave the caller holding a declaration that produced nothing, in a
    # record that says nothing about it — the quiet under-report §4 exists to prevent.
    specs = list(measures or [])
    if specs:
        items, reasons = rung_one(specs, repo, timeout)
        ran = take == "run"
        # `records` and `would` are exclusive by construction, and `lines` is the pen's: a
        # preview holds no readings, so it holds no lines, and a caller that pastes the empty
        # list gets an empty §4 rather than a fabricated one.
        records = items if ran else []
        return {"rung": "declared", "ran": ran, "records": records,
                "would": [] if ran else items, "reasons": reasons,
                "inherited": None, "gate_command": None, "looked": [],
                "lines": [one["line"] for one in records]}

    gate, command, looked = discover_gate(repo)
    if gate:
        # Nothing runs on this rung for either caller — rung 2 records where the gate lives —
        # so the preview's answer is the writer's answer, byte for byte.
        return {"rung": "inherited", "ran": False, "records": [], "would": [],
                "reasons": [], "inherited": gate, "gate_command": command,
                "looked": looked, "lines": [inherited_line(gate)]}

    if no_measure:
        return {"rung": "waived", "ran": False, "records": [], "would": [],
                "reasons": [], "inherited": None, "gate_command": None,
                "looked": looked, "lines": []}

    return {"rung": "none", "ran": False, "records": [], "would": [],
            "inherited": None, "gate_command": None, "looked": looked, "lines": [],
            "reasons": [
                "nothing was declared and the repo declares no gate, so §4 would be EMPTY "
                "and handoff.py refuses an empty section — " + "; ".join(looked),
                "answer it one of three ways: declare the reading "
                "(--measure \"label::command\", repeatable — it runs and is stamped into "
                "§4); let the repo declare it (`.gate`, or `scripts.test` in "
                "`package.json` — §4 then stamps `inherited: <path>`, and the file's "
                "existence is what the send checks); or say the emptiness is meant "
                "(--no-measure), which waives the SEND and not this write: the pen writes "
                "nothing the linter refuses"]}


def ladder(measures, repo, no_measure=False, timeout=DEFAULT_TIMEOUT):
    """What goes in §4. -> the answer, and the only exec in it is rung 1's.

    The resolver the PEN calls: it takes the declared measurements for real, because it is
    called in the moment a gate can still be run — before the swap, while the main engine is
    still resident. `rung` is the same resolver with rung 1 answered by name; the two verbs
    cannot hold different opinions about one §4 because there is one ordering here.
    """
    return resolve(measures, repo, no_measure=no_measure, timeout=timeout, take="run")


def rung(measures, repo, no_measure=False):
    """Which rung §4 WOULD take. Runs nothing — not one command, not one gate file.

    The resolver the PREVIEW calls. A preview that execs is not a preview: rung 1 is
    somebody's four-minute `npm test`, run in a directory they may not have chosen, on the
    way to a question that was only "what would go in §4". So this walks the same three rungs
    and, for rung 1, checks each spec (`precheck`) and names it.

    It therefore cannot report what §4 would CONTAIN — a §4 line is a reading with a stamp,
    and a stamp is the time a command finished — so `lines` is empty and `would` carries the
    label and the command and nothing else. Anyone who wants the lines runs `ladder`.

    No `timeout`: nothing runs, so there is nothing to bound. A caller that passes one is
    asking a question this function does not have.
    """
    return resolve(measures, repo, no_measure=no_measure, take="name")


# What §4's ABSENCE looks like to the frozen linter, in the linter's own words. The set is
# CLOSED and it is two things: an empty §4 refuses on the section, and a handoff with
# nothing measured has no `gate:` to derive, so it refuses on the key too. `gate: is empty`
# is the same fault written the other way (a §0 typed by hand that carries the key with no
# value). Anything else is a DIFFERENT fault, and a waiver that swallowed it would send a
# broken brief to a leg with the engine already stopped.
#
# The three are NOT equal, and the third field says which one is the CORE: §4 being empty
# is what `--no-measure` says is meant, and the `gate:` reasons are consequences of the same
# nothing. A waiver keyed on the consequences alone is a waiver of "the front matter is
# thin", and a hand-typed §4 that never got a `gate:` — the exact artifact the section rule
# exists to catch — would be waved through the boundary on the strength of a flag about
# something else.
EMPTINESS = (
    ("§4 is empty", re.compile(r"^§4 STATE \(line \d+\) is empty\b"), True),
    # No `\b` after the colon, and that is the whole pattern's story: `:` and the space that
    # follows it are both non-word characters, so a boundary assertion there matches nothing
    # and the reason the waiver exists for stops being recognised — which reads, to whoever
    # is at the boundary, as "the waiver did not work".
    ("no gate declared", re.compile(r"^front matter has no gate:"), False),
    ("the gate key is empty", re.compile(r"^front matter gate: is empty\b"), False),
)


def emptiness(reasons):
    """Split a checker's reasons into the emptiness a waiver means and everything else.

    -> (only_emptiness, waived, other, core). `only_emptiness` is true when the CORE reason
    — §4 itself refusing for being empty — is in the list and nothing else refused. An EMPTY
    list is not waived either: a refusal with no reasons means the checker never answered,
    and that is a crash to read rather than an emptiness to wave through.

    `core` is returned because the CLI has to tell the two failures apart: "§4 is not what
    refuses this handoff" and "§4 refuses this handoff, and so does something else" want
    different advice.

    These are the CHECKER's own reasons, read off `handoff.py check`'s stderr at the
    boundary — not the pen's relocated ones. Each pattern anchors on the words that name
    the FAULT, which are the same words in either numbering.
    """
    waived, other, core = [], [], False
    for reason in reasons:
        one = reason.strip()
        if not one:
            continue
        named = next((entry for entry in EMPTINESS if entry[1].match(one)), None)
        if named:
            waived.append(one)
            core = core or named[2]
        else:
            other.append(one)
    return (core and not other), waived, other, core


def print_would(would):
    """The preview's list of declared commands, in the ONE format both preview paths print.

    The entries are `name_specs`' dicts — label and command, nothing else, because a preview
    has no reading to show. The command goes through `quote` for the reason the record quotes
    it: it is the caller's text, and a terminal is not the place to discover that it contained
    a control character.
    """
    for one in would:
        label = f" [{one['label']}]" if one["label"] else ""
        print(f"  would run{label}: `{quote(one['command'])}`")


def report(answer, as_json=False):
    """The resolver's answer in the voice a caller reads in a terminal. -> exit code.

    ONE printer for `ladder` and `rung`, because the rungs are one decision and two printers
    is two opinions about one answer. They differ in exactly one place: rung 1, where the
    writer prints the readings it took and the preview prints the commands it did NOT run.

    The rung is printed before the reasons because the rung is the decision and the reasons
    only exist to explain the one rung that has no answer. Exit 1 means "§4 has nothing to
    hold", which is the same fact whether the rung is `none` or a declared measure that
    refused (or, in a preview, WOULD refuse) to run — and the reasons say which.
    """
    if as_json:
        print(json.dumps(answer, ensure_ascii=False))
        return 1 if (answer["rung"] == "none" or answer["reasons"]) else 0

    which = answer["rung"]
    if which == "declared":
        if answer["ran"]:
            print(f"rung: declared — {len(answer['records'])} measure(s) in §4")
            for one in answer["lines"]:
                print(f"  {one}")
        else:
            # The preview's voice: the commands, and the words that say no reading exists.
            # NOT the §4 lines — there are none, and a stamped line printed here would be the
            # fiction `rung`'s docstring is about.
            print(f"rung: declared — {len(answer['would'])} measure(s) WOULD run; a preview "
                  "names them and runs nothing")
            print_would(answer["would"])
    elif which == "inherited":
        print(f"rung: inherited — §4 will carry `{inherited_line(answer['inherited'])}`")
        print(f"  the gate lives in {answer['inherited']}, which names "
              f"{answer['gate_command']!r} — rung 2 records the file, it does not run it")
    elif which == "waived":
        print("rung: waived — §4 is empty on purpose (--no-measure). The waiver is the "
              "send's (request.no_measure); the pen still writes nothing the linter refuses")
    else:
        print("rung: none — nothing to put in §4")
    for reason in answer["reasons"]:
        print(reason, file=sys.stderr)
    return 1 if (which == "none" or answer["reasons"]) else 0


def waived_report(text):
    """Answer the boundary's question: is this refusal ONLY the emptiness meant?

    The reasons come off `handoff.py check`'s stderr, one per line, exactly as the checker
    printed them. Exit 0 says every one of them was the emptiness the waiver meant; exit 1
    says otherwise and names what did not match, because the advice a reader needs is the
    OTHER fault, not the emptiness they already knew about.
    """
    only, waived, other, core = emptiness(text.splitlines())
    if only:
        print("waived: " + " | ".join(waived))
        return 0
    if not waived and not other:
        print("not waived: the refusal came with no reasons at all, so the checker never "
              "answered — an empty §4 refuses twice (§4 is empty, and no gate:), and an "
              "empty list is a crash to read, not an emptiness to waive", file=sys.stderr)
        return 1
    if not core:
        # The waiver is about §4, and §4 is not refusing. A handoff whose §4 was filled in
        # by SOMEONE ELSE and whose §0 is thin is the artifact the section rules exist to
        # catch, and it must not be waved through on the strength of a flag that says
        # nothing was measured.
        print(f"not waived: §4 is not what refuses this handoff, so --no-measure does not "
              f"apply — {' | '.join(waived or other)}", file=sys.stderr)
        return 1
    print(f"not waived: {' | '.join(other)}", file=sys.stderr)
    if waived:
        print(f"  the emptiness in that list is waived on its own; what refuses the "
              f"handoff is {len(other)} other reason(s), and --no-measure does not reach "
              "them", file=sys.stderr)
    return 1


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


def _ladder_args(parser, ran):
    """The arguments `ladder` and `rung` share, declared ONCE.

    `ran` says whether this verb executes rung 1, and it changes exactly one thing on the
    surface: only the verb that runs gets a `--timeout`, because a preview has no command
    left to time. Two argument blocks would be two places to add a flag and forget the other.
    """
    parser.add_argument("--repo", default=None,
                        help="where the gate file is looked for, where the declared measures "
                             + ("run" if ran else "WOULD run")
                             + ", and where their pointers resolve (default: here)")
    parser.add_argument("--measure", action="append", default=None,
                        metavar="LABEL::COMMAND",
                        help="a declared measurement; repeatable — rung 1, and it wins, so "
                             "the rung printed is the answer even when --no-measure is also "
                             "on the line")
    parser.add_argument("--no-measure", action="store_true",
                        help="say the emptiness is meant (rung 3, the waiver)")
    if ran:
        parser.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)
    parser.add_argument("--json", action="store_true", help="print the whole answer")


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
    lad = sub.add_parser("ladder", help="answer 'what goes in §4': declared, inherited, "
                                        "waived")
    _ladder_args(lad, ran=True)
    run_ = sub.add_parser("rung", help="the rung a PREVIEW would take: the same answer, "
                                       "and nothing is executed")
    _ladder_args(run_, ran=False)
    wv = sub.add_parser("waived", help="are these refusal reasons ONLY the emptiness a "
                                       "--no-measure waiver means?")
    wv.add_argument("file", nargs="?", default="-",
                    help="the checker's stderr: FILE, or - for stdin (default)")
    sub.add_parser("example", help="print the §4 lines the runner is told to match")

    args = parser.parse_args(argv)
    if args.cmd == "example":
        return example()

    if args.cmd == "waived":
        try:
            if args.file == "-":
                text = sys.stdin.read()
            else:
                with open(os.path.expanduser(args.file), encoding="utf-8",
                          errors="replace") as handle:
                    text = handle.read()
        except OSError as exc:
            print(f"measure.py: cannot read the reasons ({args.file}): {exc.strerror}",
                  file=sys.stderr)
            return 2
        return waived_report(text)

    if args.cmd in ("ladder", "rung"):
        # ONE dispatch for the two verbs: the rungs are one decision, and a second block is
        # a second place to get the argument checks wrong. `rung` has no --timeout because
        # nothing runs, hence the getattr rather than a second copy of this branch.
        timeout = getattr(args, "timeout", DEFAULT_TIMEOUT)
        # A non-positive timeout is a bad CALL, and rung 1 is the only place it could bite:
        # `run_measure` turns it into a per-measure reason, which would read as "the gate
        # refused to run" when the caller typed `--timeout 0`.
        if not timeout or timeout <= 0:
            print(f"measure.py: --timeout wants a positive number of seconds, got "
                  f"{timeout}", file=sys.stderr)
            return 2
        repo = os.path.abspath(os.path.expanduser(args.repo)) if args.repo else os.getcwd()
        # The SPECS are answered before the GROUND, and the order is the caller's contract: a
        # bad spec is a verdict about a measure (exit 1) while a missing --repo is about the
        # ground (exit 2), and `pibar ask` refuses its request only on the first. Answer 2 for
        # a folded or empty spec and the caller records a spec the record cannot hold. The
        # check IS the preview strategy — it reads no repo, runs nothing, and is the same code
        # rung 1 is answered with, so there is no second rule that could disagree with it. With
        # a readable repo the report below already carries these reasons and exits 1; this
        # branch exists only for the case where the ground would have hidden them.
        would, bad = name_specs(args.measure or [])
        if bad and not os.path.isdir(repo):
            for reason in bad:
                print(reason, file=sys.stderr)
            # The good specs still get their line: one good spec beside one bad one is not
            # answered as though nothing was declared, and it is printed in the same format the
            # normal preview prints so the two answers cannot look like two different tools.
            # The wording says WHICH specs were refused and why no higher rung is claimed: the
            # repo was never read.
            print("rung: declared — a declared spec was refused before the repo was read, and "
                  "nothing ran")
            print_would(would)
            return 1
        if not os.path.isdir(repo):
            print(f"measure.py: --repo {repo} is not a directory — the gate file is looked "
                  "for there and the declared measures run there", file=sys.stderr)
            return 2
        try:
            if args.cmd == "rung":
                answer = rung(args.measure, repo, no_measure=args.no_measure)
            else:
                answer = ladder(args.measure, repo, no_measure=args.no_measure,
                                timeout=timeout)
        except Refused as exc:
            # rung 1 ran into the engine guard. The resolver itself never execs an engine
            # verb; this is a declared measure, and `run_specs`/`name_specs` normally turn it
            # into a reason — reaching here means the guard fired outside a measure, which is
            # a refusal to report, not a crash.
            print(str(exc), file=sys.stderr)
            return 1
        except CannotRun as exc:
            print(f"cannot measure: {exc}", file=sys.stderr)
            return 2
        except Exception as exc:               # noqa: BLE001 — a crash is not an answer
            print(f"measure.py: internal error, nothing was decided: "
                  f"{type(exc).__name__}: {exc}", file=sys.stderr)
            return 3
        return report(answer, args.json)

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
