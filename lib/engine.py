#!/usr/bin/env python3
"""Engine questions pibar asks over HTTP — never through a session.

Every answer here is read from the live server, because a model id does not
identify a box: a local 27B on :8100 carries the same id string as the other
box's 27B, so "which engine served this" is answered by port and pid, and
"which weights" by what the port currently serves — the resident model, not
the first model in whatever list was configured. The release door is retired:
nothing here releases weights, and no `weights`/`release` verb
remains. `served-id` and `busy` are the two questions that survive.

THREE VERDICTS, AND THE THIRD IS THE ONE THAT KILLS. A read answers:

  id          the engine spoke and named a model
  refused     something IS there and our credential is not its credential —
              a 401/403, or no credential to ask with
  unanswered  no connection, no model row, a body this file cannot read

`refused` and `unanswered` are DIFFERENT EVENTS and were folded into one empty
string, which is the refusal-collapse failure: a refusal read as "nobody home" and the
conductor stopped the hand-started engine standing there. The words and codes
below are the ctl verdict contract, written once in `docs/engines.md` for every
family — a `*-ctl` answers them, this file reads them, and no family invents a
second vocabulary:

  served-id   0 id (stdout)  |  1 REFUSED      |  2 UNANSWERED
  busy        0 idle         |  1 busy <detail> |  2 refused | 3 unanswered <reason>

Everything the RESPONSE does is inside the try, including pulling the id out of
the row: a body that parses but is shaped unexpectedly lands on UNANSWERED, not
on REFUSED. The mislabel matters — a refusal tells the caller a live engine
holds this port with the wrong key, when the truth is it said nothing readable.

The API key is passed in, resolved by the caller through `*-ctl key --show`:
pi resolves a `!command` apiKey at request time and nothing else does, so a
tool that sends the declaration verbatim authenticates with the command string
and reports a live engine as unreachable. (`lib/port.py` is the caller that
resolves it; these verbs take it as an argument and judge nothing.)

WHY THE CLI VERBS STAY: production reads the FUNCTIONS (`read_id`, `read_idle`),
through the port authority, and nothing in `bin/pibar` shells out here any more.
The two verbs are kept on purpose — they are where the exit codes ARE the
contract (a test can pin `1` for a refusal and `2` for an empty port without a
conductor), and they are the diagnostic a human points at a port to ask which of
the three verdicts it gives. Delete them and the codes become an implementation
detail of one caller.

Usage:
  engine.py served-id --host H --port P --key K [--timeout S]
  engine.py busy      --host H --port P --key K [--timeout S]

There is no `turn` any more: the dummy turn that used to sit in the `running` phase is
gone, and the leg that replaced it generates through its own session, not through a
request the conductor makes on its behalf (docs/decisions.md).
"""

import argparse
import json
import sys
import urllib.error
import urllib.request

# The three verdicts, spelled by the ctl verdict contract (docs/engines.md).
ID, REFUSED, UNANSWERED = "id", "refused", "unanswered"

# `served-id`'s exit codes, from the contract.
EXIT_ID, EXIT_REFUSED, EXIT_UNANSWERED = 0, 1, 2
# `busy`'s exit codes: its own words, its own numbers, unchanged for `idle`/`busy`.
EXIT_IDLE, EXIT_BUSY, EXIT_BUSY_REFUSED, EXIT_BUSY_UNANSWERED = 0, 1, 2, 3

# A 403 says the same thing a 401 says about the credential.
REFUSED_STATUSES = (401, 403)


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


def _failure(exc):
    """(verdict, reason) for one door that did not answer with a body.

    A 401/403 is `refused`: the door is there, it is listening, and it is not
    ours. Anything else — no listener, a timeout, a body that is not JSON, a 503
    from a server with nothing loaded — is `unanswered`.
    """
    if isinstance(exc, urllib.error.HTTPError) and exc.code in REFUSED_STATUSES:
        return REFUSED, f"{exc.code} {exc.reason} on the read"
    if isinstance(exc, urllib.error.HTTPError):
        return UNANSWERED, f"{exc.code} {exc.reason} on the read"
    return UNANSWERED, f"no answer ({type(exc).__name__})"


