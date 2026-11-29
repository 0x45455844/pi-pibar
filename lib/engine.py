#!/usr/bin/env python3
"""Engine questions pibar asks over HTTP — never through a session.

Every answer here is read from the live server, because a model id does not
identify a box: a local 27B on :8100 carries the same id string as the remote
Splash2 27B, so "which engine served this" is answered by port and pid, and
"which weights" by what /v1/models reports back — not by what was asked for.

The API key is passed in, resolved by the caller through `*-ctl key --show`:
pi resolves a `!command` apiKey at request time and nothing else does, so a
tool that sends the declaration verbatim authenticates with the command string
and reports a live engine as unreachable.

Usage:
  engine.py served-id --host H --port P --key K [--timeout S]
  engine.py busy      --host H --port P --key K      -> idle | busy <detail>

There is no `turn` any more: the dummy turn that used to sit in the `running` phase is
gone, and the leg that replaced it generates through its own session, not through a
request the conductor makes on its behalf (docs/decisions.md).
"""

import argparse
import json
import sys
import urllib.error
import urllib.request


def request(host, port, key, path, body=None, timeout=10):
    req = urllib.request.Request(
        f"http://{host}:{port}{path}",
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        method="POST" if body is not None else "GET",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.load(resp)


def served_id(args):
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
    failure this gate exists to prevent."""
    try:
        status = request(args.host, args.port, args.key, "/status", timeout=args.timeout)
    except Exception:
        print("unreachable")
        return 2
    active = status.get("active_requests") or []
    admission = status.get("admission") or {}
    scheduler = status.get("scheduler") or {}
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
