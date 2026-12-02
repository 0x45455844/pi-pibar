#!/usr/bin/env python3
"""Engine questions pibar asks over HTTP — never through a session.

Every answer here is read from the live server, because a model id does not
identify a box: a local 27B on :8100 carries the same id string as the remote
Splash2 27B, so "which engine served this" is answered by port and pid, and
"which weights" by what the port currently serves — the resident model, not
the first model in whatever list was configured. The release door is retired
(ST1.b): nothing here releases weights, and no `weights`/`release` verb
remains. `served-id` and `busy` are the two questions that survive.

The API key is passed in, resolved by the caller through `*-ctl key --show`:
pi resolves a `!command` apiKey at request time and nothing else does, so a
tool that sends the declaration verbatim authenticates with the command string
and reports a live engine as unreachable.

Usage:
  engine.py served-id --host H --port P --key K [--timeout S]
  engine.py busy      --host H --port P --key K      -> idle | busy <detail> | unknown <reason>

There is no `turn` any more: the dummy turn that used to sit in the `running` phase is
gone, and the leg that replaced it generates through its own session, not through a
request the conductor makes on its behalf (docs/decisions.md).
"""

import argparse
import json
import sys
import urllib.request


def send(host, port, key, path, timeout=10):
    """One GET, answered: (status, parsed body). Raises on any failure."""
    req = urllib.request.Request(
        f"http://{host}:{port}{path}",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, json.load(resp)


def request(host, port, key, path, timeout=10):
    return send(host, port, key, path, timeout)[1]


def served_id(args):
    """What the port currently serves, by whatever door the engine speaks.

    The doors are probed in order, because pibar has no family table — an
    engine has no declared "this is my shape". The first that answers with an
    id wins:

      1. /api/status -> loaded_models[0]   (multi-model engines: the resident set)
      2. /status     -> instance.model     (splash: one resident model, said by name)
      3. /v1/models  -> first row          (the single-model-engine floor: a port that
                        speaks only the models route still answers with the id)

    The floor is kept — it is the shape of what every engine on the box answers,
    and dropping it would refuse a port that answers nothing more truthful. The
    doors before it exist because /v1/models is the frontend's config echo: on a
    multi-model engine it lists every registered model, so its first row is the
    first registration, not the loaded one, and the leg in the record would carry
    an id nobody serves.
    """
    for path, pick in (("/api/status", "loaded_models"), ("/status", "instance")):
        try:
            data = request(args.host, args.port, args.key, path, timeout=args.timeout)
        except Exception:  # noqa: BLE001 - no door and no engine are one answer
            continue
        if not isinstance(data, dict):
            continue
        if pick == "loaded_models":
            ids = data.get("loaded_models")
            if isinstance(ids, list) and ids:
                first = ids[0]
                if isinstance(first, str) and first:
                    return first
        elif pick == "instance":
            inst = data.get("instance")
            if isinstance(inst, dict):
                model = inst.get("model")
                if isinstance(model, str) and model:
                    return model
    data = request(args.host, args.port, args.key, "/v1/models", timeout=args.timeout)
    rows = data.get("data") or []
    if not rows:
        raise RuntimeError("no model row")
    return rows[0].get("id") or ""


def cmd_served_id(args):
    try:
        sys.stdout.write(served_id(args))
    except Exception:  # noqa: BLE001 - not up yet is the normal answer here
        return 1
    return 0


def cmd_busy(args):
    """Is anyone mid-request? `*-ctl status` prints readiness, not liveness of
    another session's turn, and stopping a server under a live request is the
    failure this gate exists to prevent.

    Three answers, never two: `idle` (the engine speaks and says nothing is in service),
    `busy <reason>` (the engine speaks and something is), and `unknown <reason>` (the
    engine does not answer /status, or answers a body that does not speak about requests).
    A `unknown` is NOT a busy — an engine with no status door is not an engine that is
    busy — so callers refuse only on the `busy` word."""
    try:
        status = request(args.host, args.port, args.key, "/status", timeout=args.timeout)
    except Exception as exc:  # noqa: BLE001 - no door and no engine are one answer to this verb
        print(f"unknown no-status ({type(exc).__name__})")
        return 3
    if not isinstance(status, dict):
        print("unknown no-requests-block")
        return 3
    active = status.get("active_requests")
    admission = status.get("admission")
    scheduler = status.get("scheduler")
    if not isinstance(active, list) and not isinstance(admission, dict) and not isinstance(scheduler, dict):
        print("unknown no-requests-block")
        return 3
    active = active if isinstance(active, list) else []
    admission = admission if isinstance(admission, dict) else {}
    scheduler = scheduler if isinstance(scheduler, dict) else {}
    waiting = int(admission.get("waiting") or 0)
    queued = int(scheduler.get("queued") or 0)
    if active or waiting or queued:
        print(f"busy active={len(active)} waiting={waiting} queued={queued}")
        return 1
    print("idle")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(prog="engine.py", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    common = dict(type=str)
    for name, handler in (("served-id", cmd_served_id), ("busy", cmd_busy)):
        row = sub.add_parser(name)
        row.add_argument("--host", **common)
        row.add_argument("--port", **common)
        row.add_argument("--key", **common)
        row.add_argument("--timeout", type=float, default=10.0)
        row.set_defaults(handler=handler)
    args = parser.parse_args(argv)
    return args.handler(args)


if __name__ == "__main__":
    # argv[1:]: argparse takes the ARGUMENTS, and handing it sys.argv makes it
    # read the script path as the subcommand — every question answered as a usage
    # error, which the caller reads as "no engine answers".
    raise SystemExit(main(sys.argv[1:]))
