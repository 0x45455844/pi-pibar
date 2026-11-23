#!/usr/bin/env python3
"""State-file operations for pibar — the conductor's single source of truth.

One file, one swap in flight, ever. A one-shot reads it, advances one phase,
writes it, exits. A crash leaves it stalled and `pibar doctor` reconciles from
it, so every write here is atomic (tmp + rename: a crash mid-write leaves the
previous file readable) and every field is answerable without memory.

Usage:
  state.py new   FILE key=value [key=value ...]   create (dotted keys nest)
  state.py get   FILE key[.sub] [default]         print one value ('' if unset)
  state.py set   FILE key=value [key=value ...]   merge values in
  state.py phase FILE PHASE                       set the phase, append history
  state.py lease FILE HOLDER TTL_SECONDS [--force]  take the lease (refuses a live one)
  state.py snapshot FILE   phase, holder, expires, unattended_max_s in ONE read
  state.py renew FILE HOLDER TTL_SECONDS          bump it, exit 3 if not yours
  state.py stale FILE                             exit 0 unless phase is terminal

Values are coerced to int/float/true/false when they parse as such, so a phase
timestamp stays a number in JSON and not a string that a later reader divides.
"""

import json
import os
import sys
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


def save(path, state):
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh, indent=2)
        fh.write("\n")
    os.replace(tmp, path)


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


def main(argv):
    if len(argv) < 3:
        die(__doc__.strip().splitlines()[0])
    cmd, path = argv[1], argv[2]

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

    if cmd == "set":
        for key, value in parse_assignments(argv[3:]):
            assign(state, key, value)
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
