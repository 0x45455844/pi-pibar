#!/usr/bin/env python3
"""An engine family and its tier, resolved from pibar's `engines.json` — read-only.

`models.json` declares the leg's triple; `engines.json` (in pibar's own
`config/`, not beside it) declares what the provider's ENGINE offers. The two
files answer different questions, and only the first is pi's: `models.json`
lives in pi's agent dir, `engines.json` in pibar's home. This file resolves that declaration and nothing else: no
state, no engine verb, no probe, nothing written.

The tiers are what warm prefill SURVIVES (docs/engines.md, decisions ruling 23):
0 readable; 1 cold prefill (the family ctl's up/stop/restart — nothing warm
survives); 1.3 survives unload-by-idle with smart timing; 2 survives weights
unload/reload while the process lives; 3 survives a process restart — and tier 3 makes the return warm; the cache NAMES
it, it does not gate (ruling 20). The chain (`--sd-session`) is an above-tier-1 privilege:
at tier 1 a chained leg pays the cold prefill every round for a chain that buys
nothing. `family` decides which ctl the loop
shells for the EM-side verbs;
`tier` is the ceiling of what the loop may do with the provider's engine. The old
release door stays retired: tier 2 declares a survival class, not a route — the
engine answers the unload itself.

TIER IS A FACT ABOUT THE PAIR: a provider's engine can serve
different weights with different cache semantics — Kapitsa warm-resumes the
unsloth-27B import (measured: SSD prefix cache survives a restart, 8773/8778
tokens) and runs nemotron COLD — so a row may declare `model_tiers`, an object
of exact model id -> tier, and `resolve --model M` answers THAT pair's tier:
the override when the model is declared, the provider's own tier when it is
not (the box default survives only for a leg nobody moved, the same shape the
delegate model takes in `leg.py`). `resolve` without `--model` answers the
provider's tier, unchanged for every caller that asks the provider-level
question. Matching is exact and the map is validated like the tier beside it —
a model_tiers entry that is not a declared tier is `bad-row`, never a
guess.

Usage:
  engines.py resolve    --provider P [--model M]  -> provider/family/tier
  engines.py providers                            -> the declared provider names, one per line

Common options:
  --file F     the declaration file. Default `$PIBAR_ENGINES_JSON`, else
               `$PIBAR_HOME/config/engines.json` (`PIBAR_HOME` unset: `~/Library/Application Support/pibar/config/engines.json`).
               This file is pibar's own declaration, not pi's: it never falls
               back to `$PI_CODING_AGENT_DIR`. A leading `~` is expanded here,
               for the passed `--file` and the default alike.

Verdicts, each its own exit code and its own word:

  2 bad-call           the command line is wrong (argparse's own code)
  3 no-file            no engines.json there, or not JSON, or no `engines` object
  4 no-provider        that name is not declared — the declared names are printed
  5 bad-row            the row declares a key outside {family, tier}, or family
                       is not a non-empty string, or tier is not a number in
                       0, 1, 1.3, 2 or 3 — a row that is not an object is `no-provider`, not `bad-row`
"""

import argparse
import json
import os
import sys

BAD_CALL = 2
NO_FILE = 3
NO_PROVIDER = 4
BAD_ROW = 5

FIELDS = ("provider", "family", "tier")
TIERS = (0, 1, 1.3, 2, 3)
ALLOWED_KEYS = ("family", "tier", "model_tiers")


class Verdict(Exception):
    """A named refusal. The word is the verdict, the detail says WHICH one."""

    def __init__(self, code, word, detail):
        super().__init__(f"{word}: {detail}")
        self.code, self.word, self.detail = code, word, detail


def pibar_home():
    """pibar's home: `$PIBAR_HOME`, else `~/Library/Application Support/pibar` —
    the same root `bin/pibar` derives, so a launchd one-shot (no environment)
    and an interactive shell resolve the same declaration."""
    return os.path.expanduser((os.environ.get("PIBAR_HOME") or "").strip()
                              or "~/Library/Application Support/pibar")


def engines_path():
    """The one declaration file: the seam, else pibar's own config home.

    `PIBAR_ENGINES_JSON` is a FILE and the default is a path under pibar's
    home, and that is the whole rule: a shell hands this script the seam value
    verbatim, so the shell's `--file` and this default cannot disagree about
    what the seam holds. No `$PI_CODING_AGENT_DIR` fallback — this file is
    pibar's, not pi's (pi's own declaration, `models.json`, keeps that rule
    in `leg.py`).
    """
    seam = (os.environ.get("PIBAR_ENGINES_JSON") or "").strip()
    if seam:
        return os.path.expanduser(seam)
    return os.path.join(pibar_home(), "config", "engines.json")


