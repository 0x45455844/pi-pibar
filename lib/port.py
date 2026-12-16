#!/usr/bin/env python3
"""THE PORT AUTHORITY — one place answers "may this verb run against this port?".

`bin/pibar` used to ask a port what it serves in nine places, and each copy
answered the empty string differently: one treated it as "not mine", one as
"mine to replace", one as "nothing home, so `stop` is safe". That is the refusal-collapse
failure shape, and it could not be fixed at the call sites because the call
sites were the bug — nine diagnoses of the same read, nine vocabularies, one
rule ("a refused read never resolves a switch") written nowhere.

This file owns the whole question, in this order:

  1. the credential — the provider's OWN `apiKey` command, via `lib/leg.py`;
  2. the read — `lib/engine.py`, which answers `id` / `refused` / `unanswered`;
  3. the identity — is the served id the asked id (VERBATIM, then the declared-row
     rule, then the family/quant signature; the matcher lives HERE, not in the shell);
  4. the liveness — is anyone mid-turn: the verbs that would drop them stand down or
     wait, and `start` reads it to NAME the turn it is about to drop (ruling 22);
  5. THE DECISION — the table below, keyed by the verb being resolved.

A call site states WHICH VERB it is resolving and what to do with the answer. It
cannot pass a key it resolved wrongly, cannot misread an empty string, and
cannot re-implement the matcher, because it does not hold any of those steps.

THE TABLE. `unanswered` is the only verdict that may resolve a START — nobody is
home, so `up` loads weights rather than dropping them. `refused` resolves no
switch verb at all: something IS there and our credential is not its
credential, which is precisely the hand-started engine the operator took the
harm of starting by hand.

| --for      | id = asked | id = other | refused     | unanswered     | busy     |
|------------|------------|------------|-------------|----------------|----------|
| plan       | proceed    | stand-down | stand-down  | stand-down     | wait     |
| restart    | proceed    | stand-down | stand-down  | proceed-start  | wait     |
| stop       | proceed    | stand-down | stand-down  | proceed-start  | wait     |
| start      | already-up | see below  | stand-down  | proceed-start  | ignored  |
| leg        | proceed    | stand-down | stand-down  | stand-down     | warn     |
| main-leg   | proceed    | stand-down | stand-down  | stand-down     | skipped  |
| report     | report     | report     | report      | report         | skipped  |

`start` is the exit rule bringing EM back, and the weights standing there may be
the DELEGATE's — the ones pibar loaded and is paid to replace. Pass them with
`--replacing` and that id is a proceed-start; anything else is a stranger and a
stand-down. `plan` is `ask`'s pre-flight: it resolves no verb, it only refuses a
swap that cannot be planned, so an empty port is a refusal there ("nothing to
swap away from") and the same empty port is a start at run time. `main-leg` is
the Decided 9 question — is the box's port serving the main leg — with no verb
and no liveness read behind it. `report` decides nothing and is what a log line
or a warning asks.

`busy` refuses only the verbs that DROP THE RESIDENT WEIGHTS and every session on
them — `plan`, `restart`, `stop`, and nowhere else. On `leg` it is normal
concurrency: `admission.waiting` and `scheduler.queued` count requests that are
WAITING, so a busy ED means the leg queues and answers later, and that is a
warning, not a refusal. On `start` — the exit rule — the read happens and the
decision never stands down or waits for it (ruling 22): pibar does not cater for
the concurrency ED gets into while SD runs, the exit rule restores EM on EVERY
exit path, and a mid-turn session on the delegate weights at restore time is
logged and dropped, not avoided. A `refused` liveness read is a fact for the log
and never a second refusal — the read that resolves the switch is the ID read,
and a refused id already stood the switch down.

Usage:
  port.py check --for plan|restart|stop|start|leg|main-leg|report --provider P
                [--host H --port N] [--asked ID] [--replacing ID] [--timeout S] [--file F]

Output, one `k=v` line each (the shell logs these; it judges none of them):

  verdict=id|refused|unanswered   id=<served|->   asked=<asked|->
  sig=<family/quant of the served id|->   asked_sig=<...|->   match=<see below>
  match_strict=yes|no   single=yes|no   idle=yes|no|refused|unanswered|skipped
  decision=<the word>   reason=<one line>

`match` is what the matcher says about the PAIR: `exact` (one string), `sig`
(family and quant agree), `cannot-tell` (a side sigs to `other/…` and the
signatures agree, so the matcher is blind and says so), `quant-blind` (a side sigs
to `other/…` and only the quant differs — still blind, still not a judgement),
`declared` (two rows the declaration names — never one model), `no`, or `none`
(nothing asked). `single` is NOT one of these: a provider that declares one model
is a fact about the PROVIDER, and it answers `single=yes` — the lenient side may
accept on it, the strict side may not, and folding it into the pair's answer is
what made a one-row declaration silence the signature fallback on the EM side.
`match_strict` is the pair's answer folded to the strict accept set, so a caller
that only wants "is this the same model" reads ONE word and never restates the
set — the set restated in the shell is the second matcher this file exists to
remove.

Exit codes: the axis is GO / NO-GO, and a distinction that lives in a field does not
also get its own code — `proceed-start` is `decision=`, and its code is the code for GO.

  0 go (proceed, already-up, or a report)      1 stand-down
  2 bad-call (the CALL is wrong: an undeclared provider, no models.json — the engine was
    never asked, so no verdict about an engine is printed)          3 wait (mid-turn)

A provider whose key command fails is `refused`, not `unanswered`: with no
credential to ask with we cannot prove nobody is home, and `splash-ctl`'s
`served_model` rules the same way ("REFUSED — 401/403, or no key file to ask
with"). READ-ONLY: this file opens no door but a GET, mints no key, writes
nothing, and issues no engine verb — the verbs stay in the shell, which is the
only thing that decides to run them.
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import engine  # noqa: E402  (same directory; the reads are engine.py's)
import leg  # noqa: E402     (the declaration and the credential are leg.py's)

PROCEED, STAND_DOWN, WAIT, PROCEED_START, ALREADY_UP, REPORT = (
    "proceed", "stand-down", "wait", "proceed-start", "already-up", "report")

EXIT_PROCEED, EXIT_STAND_DOWN, EXIT_BAD_CALL, EXIT_WAIT = 0, 1, 2, 3
DECISION_EXIT = {PROCEED: EXIT_PROCEED, ALREADY_UP: EXIT_PROCEED, REPORT: EXIT_PROCEED,
                 STAND_DOWN: EXIT_STAND_DOWN, WAIT: EXIT_WAIT, PROCEED_START: EXIT_PROCEED}

# The verbs whose switch drops the resident weights and every session on them.
DROP_WEIGHTS = ("plan", "restart", "stop")
# The lenient side: a leg is launched on ED, and ED's owner started it, so an identity
# the matcher cannot judge is a warning, not a refusal.
LENIENT = ("leg",)

ACCEPTS_STRICT = ("exact", "sig", "cannot-tell")
ACCEPTS_LENIENT = ("exact", "sig", "cannot-tell", "quant-blind")

VERBS = ("plan", "restart", "stop", "start", "leg", "main-leg", "report")


def family(ident):
    s = ident.lower()
    if "flash-next" in s:
        return "flash"
    if "27b" in s:
        return "27b"
    return "other"


def sig(ident):
    """Family over quant — the fallback for an engine that spells its own weights
    differently from every declared row. Blind by construction to two rows that
    share a family and a quant, which is why `declared` outranks it."""
    s = ident.lower()
    quant = "q4" if "q4" in s else "q6" if "q6" in s else "q8" if "q8" in s else "?"
    return f"{family(ident)}/{quant}"


def identity(asked, served, declared):
    """What the matcher says about this PAIR — and nothing about the provider.

    The order is the history of this matcher. VERBATIM first: one socket answers
    one id, and the ids a leg and a port exchange are the same string on every
    engine measured here. Then the declared-row rule: two rows the DECLARATION
    names are two models, and no signature may merge them — the harm is the exit
    rule printing "EM is already up on the main leg" over a port serving a
    sibling finetune. Only then the signature, which is a FALLBACK: two families
    by keyword times a quant, so it is blind by construction, and where a side
    sigs to family `other` the answer says so instead of pretending to a judgement
    (the matcher's hole, said out loud rather than widened into a gate).

    `declared` outranks the blind case on purpose: the declaration CAN judge two
    rows it names, whatever the signature says about them.
    """
    if not asked or not served:
        return "none"
    if asked.lower() == served.lower():
        return "exact"
    if asked in declared and served in declared:
        return "declared"
    if sig(asked) != sig(served):
        # Differing signatures are only a REFUSAL when the signature could see the
        # families at all. A side that sigs `other/…` is a pair the matcher cannot
        # judge, and the leg gate that predates this file proceeded on it.
        if family(asked) == "other" or family(served) == "other":
            return "quant-blind"
        return "no"
    if family(asked) == "other" or family(served) == "other":
        return "cannot-tell"
    return "sig"


def credential(providers, provider, timeout):
    """The provider's own key, or (None, why). A missing credential is a REFUSAL.

    `leg.py` owns the declaration and the command; a verdict that says the CALL
    is wrong (no such provider, no `!command` resolver) is re-raised for the
    caller to answer as a bad call, because the engine was never asked.
    """
    try:
        row = leg.provider_row(providers, provider)
        cmd = leg.key_cmd(row, provider)
        return leg.run_key(cmd, provider, timeout), ""
    except leg.Verdict as exc:
        if exc.code in (leg.KEY_REFUSED, leg.KEY_TIMEOUT):
            return None, f"{exc.word}: {exc.detail}"
        raise


def decide(verb, verdict, match, idle, replacing_served, single_model):
    """The table, including its liveness column. One lookup; no call site re-decides it."""
    if verb == "report":
        return REPORT, ""
    if verdict == "refused":
        return STAND_DOWN, ("the port answers but refuses our credential — something IS "
                            "there and it is not ours to switch")
    if verdict == "unanswered":
        if verb in ("restart", "stop", "start"):
            return PROCEED_START, "nothing answers, so the verb is a start, not a switch"
        if verb == "leg":
            return STAND_DOWN, ("ED does not answer — the gate stands down; whether anything "
                                "starts it is the caller's cold-start contract, not this table's")
        return STAND_DOWN, "no engine answers this port"
    # verdict == id. The liveness column: `busy` refuses only the verbs that DROP the
    # resident weights and every session on them. On a leg it is normal concurrency —
    # `waiting`/`queued` count requests that WAIT — so it warns and proceeds.
    if idle == "no" and verb in DROP_WEIGHTS:
        return WAIT, "someone is mid-turn on this port, and this verb drops the weights under them"
    accepts = ACCEPTS_LENIENT if verb in LENIENT else ACCEPTS_STRICT
    if match in accepts:
        if verb == "start":
            return ALREADY_UP, "the port already serves the asked weights"
        if match in ("cannot-tell", "quant-blind"):
            return PROCEED, "the identity matcher cannot tell and says so (a side sigs other/?)"
        return PROCEED, ""
    # The matcher's leniency is a property of the PROVIDER, not of the pair: a provider that
    # declares exactly one model has exactly one answer, so the served row IS the model.
    # The leg side's only, and it outranks `declared` because the gate it came from asked
    # it first. The strict side never takes it — a one-row EM declaration would otherwise
    # silence the signature fallback that exists for engines spelling their own weights.
    if verb in LENIENT and single_model:
        return PROCEED, "single-model provider: the served row IS the model"
    if verb == "start" and replacing_served:
        # Ruling 22: busy here is read, named, and dropped — the exit rule is rude by
        # contract, because it restores EM on EVERY exit path and ED's weights are
        # pibar's exclusive while the leg holds them. The turn is logged, not avoided.
        return PROCEED_START, ("the port serves the delegate weights this exit rule replaces"
            + (" — and someone is mid-turn on them: proceeding by ruling 22, the turn is dropped"
               if idle == "no" else ""))
    return STAND_DOWN, "the port serves other weights than the ones this verb was asked for"


def check(args):
    """One question, one answer. Returns (fields, exit code)."""
    fields = {"verdict": engine.UNANSWERED, "id": "-", "asked": args.asked or "-",
              "sig": "-", "asked_sig": "-", "match": "none", "match_strict": "no",
              "single": "no", "idle": "skipped", "decision": STAND_DOWN, "reason": ""}
    providers = leg.load_providers(args.file)
    row = leg.provider_row(providers, args.provider)
    single_model = len(leg.provider_models(row)) == 1
    fields["single"] = "yes" if single_model else "no"
    host, port = args.host, args.port
    if not host or not port:
        d_host, d_port = leg.split_base(row.get("baseUrl"), args.provider)
        host, port = host or d_host, port or d_port
    key, why = credential(providers, args.provider, args.key_timeout)
    if key is None:
        fields.update(verdict="refused", reason=f"no credential to ask with — {why}")
    else:
        verdict, served, reason = engine.read_id(host, port, key, timeout=args.timeout)
        fields.update(verdict=verdict, id=served or "-",
                      sig=sig(served) if served else "-",
                      asked_sig=sig(args.asked) if args.asked else "-",
                      reason=reason)
        if verdict == engine.ID:
            fields["match"] = identity(args.asked or "", served, leg.all_declared_ids(providers))
            fields["match_strict"] = "yes" if fields["match"] in ACCEPTS_STRICT else "no"
    if args.forr in DROP_WEIGHTS or args.forr == "leg" or args.forr == "start":
        idle, detail = engine.read_idle(host, port, key, timeout=args.timeout) if key else \
            (engine.REFUSED, "no credential to ask with")
        fields["idle"] = {"idle": "yes", "busy": "no"}.get(idle, idle)
        if idle == "busy":
            fields["reason"] = (fields["reason"] + "; " if fields["reason"] else "") + detail
        elif idle == engine.REFUSED:
            fields["reason"] = (fields["reason"] + "; " if fields["reason"] else "") + \
                f"/status: {detail}"
    decision, why = decide(args.forr, fields["verdict"], fields["match"], fields["idle"],
                           bool(args.replacing and fields["id"] == args.replacing), single_model)
    fields["decision"] = decision
    if why:
        fields["reason"] = (fields["reason"] + "; " if fields["reason"] else "") + why
    return fields, DECISION_EXIT[decision]


def main(argv=None):
    parser = argparse.ArgumentParser(prog="port.py", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("check")
    p.add_argument("--for", dest="forr", required=True, choices=VERBS)
    p.add_argument("--provider", required=True)
    p.add_argument("--host", default="")
    p.add_argument("--port", default="")
    p.add_argument("--asked", default="")
    p.add_argument("--replacing", default="")
    p.add_argument("--timeout", type=float, default=5.0)
    p.add_argument("--key-timeout", type=float, default=10.0)
    p.add_argument("--file", default="")
    p.set_defaults(handler=check)
    args = parser.parse_args(argv)
    args.file = args.file or leg.models_path()
    try:
        fields, code = args.handler(args)
    except leg.Verdict as exc:
        # The CALL is wrong — no declaration, no such provider, no resolver to ask.
        # The engine was never asked, so no verdict about an engine may be printed.
        sys.stderr.write(f"{exc.word}: {exc.detail}\n")
        return EXIT_BAD_CALL
    except OSError as exc:
        sys.stderr.write(f"no-answer: {exc}\n")
        return EXIT_BAD_CALL
    for name in ("verdict", "id", "asked", "sig", "asked_sig", "match", "match_strict",
                 "single", "idle", "decision", "reason"):
        print(f"{name}={fields[name]}")
    return code


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