def read_id(host, port, key, timeout=10):
    """What the port serves: (verdict, id, reason).

    The doors are probed in order, because pibar has no family table — an
    engine has no declared "this is my shape". The first that answers with an
    id wins:

      1. /api/status -> loaded_models[0]   (multi-model engines: the resident set)
      2. /status     -> instance.model     (single-resident engines: one model, by name)
      3. /v1/models  -> first row          (the single-model-engine floor: a port that
                        speaks only the models route still answers with the id)

    The floor is kept — it is the shape of what every engine on the box answers,
    and dropping it would refuse a port that answers nothing more truthful. The
    doors before it exist because /v1/models is the frontend's config echo: on a
    multi-model engine it lists every registered model, so its first row is the
    first registration, not the loaded one, and the leg in the record would carry
    an id nobody serves. The same logic now lives INSIDE the floor for engines
    that say which row is loaded (mlx-vlm's shape: every cache candidate beside a
    loaded:true row, sorted by id) — a flagged list is read by its loaded row,
    never by its first, and a flagged list with no loaded row is UNANSWERED: the
    port answers but serves nothing, which is a wait that keeps waiting rather
    than an id the record could pin.

    A door that 404s is NO DOOR and the next one is asked; a door that answers
    with an id ENDS the probe, even if another door refused — an id is a read,
    and the rule is about what a read may resolve. Only when no door produced an id
    does a refusal decide the verdict, and only when nothing refused is the
    answer `unanswered`.
    """
    refused = ""
    for path, pick in (("/api/status", "loaded_models"), ("/status", "instance")):
        try:
            data = request(host, port, key, path, timeout=timeout)
        except Exception as exc:  # noqa: BLE001 - the verdict IS the exception's identity
            verdict, reason = _failure(exc)
            if verdict == REFUSED and not refused:
                refused = f"{reason} ({path})"
            continue
        if not isinstance(data, dict):
            continue
        if pick == "loaded_models":
            ids = data.get("loaded_models")
            if isinstance(ids, list) and ids and isinstance(ids[0], str) and ids[0]:
                return ID, ids[0], ""
        else:
            inst = data.get("instance")
            model = inst.get("model") if isinstance(inst, dict) else None
            if isinstance(model, str) and model:
                return ID, model, ""
    try:
        data = request(host, port, key, "/v1/models", timeout=timeout)
    except Exception as exc:  # noqa: BLE001 - the floor's verdict is the exception's identity
        verdict, reason = _failure(exc)
        if verdict == REFUSED and refused:
            return REFUSED, "", refused
        if verdict == REFUSED:
            return REFUSED, "", f"{reason} (/v1/models)"
        if refused:
            return REFUSED, "", refused
        return UNANSWERED, "", f"{reason} (/v1/models)"
    rows = data.get("data") if isinstance(data, dict) else None
    if isinstance(rows, list) and rows:
        flagged = [r for r in rows if isinstance(r, dict) and "loaded" in r]
        if flagged:
            # the engine says which row is loaded — read that row, never the
            # first: a flagged list is sorted by id, so rows[0] is a candidate,
            # and during a load it is ALL there is. No loaded row = the port
            # answers but serves nothing.
            loaded = [str(r["id"]) for r in flagged
                      if r.get("loaded") is True and r.get("id")]
            if loaded:
                return ID, loaded[0], ""
            # the file's rule: only when NOTHING refused is the answer
            # `unanswered` — a prior door's refusal stands even here.
            if refused:
                return REFUSED, "", refused
            return UNANSWERED, "", "model rows present but none loaded (/v1/models)"
        if isinstance(rows[0], dict) and rows[0].get("id"):
            return ID, str(rows[0]["id"]), ""
    if refused:
        return REFUSED, "", refused
    return UNANSWERED, "", "no model row on /v1/models"


def read_idle(host, port, key, timeout=10):
    """Is anyone mid-request: (verdict, detail). See `cmd_busy`."""
    try:
        status = request(host, port, key, "/status", timeout=timeout)
    except Exception as exc:  # noqa: BLE001 - the verdict IS the exception's identity
        verdict, reason = _failure(exc)
        return (REFUSED if verdict == REFUSED else UNANSWERED), reason
    if not isinstance(status, dict):
        return UNANSWERED, "/status answered a body that is not an object"
    active = status.get("active_requests")
    admission = status.get("admission")
    scheduler = status.get("scheduler")
    if not isinstance(active, list) and not isinstance(admission, dict) and not isinstance(scheduler, dict):
        return UNANSWERED, "/status said nothing about requests"
    active = active if isinstance(active, list) else []
    admission = admission if isinstance(admission, dict) else {}
    scheduler = scheduler if isinstance(scheduler, dict) else {}
    waiting = int(admission.get("waiting") or 0)
    queued = int(scheduler.get("queued") or 0)
    if active or waiting or queued:
        return "busy", f"active={len(active)} waiting={waiting} queued={queued}"
    return "idle", ""


def cmd_served_id(args):
    verdict, ident, reason = read_id(args.host, args.port, args.key, timeout=args.timeout)
    if verdict == ID:
        sys.stdout.write(ident)
        return EXIT_ID
    if reason:
        sys.stderr.write(reason + "\n")
    return EXIT_REFUSED if verdict == REFUSED else EXIT_UNANSWERED


def cmd_busy(args):
    """Is anyone mid-request? `*-ctl status` prints readiness, not liveness of
    another session's turn, and stopping a server under a live request is the
    failure this gate exists to prevent.

    Four answers, and the last two are NOT the third: `idle` (the engine speaks
    and says nothing is in service), `busy <detail>` (the engine speaks and
    something is), `refused` (the port is there and will not show us its
    `/status` — our credential is not its credential), and `unanswered <reason>`
    (no connection, or a body that does not speak about requests).

    The CONSUMERS set the policy, not this file, and both of them keep the rule
    they had: only the word `busy` refuses a swap, because an engine that cannot
    say is not an engine that is busy. A `refused` here is a fact for the log,
    not a second refusal — the read that resolves the switch is the ID read, and
    a refused id already stood the switch down. What changed is the word:
    a 401 used to print `unknown no-status (HTTPError)`, which read as "this
    engine has no status door" when the truth was "someone else's engine is
    answering this port"."""
    verdict, detail = read_idle(args.host, args.port, args.key, timeout=args.timeout)
    if verdict == "idle":
        print("idle")
        return EXIT_IDLE
    if verdict == "busy":
        print(f"busy {detail}")
        return EXIT_BUSY
    if verdict == REFUSED:
        print(f"{REFUSED} {detail}")
        return EXIT_BUSY_REFUSED
    print(f"{UNANSWERED} {detail}")
    return EXIT_BUSY_UNANSWERED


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
