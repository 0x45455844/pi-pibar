#!/usr/bin/env python3
"""State-file operations for pibar — the conductor's single source of truth.

One file, one swap in flight, ever. A one-shot reads it, advances one phase,
writes it, exits. A crash leaves it stalled and `pibar doctor` reconciles from
it, so every write here is atomic (tmp + rename: a crash mid-write leaves the
previous file readable) and every field is answerable without memory.

Usage:
  state.py new   FILE key=value [key=value ...]   create (dotted keys nest)
  state.py get   FILE key[.sub] [default]         print one value ('' if unset)
  state.py set   FILE [key=value | --add key=value ...]
                                                merge values in; --add marks the ONE
                                                assignment after it (append, no dupes)
  state.py phase FILE PHASE                       set the phase, append history
  state.py lease FILE HOLDER TTL_SECONDS [--force]  take the lease (refuses a live one)
  state.py snapshot FILE   phase, holder, expires, unattended_max_s in ONE read
  state.py pids  FILE      every pid the record names, one per line (list + legacy scalars)
  state.py renew FILE HOLDER TTL_SECONDS          bump it, exit 3 if not yours
  state.py stale FILE                             exit 0 unless phase is terminal

Values are coerced to int/float/true/false when they parse as such, so a phase
timestamp stays a number in JSON and not a string that a later reader divides.

Every command that WRITES takes the writer lock (an flock on a sibling `.lock`
file) and holds it across its whole read-modify-write; readers take no lock, since
`save` renames and a rename is atomic. See `lock_write`.
"""

import fcntl
import json
import os
import sys
import tempfile
import time

PHASES = ["idle", "requested", "em_stopped", "ed_loading", "ed_ready", "running",
          "ed_stopped", "em_starting", "done", "failed", "abandoned"]
TERMINAL = {"done", "failed", "abandoned"}
HISTORY_MAX = 50


def die(msg, code=2):
    print(f"state.py: {msg}", file=sys.stderr)
    raise SystemExit(code)