def load_engines(path):
    try:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
    except FileNotFoundError:
        raise Verdict(NO_FILE, "no-file", f"no engines.json at {path}")
    except OSError as exc:
        raise Verdict(NO_FILE, "no-file",
                      f"engines.json at {path} is not readable: {exc.strerror or exc}")
    except (ValueError, UnicodeDecodeError) as exc:
        raise Verdict(NO_FILE, "no-file", f"engines.json at {path} is not JSON: {exc}")
    if not isinstance(doc, dict) or not isinstance(doc.get("engines"), dict):
        raise Verdict(NO_FILE, "no-file", f"{path} declares no `engines` object")
    return doc["engines"]


def row_for(engines, name):
    row = engines.get(name)
    if not isinstance(row, dict):
        declared = " ".join(sorted(k for k, v in engines.items() if isinstance(v, dict)))
        raise Verdict(NO_PROVIDER, "no-provider",
                      f"provider {name} is not declared; declared: {declared or '(none)'}")
    return row


def check_tier(value, what):
    """One declared tier, validated: a number in TIERS, never a guess.

    1.3 is a rung, so a declared tier is a NUMBER, not an int. An integer-valued
    float is normalized (2.0 is tier 2, printed as `2` — one shape per rung on
    the stdout), and a bool is refused because True is not tier 1, it is a
    mistake.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise Verdict(BAD_ROW, "bad-row",
                      f"{what} declares tier {value!r}, not a number in 0, 1, 1.3, 2 or 3")
    tier = int(value) if float(value).is_integer() else float(value)
    if tier not in TIERS:
        raise Verdict(BAD_ROW, "bad-row",
                      f"{what} declares tier {value}, outside 0, 1, 1.3, 2 or 3")
    return tier


def family_tier(row, name):
    """The row's (family, tier), or a refusal naming the key that isn't one."""
    for key in sorted(row):
        if key not in ALLOWED_KEYS:
            raise Verdict(BAD_ROW, "bad-row",
                          f"provider {name} declares a key outside {{family, tier, model_tiers}}: {key}")
    family = row.get("family")
    if not isinstance(family, str) or not family.strip():
        raise Verdict(BAD_ROW, "bad-row",
                      f"provider {name} declares no family, or a family that is not a string")
    return family.strip(), check_tier(row.get("tier"), f"provider {name}")


def model_tiers_of(row, name):
    """The row's per-model tier map, validated like the tier beside it.

    Optional: a row without it answers the provider's tier for every model.
    Validated on EVERY resolve, not only the one that names a model — a row
    that is malformed is malformed for every reader, and "never silently
    tiered" cuts both ways: a guess is never made, and neither is a blind spot.
    """
    declared = row.get("model_tiers")
    if declared is None:
        return {}
    if not isinstance(declared, dict):
        raise Verdict(BAD_ROW, "bad-row",
                      f"provider {name} declares model_tiers that is not an object")
    checked = {}
    for model, tier in declared.items():
        if not isinstance(model, str) or not model.strip():
            raise Verdict(BAD_ROW, "bad-row",
                          f"provider {name} declares a model_tiers key that is not a non-empty string")
        checked[model] = check_tier(tier, f"provider {name} model {model!r}")
    return checked


def cmd_resolve(args):
    row = row_for(load_engines(args.file), args.provider)
    family, tier = family_tier(row, args.provider)
    model_tiers = model_tiers_of(row, args.provider)
    if args.model:
        # The pair's tier: the model's own when declared, the provider's when not.
        tier = model_tiers.get(args.model, tier)
    values = {"provider": args.provider, "family": family, "tier": tier}
    for field in FIELDS:
        print(f"{field}={values[field]}")
    return 0


def cmd_providers(args):
    for name in sorted(k for k, v in load_engines(args.file).items() if isinstance(v, dict)):
        print(name)
    return 0


VERBS = {"resolve": cmd_resolve, "providers": cmd_providers}


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="engines.py",
        description="resolve an engine's family and tier from engines.json — read-only")
    sub = ap.add_subparsers(dest="verb", required=True)
    p = sub.add_parser("resolve", help="resolve a declared provider into family/tier")
    p.add_argument("--provider", required=True)
    p.add_argument("--model", default=None,
                   help="answer THIS pair's tier: the model_tiers override when declared, "
                        "the provider's own tier when not")
    p.add_argument("--file", default=None, help="default $PIBAR_ENGINES_JSON or $PIBAR_HOME/config/engines.json")
    sub.add_parser("providers", help="the declared provider names").add_argument(
        "--file", default=None)
    args = ap.parse_args(argv)
    # `~` is expanded HERE, once, for every path this file opens — the passed `--file`
    # and the default alike — the same rule `leg.py` uses.
    args.file = os.path.expanduser(args.file or engines_path())
    try:
        return VERBS[args.verb](args)
    except Verdict as verdict:
        sys.stderr.write(f"engines.py: {verdict.word}: {verdict.detail}\n")
        return verdict.code


if __name__ == "__main__":
    sys.exit(main())
