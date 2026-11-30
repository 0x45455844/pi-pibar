#!/usr/bin/env python3
"""Engine questions pibar asks over HTTP — never through a session.

Every answer here is read from the live server, because a model id does not
identify a box: a local 27B on :8100 carries the same id string as the remote
Splash2 27B, so "which engine served this" is answered by port and pid, and
"which weights" by what the port currently serves — the resident model, not
the first model in whatever list was configured.

The API key is passed in, resolved by the caller through `*-ctl key --show`:
pi resolves a `!command` apiKey at request time and nothing else does, so a
tool that sends the declaration verbatim authenticates with the command string
and reports a live engine as unreachable.

Usage:
  engine.py served-id --host H --port P --key K [--timeout S]
  engine.py busy      --host H --port P --key K      -> idle | busy <detail> | unknown <reason>
  engine.py weights   --host H --port P --key K      -> resident | released | restoring | unknown
  engine.py release   --host H --port P --key K      -> released | busy | unreachable | refused

`weights` and `release` are the two halves of the `unload` door (docs/transition.md), and they
are kept apart on purpose: `weights` is a question that mutates nothing and is therefore safe
to ask anywhere, including of an engine nobody has asked to release, while `release` is an
engine VERB. `can_unload` is answered by the first, never by a declaration in `models.json` —
a declared capability is a second, stale-able copy of a fact the engine will say out loud.

`/v1/models` CANNOT answer `weights`: it is served by the frontend from app config, so it
answers with the weights released. Only `/status` carries the `weights` block, and a probe
that asked the models route would report a released engine as restored.

There is no `turn` any more: the dummy turn that used to sit in the `running` phase is
gone, and the leg that replaced it generates through its own session, not through a
request the conductor makes on its behalf (docs/decisions.md).
"""

import argparse
import json
import sys
import urllib.error
import urllib.request


def send(host, port, key, path, body=None, timeout=10, method=None):
    """One request, answered: (status, parsed body). Raises HTTPError on 4xx/5xx.

    `method` is a parameter because `POST /v1/memory/release` is FIELDLESS: it takes no body,
    and a caller that POSTed `{}` to make the method would be sending a body the route does
    not read. The status code comes back because `release`'s four answers are separated BY
    CODE (200 released, 409 busy, 503 nobody-home-to-this-verb, anything else refused) and a
    helper that returned only the body would collapse them into one.
    """
    req = urllib.request.Request(
        f"http://{host}:{port}{path}",
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        method=method or ("POST" if body is not None else "GET"),
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, json.load(resp)


def request(host, port, key, path, body=None, timeout=10):
    return send(host, port, key, path, body, timeout)[1]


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


# The four answers `weights` gives, and the exit code each one leaves behind. `restoring` is
# read BEFORE `released` because a restore leaves the weights released until its last image is
# back: the two flags are both true mid-restore and the honest word for that state is the one
# that says what is happening, not the one that says what is missing.
WEIGHT_CODES = {"resident": 0, "released": 1, "restoring": 2, "unknown": 3}


def weights_state(status):
    """The ONE reading of the `weights` block, shared by the probe and by `release`.

    A block that is absent, or carries neither flag as a boolean, is `unknown`: this box's
    build may carry the door and another build may not, and "the engine does not speak of
    weights" is a different answer from "the weights are resident" — the first is a missing
    door, the second is a door that says no.
    """
    block = status.get("weights") if isinstance(status, dict) else None
    if not isinstance(block, dict):
        return "unknown"
    if block.get("restoring") is True:
        return "restoring"
    if block.get("released") is True:
        return "released"
    if block.get("released") is False:
        return "resident"
    return "unknown"


def cmd_weights(args):
    """Are the weights resident? Asked of `/status`, because `/v1/models` answers with them
    released and would call a released engine resident. Never mutates anything."""
    try:
        status = request(args.host, args.port, args.key, "/status", timeout=args.timeout)
    except Exception as exc:  # noqa: BLE001 - an engine that does not answer has no door
        print(f"unknown no-status ({type(exc).__name__})")
        return WEIGHT_CODES["unknown"]
    state = weights_state(status)
    if state == "unknown":
        print("unknown no-weights-block")
    else:
        print(state)
    return WEIGHT_CODES[state]


def cmd_release(args):
    """Ask the engine to give its weights back. A MUTATING act: the caller owns the swap.

    Four answers, four codes, and the two that are most alike stay apart: `busy` is an engine
    that is home and mid-turn and says no, `unreachable` is an engine that did not answer that
    verb at all. Collapsing them is SU3's shape, and the actions differ: a `busy` is not
    retried (someone is mid-turn; the human decides), an `unreachable` is a box to go look at.
    """
    try:
        code, body = send(args.host, args.port, args.key, "/v1/memory/release",
                          timeout=args.timeout, method="POST")
    except urllib.error.HTTPError as exc:
        detail = exc.reason or ""
        try:
            payload = json.loads(exc.read().decode("utf-8", "replace") or "{}")
            detail = (payload.get("error") or {}).get("code") or payload.get("error") or detail
        except Exception:  # noqa: BLE001 - an error body that is not JSON still has a code
            pass
        if exc.code == 409:
            print(f"busy http 409 {detail}")
            return 1
        if exc.code == 503:
            print(f"unreachable http 503 {detail}")
            return 2
        print(f"refused http {exc.code} {detail}")
        return 3
    except Exception as exc:  # noqa: BLE001 - nothing answered the socket
        print(f"unreachable no-answer ({type(exc).__name__})")
        return 2
    if code == 200 and body.get("released") is True:
        print("released")
        return 0
    # A 200 that does not say `released: true` is not the answer this verb gives. Saying
    # `released` from the status code alone would report a release the engine never made.
    print(f"refused http {code} without released=true")
    return 3


def main(argv=None):
    parser = argparse.ArgumentParser(prog="engine.py", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    common = dict(type=str)
    for name, handler in (("served-id", cmd_served_id), ("busy", cmd_busy),
                          ("weights", cmd_weights), ("release", cmd_release)):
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
