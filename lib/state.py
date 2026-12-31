#!/usr/bin/env python3
"""State for pibar — one writer per byte.

A request is THREE things on disk, and no two of them are written by the same
process. Nothing here locks, because nothing here is read-modify-written.

  <id>.json             the BASE. Written once, by `new`, from `ask`, and never
                        rewritten: what the request was when it was asked (id, role,
                        repo, parent, ports, the PATH the job gets).

  <id>.facts/*.ndjson   the FACTS. One append-only log per writer — `run.ndjson`,
                        `guard.ndjson`, `exit.ndjson` — plus `phase.ndjson`, the one
                        log two writers share because its ORDER is the answer. A fact
                        is one small `O_APPEND` line: the kernel picks the offset
                        inside the append, so two writers cannot land on the same
                        offset and cannot lose each other's line. There is no field
                        two of them write, so there is nothing to serialize.

  <id>.lease            the LEASE. The one thing two processes genuinely fight over,
                        so it is the one thing never edited in place: taken by atomic
                        create (`O_EXCL`), handed over by a rename tiebreak (§ lease_cas).

Everything else is a READ. `view` merges the three into the record shape every caller
already expects, and `get` / `snapshot` / `pids` / `stale` answer off that merge, so no
caller learned a new path. A record written by an older pibar — one file, everything in
it — merges the same way: the base IS the whole view when there are no facts beside it.

Why not one file plus a lock: `lock_write` (an flock held across the whole
read-modify-write) made the OLD layout safe and left the bug in place. Every command
still loaded the record, edited one field, and wrote the whole thing back, so any field
two parties mean differently is still possible — and one was: a set stored as a scalar.
A lock cannot tell a lost update from an intended overwrite; a partition
does not have to, because the second writer has no byte to write. The ownership table
below is the enforcement: a new field must name its owner before any writer can touch
it, and `--as` says who is writing.

Usage (a write names its writer with `--as run|guard|exit`, and with `--pid` the process
that owns the swap — the shell's `$$`, because this python is only its child):
  state.py new     FILE key=value [...]     create the base (O_EXCL: refuses an existing file)
  state.py set     FILE key=value [...] --as W   append facts (refuses a field W does not own)
  state.py phase   FILE PHASE --as W        append one phase transition
  state.py attempt FILE --as exit           spend one restore attempt, print how many are spent
  state.py lease   FILE HOLDER TTL [--force]  take the lease (refuses a live one)
  state.py renew   FILE HOLDER TTL          bump it, exit 3 if it is not yours
  state.py release FILE HOLDER [--pid P]    empty it, exit 3 if a live other holds it
  state.py unattended FILE HOLDER SECONDS   declare the longest step that cannot renew
Reads (no writer, no lock, no wait):
  state.py get     FILE key[.sub] [default] one value off the merged view
  state.py gets    FILE KEY [KEY ...]      several values, ONE startup, one \x1f-line
  state.py view    FILE                     the whole merged record, as JSON
  state.py snapshot FILE                     phase, holder, expires, unattended_max_s, terminal, now_us
  state.py pids    FILE                     every pid the request names, one per line
  state.py stale   FILE                     exit 0 unless the phase is terminal
  state.py find-session-record DIR --session SID
                         the request id whose RUN facts stamped sd.session_id=SID
                         (newest wins — a chained leg re-stamps the same id); exit 1
                         with nothing on stdout when no record carries it
  state.py last-chain-candidate DIR --role R --repo DIR --ed-provider P --ed-model M
                         the newest record for this role/repo/ED pair that stamped an
                         sd.session_id whose session file still exists, as
                         `<request-id>\t<session-id>`; exit 1 with nothing on stdout
                         when no record matches — the unchained-ask warn's lookup

Values are coerced to int or float when their OWN TEXT round-trips (`3600` yes; `007`, `1e5`,
`true` no, because they print back as something else), so a phase timestamp stays a number in
JSON and not a string a later reader divides, and no value is stored as a different word than
the one that was typed.
"""

import hashlib
import json
import math
import os
import sys
import tempfile
import time

PHASES = ["idle", "requested", "em_stopped", "ed_loading", "ed_ready", "running",
          "ed_stopped", "em_starting", "done", "failed", "abandoned"]
TERMINAL = {"done", "failed", "abandoned"}
HISTORY_MAX = 50
# One fact is one `write()` and the atomicity argument is about a SMALL one, so the
# size is a rule and not an observation: nothing long goes in a fact line. A value
# this big belongs in the base record (written once) or in the log file, never here.
FACT_MAX = 4096

