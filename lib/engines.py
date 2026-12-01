#!/usr/bin/env python3
"""An engine family and its tier, resolved from pibar's `engines.json` — read-only.

`models.json` declares the leg's triple; `engines.json` beside it declares what the
provider's ENGINE offers. The two files answer different questions and are read by
the same rule, so pibar, pi and the launchers read one `engines.json` the way they
read one `models.json`. This file resolves that declaration and nothing else: no
state, no engine verb, no probe, nothing written.

The tiers (docs/engines.md): 0 readable, 1 restart-capable, 2 unload-capable, 3
cache-aware (advisory). `family` decides which ctl the loop shells for the EM-side
verbs; `tier` is the ceiling of what the loop may do with the provider's engine.
The unload door — the release route at tier 2 — is deliberately NOT in the file: a
declared door is a stale-able copy of a fact the engine answers. A row that declares
one is refused, not read.

Usage:
  engines.py resolve    --provider P   -> provider/family/tier
  engines.py providers                 -> the declared provider names, one per line

Common options:
  --file F     the declaration file. Default `$PIBAR_ENGINES_JSON`, else
               `$PI_CODING_AGENT_DIR/engines.json`, else `~/.pi/agent/engines.json` —
               the resolution `leg.py` uses for models.json, so the two readers
               cannot disagree about what the seam holds. A leading `~` is expanded
               here, for the passed `--file` and the default alike.

Verdicts, each its own exit code and its own word:

  2 bad-call           the command line is wrong (argparse's own code)
  3 no-file            no engines.json there, or not JSON, or no `engines` object
  4 no-provider        that name is not declared — the declared names are printed
  5 bad-row            the row declares a key outside {family, tier} (a declared
                       door is refused by name), or family is not a non-empty
                       string, or tier is not an integer in 0..3 — a row that
                       is not an object is `no-provider`, not `bad-row`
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
TIERS = (0, 1, 2, 3)
ALLOWED_KEYS = ("family", "tier")


class Verdict(Exception):
    """A named refusal. The word is the verdict, the detail says WHICH one."""

    def __init__(self, code, word, detail):
        super().__init__(f"{word}: {detail}")
        self.code, self.word, self.detail = code, word, detail


def engines_path():
    """The one declaration file, resolved the way `leg.py` resolves models.json.

    `PIBAR_ENGINES_JSON` is a FILE and `PI_CODING_AGENT_DIR` is a DIRECTORY, and
    that is the whole rule: a shell hands this script the seam value verbatim, so
    the shell's `--file` and this default cannot disagree about what the seam holds.
    """
    seam = (os.environ.get("PIBAR_ENGINES_JSON") or "").strip()
    if seam:
        return os.path.expanduser(seam)
    agent = (os.environ.get("PI_CODING_AGENT_DIR") or "").strip() or "~/.pi/agent"
    return os.path.join(os.path.expanduser(agent), "engines.json")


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


def family_tier(row, name):
    """The row's (family, tier), or a refusal naming the key that isn't one."""
    for key in sorted(row):
        if key not in ALLOWED_KEYS:
            if key in ("door", "unload", "release", "release_door", "weights"):
                raise Verdict(BAD_ROW, "bad-row",
                              f"provider {name} declares {key}: the release door is probed, "
                              "never declared — ask the engine, do not read it here")
            raise Verdict(BAD_ROW, "bad-row",
                          f"provider {name} declares a key outside {{family, tier}}: {key}")
    family = row.get("family")
    if not isinstance(family, str) or not family.strip():
        raise Verdict(BAD_ROW, "bad-row",
                      f"provider {name} declares no family, or a family that is not a string")
    tier = row.get("tier")
    if isinstance(tier, bool) or not isinstance(tier, int):
        raise Verdict(BAD_ROW, "bad-row",
                      f"provider {name} declares tier {tier!r}, not an integer 0..3")
    if tier not in TIERS:
        raise Verdict(BAD_ROW, "bad-row",
                      f"provider {name} declares tier {tier}, outside 0..3")
    return family.strip(), tier


def cmd_resolve(args):
    row = row_for(load_engines(args.file), args.provider)
    family, tier = family_tier(row, args.provider)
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
    p.add_argument("--file", default=None, help="default $PIBAR_ENGINES_JSON or ~/.pi/agent/engines.json")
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
