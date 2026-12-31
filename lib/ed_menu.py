#!/usr/bin/env python3
"""The ED menu — the one declaration of the delegate engine's default and its
exclusions. Read-only; mirrors engines.py's discipline (a bad row is a refusal that
names it, never a silent guess).

What the menu holds (the JSON is data only — this docstring is the semantics' home, a
declaration carries no docs):

- `default` names the pair that answers when a leg nobody moved off. The default IS
  the go-to reviewer (dykzei's designation); naming it here is the name's home —
  bin/pibar and the engines.md narrations cite it instead of restating it.
- `parked` names the providers that REFUSE as ED by name (never silently skipped).
  It is the ONLY exclusion the menu makes.

Eligibility is OPEN (dykzei's ruling): every engine declared on the box may serve as
ED unless this menu parks it. The menu does NOT enumerate the eligible engines — an
enumeration excludes by omission, and ED is open across tiers and permutations:
EM and ED may be any declared engine (EM on
Kapitsa+27B with ED on Splash, EM on Strata, the same engine on both — all legal).
A non-parked engine is available. Whether a specific model is wired is the ask's
leg_resolve (models.json) and engines.py (family/tier) to refuse, by name: the menu
decides ELIGIBILITY, the leg declaration decides WIRING.

Layering: this declaration homes ED POLICY — the default and the exclusions. A tel
family's per-box models.list is the box INVENTORY beneath it (which models the engine
can serve), never a second ED menu and never the other way round.

Reader commands:
  ed_menu.py default [--file F]                 -> provider= / model= lines on stdout
  ed_menu.py eligible --provider P [--model M]  -> exit 0 when P is not parked
  ed_menu.py check    [--file F]                -> validate the menu, print ok

A non-zero exit carries the refusal's REASON on stdout (a command substitution eats
globals, so the reason rides the capture) — the rule ed_cold_ctl follows. `~` in
--file is expanded here, the same rule as engines.py and leg.py.
"""
import argparse
import json
import os
import sys

TOP_KEYS = ("default", "parked")


def _pibar_home():
    """pibar's home: `$PIBAR_HOME`, else `~/Library/Application Support/pibar` —
    the same root `bin/pibar` derives (and `engines.py` mirrors)."""
    return os.path.expanduser((os.environ.get("PIBAR_HOME") or "").strip()
                              or "~/Library/Application Support/pibar")


def _default_file():
    # The seam, else pibar's own config home — never `$PI_CODING_AGENT_DIR`:
    # this menu is pibar's declaration, not pi's.
    env = os.environ.get("PIBAR_ED_MENU_JSON")
    if env:
        return env
    return os.path.join(_pibar_home(), "config", "ed-menu.json")


def _load(path):
    p = os.path.expanduser(path)
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        raise ValueError("no ED menu at %s" % p)
    except OSError as e:
        raise ValueError("%s is not readable: %s" % (p, e.strerror or e))
    except ValueError as e:
        raise ValueError("%s is not valid JSON: %s" % (p, e))


def _is_pair(o, where):
    if not isinstance(o, dict):
        raise ValueError("%s is not an object" % where)
    for key in ("provider", "model"):
        v = o.get(key)
        if not isinstance(v, str) or not v:
            raise ValueError("%s must carry a non-empty %s" % (where, key))


def _validate(menu):
    """Return (default, parked_set); raise ValueError naming the bad row."""
    if not isinstance(menu, dict):
        raise ValueError("the menu is not a JSON object")
    for k in menu:
        # `_`-prefixed keys are comments, never names — the same house rule
        # engines.py carries, so an example can teach the schema in place.
        if k.startswith("_"):
            continue
        if k not in TOP_KEYS:
            raise ValueError("unknown top-level key %r — the menu holds default/parked" % k)

    parked = menu.get("parked", [])
    if not isinstance(parked, list) or any(not isinstance(x, str) or not x for x in parked):
        raise ValueError("parked must be a list of non-empty provider names")
    parked_set = set(parked)

    d = menu.get("default")
    _is_pair(d, "default")
    if d["provider"] in parked_set:
        raise ValueError("default provider %r is parked — the go-to reviewer cannot refuse"
                         % d["provider"])
    return d, parked_set


def _resolve(args):
    try:
        return _validate(_load(args.file))
    except ValueError as e:
        print(str(e))
        return None


def cmd_default(args):
    r = _resolve(args)
    if r is None:
        return 1
    d, _ = r
    print("provider=%s" % d["provider"])
    print("model=%s" % d["model"])
    return 0


def cmd_eligible(args):
    r = _resolve(args)
    if r is None:
        return 1
    _, parked_set = r
    if args.provider in parked_set:
        print("%s is parked — it refuses as ED by name" % args.provider)
        return 1
    # Not parked: eligible per the menu. Wiring (declared engine + declared model)
    # is the ask's leg_resolve / engines.py to confirm, by name, at run time.
    print("%s is eligible (not parked); wiring is confirmed at ask" % args.provider)
    return 0


def cmd_check(args):
    try:
        _validate(_load(args.file))
    except ValueError as e:
        print(str(e))
        return 1
    print("ok")
    return 0


def main():
    # --file rides each subcommand (the repo convention: `leg.py resolve --file F`),
    # so it lives on a shared parent, not the top parser.
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--file", default=_default_file(),
                        help="the menu file (default $PIBAR_ED_MENU_JSON or $PIBAR_HOME/config/ed-menu.json)")
    ap = argparse.ArgumentParser(description="the ED menu reader (see this file's docstring)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("default", parents=[common], help="the default pair")
    el = sub.add_parser("eligible", parents=[common], help="is a provider eligible (not parked)?")
    el.add_argument("--provider", required=True)
    el.add_argument("--model", help="accepted; the menu decides eligibility, the ask decides wiring")
    sub.add_parser("check", parents=[common], help="validate the menu")
    args = ap.parse_args()
    return {"default": cmd_default, "eligible": cmd_eligible, "check": cmd_check}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