# WHO WRITES WHAT, enforced by `set`/`phase`. A trailing "." means the whole subtree, and
# an EXACT name beats a subtree: `result.exit` stays the exit rule's inside `run`'s
# `result.`. `ask` owns the base and writes it once at `new`, so it owns nothing here.
#
# The per-leg triple the record carries (`engine.em.provider/host/port/model`, and the
# same four under `engine.ed.`) is the case that table cannot express: `run` owns the
# `engine.ed.` subtree and `exit` owns `engine.em.model`, so a writer CAN move a leg's
# declared provider, host or port, and nothing here would stop it. What each field MEANS is
# the rule instead: provider/host/port are what the declaration said at the moment of the ask
# and no verb after it re-reads the file, and the two fields that come off the engine are
# `engine.ed.model` (+ `engine.ed.resolved_from`) and `engine.em.model`. A writer that moved
# a triple would be rewriting what was ASKED into what was served, which is the fiction the
# split exists to prevent.
#
# This table is the whole of one-writer-per-byte: the layout makes a shared field
# impossible to write
# by accident, and a field that genuinely needs a second owner is a design change you
# have to make HERE, where the second owner is visible, instead of in a shell script at
# 2 a.m. with a swap in flight. `pids`, `history`, `phase`, `result.attempts` and
# `lease.*` are DERIVED (from the logs and the lease file) and no writer owns them.
WRITERS = {
    # `result.` is run's because the delegate writes the FILE and `run` writes the
    # RECORD. `finish` holds no pen here: a fourth writer that stamps its own verdict
    # column is the partition reopened by whoever is easiest to trust at 2 a.m.
    "run": ("run.", "sd.", "log", "engine.ed.", "result.",
            "timing.em_stop_s", "timing.ram_settle_s", "timing.ed_ready_s",
            "timing.ed_stop_s", "timing.delegate_wall_s", "timing.em_settle_s"),
    "guard": ("guard.",),
    "exit": ("result.exit", "engine.em.model", "timing.em_ready_s", "parent.resume_typed"),
    # The pen (`pibar handoff` in writer mode) and `pibar ask`, which composes a handoff on
    # the SAME write path. A handoff RECEIPT is a record of its own, not a
    # field on a request: the file it names already holds the role, the scope, the parent
    # session and every measurement, so the receipt carries the four things the file cannot
    # say about itself — where it is, how many bytes, what the linter answered, and the
    # newest stamp §4 carries. Which verb wrote one is not this writer's business; that a
    # receipt is a SEPARATE record from the request is: one pen name for one kind of record,
    # and no verb stamps the send and the write into one file — that is the fiction this
    # entry exists to keep shut. `ask`'s own request base goes out through `state.py new`,
    # which is
    # `ask`'s by construction and never passes `check_write`, so no new entry is needed here.
    "handoff": ("handoff.",),
}
# Who may move the phase to where. The machine is `run`'s; a terminal phase is earned
# only by the exit rule, whoever invokes it (run, guard, doctor, restore all do).
PHASE_WRITER = {p: "run" for p in ("em_stopped", "ed_loading", "ed_ready", "running",
                                   "ed_stopped", "em_starting")}
PHASE_WRITER.update({p: "exit" for p in TERMINAL})

DERIVED = ("pids", "history", "phase", "phase_at", "result.attempts", "lease")


def die(msg, code=2):
    print(f"state.py: {msg}", file=sys.stderr)
    raise SystemExit(code)


def take_flag(argv, name):
    """Pop `--name VALUE` out of argv and return the value (None if absent)."""
    if name in argv:
        i = argv.index(name)
        if i + 1 >= len(argv):
            die(f"{name} needs a value")
        argv.pop(i)
        return argv.pop(i)
    return None


def stem(path):
    return path[:-5] if path.endswith(".json") else path


def lease_file(path):
    return stem(path) + ".lease"


def facts_dir(path):
    return stem(path) + ".facts"


def coerce(raw):
    """A value as the record stores it: a number ONLY when its own text says so.

    Coercion exists so a phase timestamp stays a number in JSON and not a string a later
    reader divides. The cost of coercing whatever parses is that a TEXTUAL value which
    happens to parse comes back changed: a measure declared as `true` was stored as the JSON
    boolean and read back as `True` (Python's text for it), so a later verb would run a
    command nobody declared. A record that re-writes what the caller typed is the defect
    class §4 exists to prevent, and it is silent because both sides print something.

    So the rule is a round trip: coerce only when the value's own text is what a reader
    prints back. `3600` -> 3600 -> "3600" stays a number; `007`, `1e5`, `+5`, `١٢٣` parse but
    do not print back as themselves, so they stay the text that was typed. A boolean is never
    what a caller typed — the words are `true`/`false` and Python's text for them is
    `True`/`False` — so no bool survives its own round trip, and that branch is gone rather
    than kept dead.
    """
    for cast in (int, float):
        try:
            value = cast(raw)
        except ValueError:
            continue
        # `inf`, `-inf`, `nan` and `Infinity` ARE floats in Python and print back as their own
        # text, so the round trip alone would let them through — and JSON has no token for
        # them: `json.dump` writes `Infinity`, which no reader parses, and the WHOLE record
        # stops being readable, not just the field. A value the record cannot be read with is
        # not a number for the record's purposes.
        if isinstance(value, float) and not math.isfinite(value):
            return raw
        # `str(value) == raw` is the whole rule, and it is compared against the RAW text
        # because that is what `get` prints back for a string: compare against a stripped or
        # normalised copy and " 5 " would be stored as 5 and read back as "5".
        return value if str(value) == raw else raw
    return raw


def dig(node, keys, create=False):
    """Walk dotted keys. With create, missing containers become dicts."""
    for key in keys:
        if key not in node or not isinstance(node[key], dict):
            if not create:
                return None, None
            node[key] = {}
        node = node[key]
    return node, None