def load(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        die(f"no state file {path}")
    except ValueError as exc:
        die(f"cannot parse {path}: {exc}")


LOCK_FD = None  # held for the process lifetime; the OS drops it when we exit


def lock_write(path):
    """One writer per record, across the WHOLE read-modify-write.

    `save` is atomic against a READER and never was atomic against another writer.
    Every command here loads the record, edits its own field, and writes the whole
    thing back, so two processes that overlap lose the loser's field outright. On
    the shipped code, 150 rounds of the two writes the conductor really does run at
    the same time — `run`'s `lease` take against a guard's `set guard.pid` — lost 12
    lease takes, 3 guard stamps, and killed 11 of 300 writer processes on `os.replace`
    (the tmp name was the same for every writer; the first rename moved it out from
    under the second). A lost lease take is not cosmetic: the guard then reads
    "conductor never took the lease", force-takes it, and puts a SECOND writer on
    the engine, which is the one thing this machine forbids.

    The lock is a separate file because `os.replace` swaps the record's inode: an
    flock on the record itself would be held on an inode that no longer backs the
    file. Blocking flock, no timeout — a critical section here is one json dump.

    Two limits of this primitive, both true of flock and not of the design: it is
    process-associated, so a process that HANGS (rather than dies) holds the key and
    every writer queues behind it — which is why readers take no lock and the guard
    can always still see the box; and it only serializes on a LOCAL filesystem, so
    PIBAR_HOME must never live on a network mount. The state dir is under
    ~/Library/Application Support on APFS, and the lease stays the arbiter either
    way: this lock protects the record, it is not what keeps two processes off the
    engine.
    """
    global LOCK_FD
    directory = os.path.dirname(os.path.abspath(path)) or "."
    os.makedirs(directory, exist_ok=True)
    fd = os.open(os.path.join(directory, f".{os.path.basename(path)}.lock"),
                 os.O_CREAT | os.O_RDWR, 0o600)
    fcntl.flock(fd, fcntl.LOCK_EX)
    LOCK_FD = fd


def save(path, state):
    """Write the record so a reader always sees one whole version of it.

    The tmp file is UNIQUE per call and in the same directory, so a rename is all a
    reader can ever catch — and two writers cannot trample each other's half-written
    file on the way (a fixed `<path>.tmp` did exactly that: 4 of 120 concurrent
    writes died on FileNotFoundError). mkstemp creates 0600; the record names pids,
    session ids and paths, and no other user on this box needs to read it.
    """
    directory = os.path.dirname(os.path.abspath(path)) or "."
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=f".{os.path.basename(path)}.tmp-",
                               suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(state, fh, indent=2)
            fh.write("\n")
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def coerce(raw):
    for cast in (int, float):
        try:
            return cast(raw)
        except ValueError:
            pass
    if raw in ("true", "false"):
        return raw == "true"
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


def assign(state, dotted, value):
    keys = dotted.split(".")
    parent, _ = dig(state, keys[:-1], create=True)
    if parent is None:
        die(f"cannot set {dotted}: a parent is not an object")
    parent[keys[-1]] = coerce(value)


def parse_assignments(argv):
    for arg in argv:
        if "=" not in arg:
            die(f"expected key=value, got {arg!r}")
        key, _, value = arg.partition("=")
        if not key:
            die(f"empty key in {arg!r}")
        yield key, value


def add_to_list(state, dotted, value):
    """Append to the list at a dotted key, once. A missing key becomes a list; a scalar
    already there is kept as the list's first element, so an older record's value is
    never dropped. Used by `set --add`, never as its own call: a stamp that needs both
    a scalar and the list is ONE write, or the gap between them is the window again.

    The observer pids are a LIST because a scalar answers "who is it NOW", and
    last-writer-wins is the right answer to that question — but the liveness question is
    "is ANY process under this label alive", and there last-writer-wins is a lie: a
    second guard stamps over the first's pid, the surviving guard is named nowhere, and a
    prune in that gap boots the label out and kills the last observer of the engine.
    """
    keys = dotted.split(".")
    parent, _ = dig(state, keys[:-1], create=True)
    if parent is None:
        die(f"cannot add to {dotted}: a parent is not an object")
    # NO CAP, on purpose: a cap keeps the LAST N, and the entry PB3 exists to protect is
    # the OLDEST one in the list — the first guard, whose name the second guard stamped
    # over. Trimming would re-open the defect with extra steps. The list is bounded by
    # what a request can actually do: one stamp per process that runs under the label, so
    # one conductor, one submitted guard plus any hand-run one, and one release per
    # restore attempt (`request.attempts_max`, 3 by default). A stale entry costs a
    # deferred prune, which `job_prune` already argues is the safe direction.
    current = parent.get(keys[-1])
    if current is None:
        current = []
    elif not isinstance(current, list):
        current = [current]
    if value not in current:
        current.append(value)
    parent[keys[-1]] = current


def main(argv):
    if len(argv) < 3:
        die(__doc__.strip().splitlines()[0])
    cmd, path = argv[1], argv[2]

    # Writers serialize on the lock BEFORE they read, so the copy they edit is the
    # copy on disk when their turn comes. Readers (`get`, `snapshot`, `pids`,
    # `stale`) never lock: they cannot lose a field, and making them wait behind a
    # restore would put a python startup in the guard's poll for no safety.
    #
    # `new` is in this list ON PURPOSE and the order is not a slip to tidy: the lock is
    # what makes its existence check a compare-and-CREATE. Request ids are per-second,
    # so two `ask` runs in the same second both pass an unlocked `os.path.exists`, both
    # create, and the later save silently replaces the first request's record — a swap
    # in flight whose record belongs to someone else. The cost of getting this right is
    # that a REFUSED `new` still leaves its inert `.lock` file behind; that is the trade,
    # not the bug.
    if cmd in ("new", "set", "phase", "lease", "renew"):
        lock_write(path)

    if cmd == "new":
        if os.path.exists(path):
            die(f"refusing to overwrite an existing state file {path}")
        state = {"phase": "idle", "phase_at": int(time.time()), "history": [],
                 "lease": {}, "timing": {}, "log": ""}
        for key, value in parse_assignments(argv[3:]):
            assign(state, key, value)
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        save(path, state)
        print(path)
        return 0

    state = load(path)

    if cmd == "get":
        keys = argv[3].split(".")
        node, _ = dig(state, keys[:-1])
        value = None if node is None else node.get(keys[-1])
        if isinstance(value, (dict, list)):
            print(json.dumps(value))
        elif value is None:
            print(argv[4] if len(argv) > 4 else "")
        else:
            print(value)
        return 0

    if cmd == "pids":
        # WHO MAY STILL BE ALIVE UNDER THIS LABEL — asked here, once, so a new stamp can
        # never be forgotten at the one place where a kill decision is made. The lease is
        # released BEFORE the process exits, so a record can read terminal with the holder
        # empty over a live conductor; `stale` reads the phase only, so the caller has to
        # ask for pids and `kill -0` them itself.
        lease = state.get("lease") or {}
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

        named = state.get("pids")
        if isinstance(named, list):
            for one in named:
                emit(one)
        elif named is not None:
            emit(named)
        # The scalars stay in the read on purpose: a request written by an older pibar names
        # its processes only there, and a prune that forgot them would boot out the label of
        # a guard mid-restore — the exact harm PB1 was closed for.
        emit(lease.get("holder"))
        emit(lease.get("released_by"))
        for section in ("run", "guard"):
            node = state.get(section)
            if isinstance(node, dict):
                emit(node.get("pid"))
        return 0

    if cmd == "set":
        # `--add` marks the ONE assignment that follows it as an append to a list
        # instead of an overwrite, and all of it lands in the SAME locked write. A stamp
        # split over two calls leaves the gap between them, and the gap is the defect.
        # It marks one assignment rather than the rest of the line so any number of them
        # work and a scalar after an `--add` is still a scalar.
        sets, adds, append_next = [], [], False
        for token in argv[3:]:
            if token == "--add":
                append_next = True
                continue
            (adds if append_next else sets).append(token)
            append_next = False
        for key, value in parse_assignments(sets):
            assign(state, key, value)
        for key, value in parse_assignments(adds):
            add_to_list(state, key, coerce(value))
        save(path, state)
        return 0

    if cmd == "phase":
        phase = argv[3]
        if phase not in PHASES:
            die(f"unknown phase {phase!r} (enum: {', '.join(PHASES)})")
        current = state.get("phase")
        if current in TERMINAL and current != phase:
            die(f"already {current}; refusing to rewrite it as {phase}", 4)
        now = int(time.time())
        state["phase"] = phase
        state["phase_at"] = now
        history = state.get("history")
        if not isinstance(history, list):
            history = []
        history.append({"phase": phase, "at": now})
        state["history"] = history[-HISTORY_MAX:]
        save(path, state)
        return 0

    if cmd == "snapshot":
        # ONE read, one line, fields separated by 0x1f (unit separator, which is not
        # IFS whitespace, so empty fields survive a bash `read`). A reader that wants
        # phase and lease must not ask twice: two calls let a poll straddle the exit
        # rule's writes and see "non-terminal, no lease" on a finished swap.
        lease = state.get("lease") or {}
        # The terminal flag travels with the phase so no reader keeps its own enum of
        # terminal phases: `abandoned` was added later and a hand-written
        # `done | failed)` in bash would have kept a guard polling a finished request.
        print("\x1f".join([str(state.get("phase") or ""), str(lease.get("holder") or ""),
                            str(lease.get("expires_at") or 0),
                            str(lease.get("unattended_max_s") or ""),
                            "1" if state.get("phase") in TERMINAL else "0"]))
        return 0

    if cmd == "lease":
        holder, ttl = argv[3], int(argv[4])
        force = "--force" in argv[5:]
        held = state.get("lease") or {}
        live = held.get("holder") and int(held.get("expires_at") or 0) > int(time.time())
        if live and not force and held["holder"] != holder:
            die(f"lease is held by {held['holder']} until {held['expires_at']}", 3)
        state["lease"] = {"holder": holder, "taken_at": int(time.time()),
                          "expires_at": int(time.time()) + ttl}
        save(path, state)
        return 0

    if cmd == "renew":
        holder, ttl = argv[3], int(argv[4])
        lease = state.get("lease") or {}
        if lease.get("holder") != holder:
            print(f"lease held by {lease.get('holder')!r}, not {holder!r}", file=sys.stderr)
            return 3
        lease["expires_at"] = int(time.time()) + ttl
        state["lease"] = lease
        save(path, state)
        return 0

    if cmd == "stale":
        return 0 if state.get("phase") not in TERMINAL else 1

    die(f"unknown command {cmd!r}")


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