def set_dotted(state, dotted, value):
    keys = dotted.split(".")
    parent, _ = dig(state, keys[:-1], create=True)
    if parent is None:
        die(f"cannot set {dotted}: a parent is not an object")
    parent[keys[-1]] = value


def parse_assignments(argv):
    for arg in argv:
        if "=" not in arg:
            die(f"expected key=value, got {arg!r}")
        key, _, value = arg.partition("=")
        if not key:
            die(f"empty key in {arg!r}")
        yield key, value


# ------------------------------------------------------------------- the base

def load_base(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        die(f"no state file {path}")
    except ValueError as exc:
        die(f"cannot parse {path}: {exc}")


def create_base(path, state):
    """Create the record by compare-and-create — `O_EXCL` IS the atomicity.

    Request ids are per-second, so two `ask` runs in the same second both see "no file",
    and the later writer used to replace the first request's record with its own: a swap
    in flight whose record belongs to someone else. The old code fixed that with the
    writer lock held across the check; this needs no lock, because create-exclusive and
    the check are the same syscall.
    """
    os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        die(f"refusing to overwrite an existing state file {path}")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(state, fh, indent=2)
        fh.write("\n")


# --------------------------------------------------------------------- facts

def append_fact(path, writer, fact, pid=None):
    """One small O_APPEND line in THIS writer's log, in one write().

    `O_APPEND` means the offset is chosen by the kernel inside the append, so two
    processes appending cannot be handed the same offset, and a single small write() is
    not interleaved with another's. That is the whole reason a fact needs no lock — and
    the reason the line stays small (FACT_MAX) and the value it carries stays short: a
    fact is a stamp, not a payload.

    Every fact stamps its writer's pid whether the writer wanted to or not. The old pid
    list was one a second writer could overwrite; a pid that cannot be left out and
    cannot be stamped over is the same fact with the failure mode removed, and `pids`
    reads it back off the logs.

    `--pid` says WHOSE pid, because the process that matters is usually not this one:
    `pibar` is a shell script and the thing a prune must not kill is ITS pid, while this
    python is a child that exits a millisecond later. The wrapper in `bin/pibar` passes
    `$$`, so the stamp is still not a thing a command can forget.
    """
    fact = {"at": int(time.time()), "pid": int(pid if pid else os.getpid()), **fact}
    line = json.dumps(fact, separators=(",", ":"), sort_keys=True) + "\n"
    if len(line.encode("utf-8")) > FACT_MAX:
        die(f"a fact is {len(line)} bytes; the cap is {FACT_MAX} — a small O_APPEND write "
            f"is the atomicity, a long one is not")
    directory = facts_dir(path)
    os.makedirs(directory, exist_ok=True)
    fd = os.open(os.path.join(directory, f"{writer}.ndjson"),
                 os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(line)


def read_facts(path):
    """Every fact, grouped by log, each log in the order it was written.

    Cross-log ORDER is not reconstructed and is not needed: two logs never write the
    same field, so the only thing their interleaving could change is nothing. The one
    log whose order IS the answer — `phase.ndjson`, written by `run` and by `exit` — is
    a single file, where O_APPEND supplies the order.
    """
    directory = facts_dir(path)
    try:
        names = sorted(os.listdir(directory))
    except FileNotFoundError:
        return {}
    out = {}
    for name in names:
        if not name.endswith(".ndjson"):
            continue
        lines = []
        try:
            with open(os.path.join(directory, name), encoding="utf-8") as fh:
                raw = fh.readlines()
        except OSError:
            continue
        for line in raw:
            line = line.strip()
            if not line:
                continue
            try:
                lines.append(json.loads(line))
            except ValueError:
                # A torn line would be a fact nobody can read. Say so on stderr and
                # keep going: a reader that dies leaves `doctor` unable to answer.
                print(f"state.py: unreadable fact in {name}: {line[:80]!r}", file=sys.stderr)
        if lines:
            out[name[: -len(".ndjson")]] = lines
    return out


# --------------------------------------------------------------------- lease

def lease_load(path, base):
    """(the lease as it reads now, the raw bytes that say so).

    Raw bytes are the token a takeover is voted on, so `None` means "there is no lease
    file" — which is also the legacy shape, where the lease lives in the base record and
    the first write to it creates the file that shadows it.
    """
    p = lease_file(path)
    try:
        with open(p, "rb") as fh:
            raw = fh.read()
    except FileNotFoundError:
        return dict(base.get("lease") or {}), None
    try:
        return json.loads(raw), raw
    except ValueError as exc:
        die(f"cannot parse {p}: {exc}")


def lease_cas(path, expect, new):
    """Put `new` in the lease file iff it still holds `expect`. True on success.

    `expect` is the raw bytes from `lease_load`, or None for "the file does not exist".

    Two operations, and the second is the interesting one:

      * create — `link(tmp, lease)` fails `EEXIST` if anyone got there first, so an
        absent lease is claimed by exactly one taker. That is the atomic create.
      * takeover — a rename is atomic but NOT exclusive, so two takers would both
        "win" and both believe they hold the engine. The tiebreak is a vote: each taker
        links its candidate to a slot named for the lease it is taking over
        (`<lease>.vote.<sha1 of those bytes>`), and `link` is exclusive, so exactly one
        link succeeds per observed lease. The winner re-checks the bytes it voted on and
        renames its slot over the lease; every loser sees `EEXIST`, learns the round is
        gone, and refuses.

    WHO MAY DELETE A SLOT: its creator, and nobody else. A loser that unlinks the slot it
    collided with deletes the WINNER's in-flight round as well — the winner's rename then
    finds no slot and both takers lose a round that had exactly one winner (found in review). So a loser leaves the slot standing and only its own
    candidate file goes away.

    The case that has to be handled instead of deleted is the taker that CRASHED between
    the link and the rename: its slot is named for the bytes the lease still holds, so
    every later round collides with it forever, and a force-take does not retry — a wedge
    here is a box left unserved with no observer left to bring the engine back.
    `slot_abandoned` names such a slot, and a corpse is CLAIMED by renaming it to a unique
    name before the link is retried. Not unlinked: two takers that both `unlink` then
    `link` can each delete the other's fresh slot, and a round with two winners is the
    exact thing this function exists to make impossible. A rename of the same path is
    won by exactly one of them, and the loser's retry then collides with a slot that is
    real and refuses.

    A slot for a SUPERSEDED lease can never be collided with again (nobody observes the
    same bytes twice), so one left behind is inert litter in a directory nothing globs.
    """
    p = lease_file(path)
    directory = os.path.dirname(os.path.abspath(p)) or "."
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=f".{os.path.basename(p)}.cand-",
                               suffix=".tmp")
    slot = None   # set only once THIS call owns one
    dead = None   # a corpse this call claimed by renaming it out of the way
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(new, fh)
            fh.write("\n")
        if expect is None:
            try:
                os.link(tmp, p)
            except FileExistsError:
                return False
            return True
        slot_name = f"{p}.vote.{hashlib.sha1(expect).hexdigest()[:16]}"
        for _ in (1, 2, 3):
            try:
                os.link(tmp, slot_name)
                slot = slot_name          # from here it is mine to clean up
                break
            except FileExistsError:
                # Somebody else holds this round. Leave their slot standing (deleting it
                # would delete their win) and take the round only if it is a corpse.
                if not slot_abandoned(slot_name):
                    return False
                corpse = f"{slot_name}.dead.{os.getpid()}"
                try:
                    os.rename(slot_name, corpse)   # claim it: one renamer wins
                except FileNotFoundError:
                    continue                        # someone else claimed it; retry link
                except OSError:
                    return False
                if dead:                            # we own the last one too; do not pile up
                    try:
                        os.unlink(dead)
                    except OSError:
                        pass
                dead = corpse                       # the name is free now: link again
        else:
            return False
        try:
            with open(p, "rb") as fh:
                if fh.read() != expect:
                    return False
            os.rename(slot, p)
        except FileNotFoundError:
            # The lease vanished: the bytes this taker voted on are gone and its candidate
            # does not go in. Its own slot is unlinked by the finally below.
            return False
        slot = None  # renamed into place: there is nothing left to clean up
        return True
    finally:
        # `tmp` is always this call's; `slot` only when this call linked it and did not
        # rename it away. A slot this call merely collided with is never touched.
        for leftover in (tmp, slot, dead):
            if leftover:
                try:
                    os.unlink(leftover)
                except OSError:
                    pass


# A takeover round is two syscalls: link, re-read, rename. Anything older than this is not
# a round in flight, it is a corpse whose taker died — or was descheduled so hard that it
# does not matter any more, because the other taker has already won.
SLOT_MAX_AGE_S = 60


def slot_abandoned(slot):
    """Is the round this slot holds one nobody will finish?

    Two tests, and the second one is the one that cannot be dropped.

    * The slot's content is the candidate lease, and a candidate's holder is `guard/123` —
      the taker's own pid, the same one `run.pid` and `guard.pid` carry. If that process is
      gone, whoever linked this slot died between the link and the rename.
    * Its age. A pid is RECYCLED, and a recycled pid makes a corpse look like a live
      round: the slot is never reaped, every later takeover collides with it, and a
      force-take does not retry — so the guard, `doctor --fix` and an operator's
      `pibar restore` are all refused on the same slot and the box stays unserved. Age
      bounds that to `SLOT_MAX_AGE_S` instead of to forever, and the cost of being wrong
      is one refused takeover round.

    A slot that cannot be read or parsed names no process, so it is abandoned — and so is
    a release candidate whose holder field is already empty, which is the one case where
    this rule is a deliberate choice rather than a fallback: waiting the full age for a
    slot nobody can attribute would wedge every takeover for `SLOT_MAX_AGE_S` after a
    crashed RELEASE, and a release is exactly what a guard races when it takes a finished
    request over. The cost lands the other way: a conductor between the link and the
    rename of its own release can lose that release to a concurrent force-take — its
    re-read of the lease bytes fails before the rename, and the lease is left as the taker
    wrote it. Both directions refuse
    loudly; neither puts two processes on the engine.
    """
    try:
        if time.time() - os.stat(slot).st_mtime > SLOT_MAX_AGE_S:
            return True
        with open(slot, "rb") as fh:
            holder = (json.loads(fh.read()) or {}).get("holder") or ""
    except OSError:
        return True
    except ValueError:
        return True
    try:
        os.kill(int(str(holder).rsplit("/", 1)[-1]), 0)
    except (ValueError, ProcessLookupError):
        return True
    except PermissionError:
        return False  # somebody else's live process: that round is alive
    return False


def lease_live(lease):
    return bool(lease.get("holder")) and int(lease.get("expires_at") or 0) > int(time.time())


def cmd_lease(path, base, argv):
    """Take the lease. Refuses one a DIFFERENT live holder is holding, unless --force."""
    if len(argv) < 2:
        die("lease needs HOLDER TTL")
    holder, ttl = argv[0], int(argv[1])
    force = "--force" in argv[2:]
    # A plain take may lose the create to another taker and re-read to find out what
    # happened, so it retries. A FORCE take does not: losing the round means another
    # taker took over the same lease in the same instant, and the second of two guards
    # that both believe they won is exactly the pair of exit rules the lease exists to
    # prevent. It exits 3, and its exit rule sees the lease belongs to someone else and
    # stands down without touching an engine.
    for _ in range(1 if force else 5):
        held, raw = lease_load(path, base)
        if lease_live(held) and held.get("holder") != holder and not force:
            die(f"lease is held by {held['holder']} until {held['expires_at']}", 3)
        now = int(time.time())
        won = lease_cas(path, raw, {
            "holder": holder, "taken_at": now, "expires_at": now + ttl,
            "unattended_max_s": int(held.get("unattended_max_s") or 0),
        })
        if won:
            return 0
        base = load_base(path)
    die("state.py: the lease moved under us; someone else took this round", 3)


def cmd_renew(path, base, argv):
    if len(argv) < 2:
        die("renew needs HOLDER TTL")
    holder, ttl = argv[0], int(argv[1])
    held, raw = lease_load(path, base)
    if held.get("holder") != holder:
        print(f"lease held by {held.get('holder')!r}, not {holder!r}", file=sys.stderr)
        return 3
    new = dict(held)
    new["expires_at"] = int(time.time()) + ttl
    if not lease_cas(path, raw, new):
        print("the lease changed while this renew was in flight", file=sys.stderr)
        return 3
    return 0


def cmd_release(path, base, argv, pid=None):
    """Empty the lease, naming who emptied it. A live OTHER holder refuses it.

    `released_by` is a LIVENESS field, not a signature: the lease is released before the
    process exits, so a record can read terminal with the holder empty over a process
    still inside the label's process group, and this is the only place that process is
    named once the lease is gone. Hence `--pid`: the releaser is the conductor.
    """
    if len(argv) < 1:
        die("release needs HOLDER")
    holder = argv[0]
    held, raw = lease_load(path, base)
    current = held.get("holder") or ""
    if current and current != holder:
        print(f"lease held by {current!r}, not {holder!r}", file=sys.stderr)
        return 3
    if raw is not None and not current:
        return 0
    new = {"holder": "", "taken_at": int(held.get("taken_at") or 0), "expires_at": 0,
           "released_at": int(time.time()),
           "released_by": int(pid) if pid else os.getpid(),
           "unattended_max_s": int(held.get("unattended_max_s") or 0)}
    if not lease_cas(path, raw, new):
        print("the lease changed while this release was in flight", file=sys.stderr)
        return 3
    return 0


def cmd_unattended(path, base, argv):
    """Declare the longest step the holder can be stuck inside without renewing."""
    if len(argv) < 2:
        die("unattended needs HOLDER SECONDS")
    holder, seconds = argv[0], int(argv[1])
    held, raw = lease_load(path, base)
    if held.get("holder") != holder:
        print(f"lease held by {held.get('holder')!r}, not {holder!r}", file=sys.stderr)
        return 3
    new = dict(held)
    new["unattended_max_s"] = seconds
    if not lease_cas(path, raw, new):
        print("the lease changed while this declaration was in flight", file=sys.stderr)
        return 3
    return 0


# ---------------------------------------------------------------- the derived read

def view(path):
    """The record, as merged from base + facts + lease.

    The merge is the ONLY place the layout is known; every reader above it sees one
    dict with the fields it always asked for. A legacy record merges to itself.

    The READ ORDER is load-bearing: the lease is read BEFORE the facts. The exit rule
    commits its terminal phase and only then releases the lease, so a reader that sees an
    empty lease has looked after the release, hence after the phase write, hence at a
    phase that is already terminal — that is the invariant the guard leans on ("no lease
    => terminal"). Read the other way round it could catch "no lease, still running"
    across the two files, which is the straddle `snapshot` exists to remove.
    """
    base = load_base(path)
    rec = json.loads(json.dumps(base))
    # The lease is a file, not a field: whatever the base says about it is what an older
    # pibar wrote, and the file shadows it from the first take.
    lease, _ = lease_load(path, rec)
    history = rec.get("history")
    if not isinstance(history, list):
        history = []
    attempts = int((rec.get("result") or {}).get("attempts") or 0)
    stamped = []

    # A terminal phase is FINAL at the read, and that is not decoration: the check in
    # `phase` is a check-then-append, so two exit rules CAN both commit one — the run
    # finishes a slow EM restore while the guard's deadline (or a `doctor --fix`) takes the
    # lease over and commits its own. The old flock made the second one die; there is no
    # lock now, so the READ decides, and it decides by what a wrong answer costs:
    #
    #   * `done` is the only terminal phase a live observer re-checks — the guard verifies
    #     the port on `done` and stands down on `failed`/`abandoned`.
    #   * so when the two rules disagree, `done` is the claim that gets FALSIFIED rather
    #     than trusted: keep `done` and a box that is actually down gets restored by the
    #     guard's own verify; keep `failed` and the guard walks away from a port nobody
    #     looked at, in whichever order the two facts happened to land.
    #
    # With no `done` among them, the FIRST terminal phase wins (that is what the operator
    # was told first), and every transition is kept in `history` as what that process
    # tried, never as what the request became.
    committed = None
    for name, lines in read_facts(path).items():
        for fact in lines:
            pid = fact.get("pid")
            if pid is not None:
                stamped.append(pid)
            if "phase" in fact:
                history = history + [{"phase": fact["phase"], "at": fact.get("at")}]
                phase = fact["phase"]
                if phase == "done" and committed != "done":
                    committed, rec["phase"], rec["phase_at"] = phase, phase, fact.get("at")
                elif committed is None:
                    rec["phase"], rec["phase_at"] = phase, fact.get("at")
                    if phase in TERMINAL:
                        committed = phase
            if "attempt" in fact:
                attempts += 1
            # A `set` fact lands even after the terminal phase: the guard's post-run
            # verify restores EM on a request that stays `done`, and its model id and
            # timing have to be readable. Only the PHASE is final.
            for key, value in (fact.get("set") or {}).items():
                set_dotted(rec, key, value)

    rec["history"] = history[-HISTORY_MAX:]
    rec.setdefault("result", {})["attempts"] = attempts
    rec["lease"] = lease
    # `pids` is not stored anywhere: it is every process that ever appended a fact, plus
    # what the record itself names. A writer cannot be missing from it, which is what a
    # stored list could never keep.
    pids = rec.get("pids")
    named = pids if isinstance(pids, list) else ([] if pids is None else [pids])
    unique = {}
    for one in named + stamped:
        unique.setdefault(str(one), one)
    rec["pids"] = list(unique.values())
    return rec


def cmd_snapshot(rec):
    """ONE read, one line, fields separated by 0x1f (unit separator, which is not IFS
    whitespace, so empty fields survive a bash `read`). A reader that wants the phase and
    the lease must not ask twice: two calls let a poll straddle the exit rule's writes.
    """
    lease = rec.get("lease") or {}
    # The terminal flag travels with the phase so no reader keeps its own enum of
    # terminal phases: `abandoned` was added later and a hand-written `done | failed)` in
    # bash would have kept a guard polling a finished request.
    # Field 6 is the READ's own clock in integer microseconds: the guard's deadline
    # backstop compares sub-second bounds, and a second clock asked for apart would be
    # a second read — the straddle `snapshot` exists to remove.
    print("\x1f".join([str(rec.get("phase") or ""), str(lease.get("holder") or ""),
                        str(lease.get("expires_at") or 0),
                        str(lease.get("unattended_max_s") or ""),
                        "1" if rec.get("phase") in TERMINAL else "0",
                        str(int(time.time() * 1000000))]))
    return 0


def cmd_pids(rec):
    """WHO MAY STILL BE ALIVE UNDER THIS LABEL — asked here, once, so a new stamp can
    never be forgotten at the one place where a kill decision is made. The lease is
    released BEFORE the process exits, so a record can read terminal with the holder
    empty over a live conductor; `stale` reads the phase only, so the caller has to ask
    for pids and `kill -0` them itself.
    """
    lease = rec.get("lease") or {}
    seen = set()

    def emit(value):
        """One pid per line. A lease holder is `run/123`, so take the last field; anything
        that is not a positive int names no process."""
        text = str(value if value is not None else "").strip().rsplit("/", 1)[-1]
        try:
            pid = int(text)
        except ValueError:
            return
        if pid > 0 and pid not in seen:
            seen.add(pid)
            print(pid)

    named = rec.get("pids")
    if isinstance(named, list):
        for one in named:
            emit(one)
    elif named is not None:
        emit(named)
    # The scalars stay in the read on purpose: a request written by an older pibar names
    # its processes only there, and a prune that forgot them would boot out the label of
    # a guard mid-restore — the exact harm a holder-only read commits.
    emit(lease.get("holder"))
    emit(lease.get("released_by"))
    for section in ("run", "guard"):
        node = rec.get(section)
        if isinstance(node, dict):
            emit(node.get("pid"))
    return 0


# ------------------------------------------------------------------ write rules

def owner_of(key):
    """The writer of `key`, or None. A name ending in "." is a SUBTREE; every other entry
    is ONE field and takes no children — `log` owned as a scalar must not make `log.x`
    writable, because `set_dotted` would replace the scalar with a dict and the reader of
    `log` would get a structure it never asked for.

    The MOST SPECIFIC owner wins: an exact name is a more specific claim than a prefix,
    so `result.exit` belongs to the exit rule inside `run`'s `result.`. A subtree that
    swallowed the fields named beside it would re-partition the record silently, one new
    field at a time.
    """
    best, best_len = None, -1
    for writer, prefixes in WRITERS.items():
        for prefix in prefixes:
            if prefix.endswith("."):
                if key.startswith(prefix) and len(prefix) > best_len:
                    best, best_len = writer, len(prefix)
            elif key == prefix:
                return writer
    return best


def check_write(writer, key):
    """Refuse a write this writer does not own, and any write to a derived field."""
    for field in DERIVED:
        if key == field or key.startswith(field + "."):
            die(f"{key} is derived (from the fact logs and the lease file); it is read, "
                f"never written", 2)
    owner = owner_of(key)
    if owner is None:
        die(f"no writer owns {key}: it is not in WRITERS. A field the record gains has "
            f"to name the ONE process that writes it — that is the partition", 2)
    if owner != writer:
        die(f"{key} belongs to {owner!r}, not {writer!r}: one field, one writer", 2)


def check_writer(writer, cmd):
    if not writer:
        die(f"`{cmd}` writes, so it names its writer: --as {'|'.join(WRITERS)}", 2)
    if writer not in WRITERS:
        die(f"unknown writer {writer!r} (one of: {', '.join(WRITERS)})", 2)
    return writer


# ---------------------------------------------------------------------- main

def main(argv):
    if len(argv) < 3:
        die(__doc__.strip().splitlines()[0])
    cmd, path = argv[1], argv[2]
    rest = list(argv[3:])
    writer = take_flag(rest, "--as")
    # Whose pid a fact carries. The writer is usually a child of the process that owns
    # the swap, and the prune's question is about the parent — see `append_fact`.
    writer_pid = take_flag(rest, "--pid")
    if writer_pid is not None and not writer_pid.isdigit():
        die(f"--pid wants a pid, got {writer_pid!r}")

    if cmd == "new":
        state = {"phase": "idle", "phase_at": int(time.time()), "history": [],
                 "lease": {}, "timing": {}, "log": ""}
        for key, value in parse_assignments(rest):
            set_dotted(state, key, coerce(value))
        create_base(path, state)
        print(path)
        return 0

    if cmd == "set":
        check_writer(writer, cmd)
        pairs = dict(parse_assignments(rest))
        if not pairs:
            die("set needs at least one key=value")
        for key in pairs:
            check_write(writer, key)
        append_fact(path, writer, {"set": {k: coerce(v) for k, v in pairs.items()}},
                    pid=writer_pid)
        return 0

    if cmd == "find-session-record":
        # WHERE the chain id was stamped — the request whose RUN facts carry
        # `sd.session_id=<sid>`. The scan is the run facts and nothing else: the `sd.`
        # subtree is the run writer's, so a stamp can only come from there, and the
        # base never carries it (ask writes no sd.*). A chained leg re-stamps the SAME
        # id, so more than one record can carry it and the NEWEST wins — request ids
        # sort chronologically, and the newest is the live end of the chain. Torn
        # lines are skipped, not fatal: a facts file is an artifact being appended to.
        # Not found is exit 1 with nothing on stdout — the honest absence the guard's
        # refusal reads as (session.py find-session's shape, one directory over).
        sid = take_flag(rest, "--session")
        if not sid:
            die("find-session-record needs --session: the chain id to look for")
        if rest:
            die(f"unexpected argument {rest[0]!r}")
        if not os.path.isdir(path):
            die(f"no state dir at {path}")
        hits = []
        for name in sorted(os.listdir(path)):
            if not name.endswith(".facts"):
                continue
            ndjson = os.path.join(path, name, "run.ndjson")
            if not os.path.isfile(ndjson):
                continue
            try:
                with open(ndjson, encoding="utf-8", errors="replace") as fh:
                    for raw in fh:
                        raw = raw.strip()
                        # The substring gate first: the scan reads a directory of
                        # records, and a sid is a uuid — the cheap check decides
                        # nearly every file before one byte is parsed.
                        if not raw or sid not in raw:
                            continue
                        try:
                            fact = json.loads(raw)
                        except ValueError:
                            continue
                        if (fact.get("set") or {}).get("sd.session_id") == sid:
                            hits.append(name[: -len(".facts")])
                            break
            except OSError:
                continue
        if not hits:
            return 1
        print(sorted(hits)[-1])
        return 0

    if cmd == "last-chain-candidate":
        # The chain an unchained ask is about to abandon: the NEWEST record for the
        # same role, repo and ED pair that stamped an sd.session_id whose session
        # file still exists. A chained leg re-stamps the same id, so the newest
        # matching record is the live end either way. The phase is not asked:
        # chain_guard keys on the file, not on how the leg ended, and a failed leg's
        # session resumes the same way. Standalone records are skipped — their
        # stamps are archaeology (ruling 24) — and a stamp counts only from the
        # run facts, the one provenance chain_guard accepts. Not found is exit 1
        # with nothing on stdout — the honest absence the warn reads as
        # (find-session-record's shape, one question over).
        want_role = take_flag(rest, "--role")
        want_repo = take_flag(rest, "--repo")
        want_ed_provider = take_flag(rest, "--ed-provider")
        want_ed_model = take_flag(rest, "--ed-model")
        if not (want_role and want_repo and want_ed_provider and want_ed_model):
            die("last-chain-candidate needs --role, --repo, --ed-provider and --ed-model")
        if rest:
            die(f"unexpected argument {rest[0]!r}")
        if not os.path.isdir(path):
            die(f"no state dir at {path}")
        for name in sorted((n for n in os.listdir(path) if n.endswith(".json")), reverse=True):
            try:
                rec = view(os.path.join(path, name))
            except (OSError, ValueError):
                continue
            request = rec.get("request") or {}
            ed = (rec.get("engine") or {}).get("ed") or {}
            sd = rec.get("sd") or {}
            if request.get("standalone"):
                # A standalone leg's stamp is archaeology, never a resume target
                # (ruling 24): the shape is one shot and refuses --sd-session.
                continue
            if not (request.get("role") == want_role and request.get("repo") == want_repo
                    and ed.get("provider") == want_ed_provider
                    and ed.get("model") == want_ed_model
                    and sd.get("session_id")
                    and os.path.isfile(sd.get("session_file") or "")):
                continue
            # Provenance: the stamp must come from the RUN facts, the one place
            # find-session-record (chain_guard's lookup) accepts it from. view()
            # merges the base too, so an sd.* planted in a base or another
            # writer's facts would name a chain the guard then refuses.
            run_facts = os.path.join(path, name[:-len(".json")] + ".facts", "run.ndjson")
            stamped = False
            try:
                with open(run_facts, encoding="utf-8", errors="replace") as fh:
                    for raw in fh:
                        if not raw.strip() or sd["session_id"] not in raw:
                            continue
                        try:
                            fact = json.loads(raw)
                        except ValueError:
                            continue  # a torn line names no stamp
                        if (fact.get("set") or {}).get("sd.session_id") == sd["session_id"]:
                            stamped = True
                            break
            except OSError:
                continue
            if not stamped:
                continue
            print(f"{name[:-len('.json')]}\t{sd['session_id']}")
            return 0
        return 1

    if cmd == "phase":
        check_writer(writer, cmd)
        if not rest:
            die("phase needs PHASE")
        phase = rest[0]
        if phase not in PHASES:
            die(f"unknown phase {phase!r} (enum: {', '.join(PHASES)})")
        want = PHASE_WRITER.get(phase)
        if want != writer:
            die(f"phase {phase!r} is written by {want!r}, not {writer!r}", 2)
        current = view(path).get("phase")
        if current in TERMINAL and current != phase:
            die(f"already {current}; refusing to rewrite it as {phase}", 4)
        append_fact(path, "phase", {"phase": phase}, pid=writer_pid)
        return 0

    if cmd == "attempt":
        # The counter IS the restore bound, and the bound is the exit rule's: a `run` or a
        # `guard` that spends an attempt by mistake has silently shortened the number of
        # times the box may be recovered. `--as exit` or nothing.
        if writer != "exit":
            die("`attempt` is the exit rule\'s: --as exit (it spends the restore bound)", 2)
        append_fact(path, writer, {"attempt": 1}, pid=writer_pid)
        print(view(path)["result"]["attempts"])
        return 0

    if cmd in ("lease", "renew", "release", "unattended"):
        base = load_base(path)
        handler = {"lease": cmd_lease, "renew": cmd_renew, "release": cmd_release,
                   "unattended": cmd_unattended}[cmd]
        if handler is cmd_release:
            return handler(path, base, rest, writer_pid)
        return handler(path, base, rest)

    rec = view(path)

    if cmd == "get":
        if not rest:
            die("get needs KEY[.SUB] [DEFAULT]")
        keys = rest[0].split(".")
        node, _ = dig(rec, keys[:-1])
        value = None if node is None else node.get(keys[-1])
        if isinstance(value, (dict, list)):
            print(json.dumps(value))
        elif value is None:
            print(rest[1] if len(rest) > 1 else "")
        else:
            print(value)
        return 0

    if cmd == "gets":
        # The batched read: ONE merged view answers every key the reader has AT THIS
        # MOMENT. It is not a cache — the reader asks, gets, and holds the values in
        # its own locals; nothing here outlives the call. A record has concurrent
        # writers by design (run / guard / exit, lease-arbitrated), so a read that
        # was kept across time would act on stale facts; a read taken in one breath
        # is exactly as fresh as N single `get`s in that same breath, and pays the
        # interpreter startup once instead of N times.
        # One line, fields separated by 0x1f (unit separator, not IFS whitespace, so
        # empty fields survive a bash `read`) — the `snapshot` convention. A value
        # that CONTAINS a 0x1f or a newline is refused, not silently mangled: the
        # record's values are ids, paths and verdict words, and a field that could
        # desynchronize the reader's positional read is a bug to name, not to eat.
        if not rest:
            die("gets needs at least one KEY")
        out = []
        for dotted in rest:
            keys = dotted.split(".")
            node, _ = dig(rec, keys[:-1])
            value = None if node is None else node.get(keys[-1])
            if isinstance(value, (dict, list)):
                text = json.dumps(value)
            elif value is None:
                text = ""
            else:
                text = str(value)
            if "\x1f" in text or "\n" in text:
                die(f"{dotted} contains a separator or newline; `gets` cannot carry it — "
                    f"read it with `get`", 2)
            out.append(text)
        print("\x1f".join(out))
        return 0

    if cmd == "view":
        print(json.dumps(rec, indent=2))
        return 0

    if cmd == "snapshot":
        return cmd_snapshot(rec)

    if cmd == "pids":
        return cmd_pids(rec)

    if cmd == "stale":
        return 0 if rec.get("phase") not in TERMINAL else 1

    die(f"unknown command {cmd!r}")


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
