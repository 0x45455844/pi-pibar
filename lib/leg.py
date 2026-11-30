#!/usr/bin/env python3
"""A leg's provider triple, resolved from pi's `models.json` — read-only.

Before this, pibar knew exactly one provider: the one whose `*-ctl` it shelled out
to for a key, on the one port in `$PORT`. "Which provider is THIS leg" was not a
question the conductor could ask. `models.json` is what pi itself reads, and it
already declares everything a leg is made of — host and port in `baseUrl`, the
credential as a COMMAND in `apiKey`, the `api`, and the model rows. This resolves
that declaration and nothing else: no state, no swap, no engine verb, no key
minted, nothing written.

Usage:
  leg.py resolve    --provider P [--model M]   -> provider/host/port/key_cmd/model/api
  leg.py key        --provider P [--model M]   -> the key, from the provider's OWN command
  leg.py providers                             -> the declared provider names, one per line
  leg.py models      --provider P             -> the declared model ids, one per line
  leg.py transition --em-provider P --ed-provider Q [--em-weights W] -> transition/reason/triple

Common options:
  --file F     the declaration file. Default `$PIBAR_MODELS_JSON`, else
               `$PI_CODING_AGENT_DIR/models.json`, else `~/.pi/agent/models.json` —
               the resolution `splash-ctl` and `strata-ctl` already use, so pibar,
               pi and the launchers read ONE file. The seam is a FILE path; the
               agent-dir variable is a directory, and only that one. A leading `~`
               is expanded here, for the passed `--file` and the default alike, so
               one seam value is one path however it arrives.
  --timeout S  (`key` only) how long the key command may take   10

Verdicts, each its own exit code and its own word. `refused` and `nobody home`
being ONE answer is the SU3 failure shape, so nothing here collapses two of them:

  2 bad-call           the command line is wrong (argparse's own code)
  3 no-file            no models.json there, or not JSON, or no `providers` object
  4 no-provider        that name is not declared — the declared names are printed
  5 no-baseUrl         declared, but no `baseUrl` that splits into host and port
  6 no-model           no such model row under that provider — the ids are printed
  7 key-refused        the provider's own key command failed, or printed nothing
  8 resolver-missing   the provider declares no `!command` key: nothing to ask
  9 key-timeout        the key command never answered
 10 door-unprobed      the pair needs the `unload` door and nobody asked the engine
 11 no-door            the engine was asked and it does not have the door
 12 door-word          `--em-weights` is not one of the four words `engine.py weights` prints

`transition` is the derivation of PM1.c (docs/transition.md): given the two declared legs, it
answers `restart`, `unload`, or `none`, plus the reason. It is READ-ONLY like the rest of this
file — it opens no socket and mints no key — and that is why the door fact is a FLAG RATHER
THAN A PROBE: `--em-weights` carries in what `engine.py weights` answered about EM, and a
pair that needs the door without that flag is REFUSED (`door-unprobed`) rather than assumed.
A caller that forgets to probe therefore fails loudly instead of silently booking an `unload`
against an engine that cannot release its weights. The five lines of the derivation, in order:

```
same_engine = EM.host==ED.host and EM.port==ED.port      # verbatim; localhost != 127.0.0.1
local(h)    = h in $PIBAR_LOCAL_HOSTS                    # default: localhost 127.0.0.1 ::1
restart  if same_engine
none     if not local(ED.host)                           # another box: pibar owns no engine there
unload   if local(ED.host) and not same_engine           # needs the door below
refuse naming `unload`  if the door is not there         # invariant 3: name the missing door
```

Hosts are compared VERBATIM, and `PIBAR_LOCAL_HOSTS` membership is verbatim too: a URL cannot
say which machine it names, so the seam is the operator's ruling on that, spelled the way the
declaration spells it. A host that needs to be local and is not in the seam is `none`, which
is the safe direction — pibar issues no engine verbs at all.

`key_cmd` is the DECLARATION with the `!` dropped, verbatim — `$HOME` and all. It
is printed for a human and for a log line, so `resolve` never executes it and
never expands it; `key` is the verb that runs it, through `/bin/sh -c`, which is
how pi runs it too (the `$HOME` in the string is expanded by THAT shell, not by
whoever read the file). A provider whose `apiKey` is a literal is refused with
`resolver-missing`: a key on this box is a command reference (docs/repo-split.md
pins zero literals), and the verb whose output gets quoted into a log is not the
one that prints a secret.

The host comes back verbatim — `localhost` and `127.0.0.1` are one socket and two
strings to a cache namespace, a CORS check, and whoever reads the log.
"""

import argparse
import json
import os
import subprocess
import sys
from urllib.parse import urlsplit

BAD_CALL = 2
NO_FILE = 3
NO_PROVIDER = 4
NO_BASEURL = 5
NO_MODEL = 6
KEY_REFUSED = 7
NO_RESOLVER = 8
KEY_TIMEOUT = 9
DOOR_UNPROBED = 10
NO_DOOR = 11
DOOR_WORD = 12

FIELDS = ("provider", "host", "port", "key_cmd", "model", "api")

# The default answer to "which machines is this box". `PIBAR_LOCAL_HOSTS` exists because
# `localhost:8000` and `100.90.65.49:8100` are one shape and two obligations, and it is what
# makes the remote arm testable on one machine: the seam is how a test says which host string
# names this box.
LOCAL_DEFAULT = ("localhost", "127.0.0.1", "::1")
# The four words `engine.py weights` prints. `unknown` is in the list because it is a legal
# ANSWER and an illegal door: the caller may hand it in, and the derivation refuses on it.
DOOR_WORDS = ("resident", "released", "restoring", "unknown")


def local_hosts():
    """The hosts this box owns, from the seam; the three loopbacks when the seam says nothing.

    Whitespace or commas separate them, and an unset seam is the default. A seam of SPACES is
    an unset seam, not an empty one: `PIBAR_LOCAL_HOSTS=""` from a shell that means "nothing is
    local" is indistinguishable from a seam nobody set, so say "nothing is local" by naming a
    host that is not one (`PIBAR_LOCAL_HOSTS=nowhere`), which is also honest in a log line.
    """
    seam = (os.environ.get("PIBAR_LOCAL_HOSTS") or "").strip()
    if not seam:
        return list(LOCAL_DEFAULT)
    return seam.replace(",", " ").split()


class Verdict(Exception):
    """A named refusal. The word is the verdict, the detail says WHICH one."""

    def __init__(self, code, word, detail):
        super().__init__(f"{word}: {detail}")
        self.code, self.word, self.detail = code, word, detail


def models_path():
    """The one declaration file, resolved the way the box's ctls resolve it.

    `PIBAR_MODELS_JSON` is a FILE and `PI_CODING_AGENT_DIR` is a DIRECTORY, and that
    is the whole rule: `bin/pibar` builds the same value with the same two names, so
    the shell's `--file` and this default cannot disagree about what the seam holds.
    """
    seam = (os.environ.get("PIBAR_MODELS_JSON") or "").strip()
    if seam:
        return os.path.expanduser(seam)
    agent = (os.environ.get("PI_CODING_AGENT_DIR") or "").strip() or "~/.pi/agent"
    return os.path.join(os.path.expanduser(agent), "models.json")


def load_providers(path):
    try:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
    except FileNotFoundError:
        raise Verdict(NO_FILE, "no-file", f"no models.json at {path}")
    except OSError as exc:
        raise Verdict(NO_FILE, "no-file",
                      f"models.json at {path} is not readable: {exc.strerror or exc}")
    except (ValueError, UnicodeDecodeError) as exc:
        raise Verdict(NO_FILE, "no-file", f"models.json at {path} is not JSON: {exc}")
    if not isinstance(doc, dict) or not isinstance(doc.get("providers"), dict):
        raise Verdict(NO_FILE, "no-file", f"{path} declares no `providers` object")
    return doc["providers"]


def provider_row(providers, name):
    row = providers.get(name)
    if not isinstance(row, dict):
        declared = " ".join(sorted(k for k, v in providers.items() if isinstance(v, dict)))
        raise Verdict(NO_PROVIDER, "no-provider",
                      f"provider {name} is not declared; declared: {declared or '(none)'}")
    return row


def split_base(base, where):
    """`http://localhost:8100/v1` -> (`localhost`, `8100`), the host VERBATIM.

    `urlsplit().hostname` lowercases, so the netloc is cut by hand: the spelling in
    the declaration is the spelling a leg is asked to answer to.
    """
    if not isinstance(base, str) or not base.strip():
        raise Verdict(NO_BASEURL, "no-baseUrl", f"{where} declares no baseUrl")
    base = base.strip()
    try:
        parts = urlsplit(base)
    except ValueError as exc:
        raise Verdict(NO_BASEURL, "no-baseUrl", f"{where} baseUrl {base} does not parse: {exc}")
    scheme = (parts.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise Verdict(NO_BASEURL, "no-baseUrl",
                      f"{where} baseUrl {base} is not an http(s) URL")
    netloc = parts.netloc
    if "@" in netloc:
        netloc = netloc.rsplit("@", 1)[1]  # a userinfo is not part of the host
    host, port, rest = netloc, "", ""
    if netloc.startswith("["):  # IPv6: [::1]:8080
        end = netloc.find("]")
        if end == -1:
            raise Verdict(NO_BASEURL, "no-baseUrl", f"{where} baseUrl {base} has no closing ]")
        host, rest = netloc[: end + 1], netloc[end + 1:]
        if rest.startswith(":"):
            port = rest[1:]
    elif ":" in netloc:
        host, _, port = netloc.rpartition(":")
    if not host:
        raise Verdict(NO_BASEURL, "no-baseUrl", f"{where} baseUrl {base} names no host")
    if not port:
        port = "80" if scheme == "http" else "443"
    if not port.isdigit():
        raise Verdict(NO_BASEURL, "no-baseUrl", f"{where} baseUrl {base} port {port} is not a number")
    return host, port


def model_id(row, want, where):
    rows = row.get("models")
    ids = [m["id"] for m in rows if isinstance(m, dict) and isinstance(m.get("id"), str) and m["id"]] \
        if isinstance(rows, list) else []
    if not ids:
        raise Verdict(NO_MODEL, "no-model", f"{where} declares no model row")
    if want is None:
        return ids[0]
    if want not in ids:
        raise Verdict(NO_MODEL, "no-model",
                      f"{where} does not declare model {want}; declared: {' '.join(ids)}")
    return want


def key_cmd(row, where):
    """The provider's OWN key command, `!` dropped, unexpanded and unexecuted."""
    declared = row.get("apiKey")
    if not isinstance(declared, str) or not declared.strip():
        raise Verdict(NO_RESOLVER, "resolver-missing",
                      f"{where} declares no apiKey — nothing to ask for a key")
    declared = declared.strip()
    if not declared.startswith("!"):
        raise Verdict(NO_RESOLVER, "resolver-missing",
                      f"{where} declares a literal key, not a `!command`; a key on this box "
                      "is a command reference and this verb's output is quoted into a log")
    cmd = declared[1:].strip()
    if not cmd:
        raise Verdict(NO_RESOLVER, "resolver-missing",
                      f"{where} declares `!` and no command after it")
    return cmd


def resolve(args):
    row = provider_row(load_providers(args.file), args.provider)
    host, port = split_base(row.get("baseUrl"), args.provider)
    cmd = key_cmd(row, args.provider)
    model = model_id(row, args.model, args.provider)
    api = row.get("api") if isinstance(row.get("api"), str) else ""
    values = {"provider": args.provider, "host": host, "port": port,
              "key_cmd": cmd, "model": model, "api": api}
    for field in FIELDS:
        print(f"{field}={values[field]}")
    return 0


def cmd_key(args):
    """Run the provider's own `apiKey` command and print the key it answers with.

    pi hands that string to `/bin/sh -c` on EVERY request, so this does too: the
    `$HOME` in the declaration is expanded by that shell. A non-zero exit is
    `key-refused` and the command's STDERR is what gets quoted — its stdout is
    where a key would have been.
    """
    row = provider_row(load_providers(args.file), args.provider)
    cmd = key_cmd(row, args.provider)
    model_id(row, args.model, args.provider)  # a leg naming an undeclared model is refused here too
    try:
        proc = subprocess.run(["/bin/sh", "-c", cmd], capture_output=True, text=True,
                              timeout=args.timeout)
    except subprocess.TimeoutExpired:
        raise Verdict(KEY_TIMEOUT, "key-timeout",
                      f"{args.provider}'s key command did not answer within {args.timeout:g} s")
    except OSError as exc:
        raise Verdict(KEY_REFUSED, "key-refused",
                      f"{args.provider}'s key command could not run: {exc.strerror or exc}")
    if proc.returncode != 0:
        why = (proc.stderr or "").strip().splitlines()
        raise Verdict(KEY_REFUSED, "key-refused",
                      f"{args.provider}'s key command exited {proc.returncode}"
                      + (f": {why[0][:160]}" if why else ""))
    lines = [ln.strip() for ln in (proc.stdout or "").splitlines() if ln.strip()]
    if not lines:
        raise Verdict(KEY_REFUSED, "key-refused",
                      f"{args.provider}'s key command exited 0 and printed no key")
    sys.stdout.write(lines[0] + "\n")
    return 0


def cmd_providers(args):
    for name in sorted(k for k, v in load_providers(args.file).items() if isinstance(v, dict)):
        print(name)
    return 0


def cmd_models(args):
    """The declared model ids of ONE provider, one per line — the declaration read, nothing
    else. The identity matcher reads this: a single-model provider confirms on the served
    row, so the count is the whole question and it is read here, not guessed at a call site."""
    row = provider_row(load_providers(args.file), args.provider)
    rows = row.get("models")
    ids = [m["id"] for m in rows if isinstance(m, dict) and isinstance(m.get("id"), str) and m["id"]] \
        if isinstance(rows, list) else []
    for i in ids:
        print(i)
    return 0


def cmd_transition(args):
    """Which transition this PAIR of declared legs implies, and why.

    Derived from the two declarations and the local-hosts seam, never from a per-provider
    caps table: the menu is ED x MD and a table would be a second, stale-able copy of what the
    declarations and the engine already say (docs/transition.md).
    """
    providers = load_providers(args.file)
    em_row = provider_row(providers, args.em_provider)
    ed_row = provider_row(providers, args.ed_provider)
    em_host, em_port = split_base(em_row.get("baseUrl"), args.em_provider)
    ed_host, ed_port = split_base(ed_row.get("baseUrl"), args.ed_provider)
    hosts = local_hosts()

    door = (args.em_weights or "").strip()
    if door and door not in DOOR_WORDS:
        raise Verdict(DOOR_WORD, "door-word",
                      f"--em-weights {door} is not one of {' '.join(DOOR_WORDS)} — the words "
                      "`engine.py weights` prints; pass nothing if the door was never probed")

    values = {"transition": "", "reason": "", "em_host": em_host, "em_port": em_port,
              "ed_host": ed_host, "ed_port": ed_port, "door": door}
    if em_host == ed_host and em_port == ed_port:
        values["transition"] = "restart"
        values["reason"] = (f"EM and ED are one socket ({em_host}:{em_port}): one engine, "
                            "weights swapped")
    elif ed_host not in hosts:
        values["transition"] = "none"
        values["reason"] = (f"ED is on another box ({ed_host}:{ed_port} is not local "
                            f"[PIBAR_LOCAL_HOSTS: {' '.join(hosts)}]): pibar drives no engine "
                            "there and EM does not move")
    else:
        # `unload` is the only transition that acts on EM's engine, so it is the only one that
        # asks whether EM's box is one pibar can act on at all. EM is local by construction in
        # PM1.c (`ask` refuses another EM provider), which is WHY this is a refusal and not a
        # fourth derivation: an EM this conductor cannot drive has no door to open here.
        if em_host not in hosts:
            raise Verdict(NO_DOOR, "no-door",
                          f"the transition `unload` releases EM's weights and EM is declared on "
                          f"{em_host}:{em_port}, which is not local "
                          f"[PIBAR_LOCAL_HOSTS: {' '.join(hosts)}] — pibar drives no engine there")
        if not door:
            raise Verdict(DOOR_UNPROBED, "door-unprobed",
                          f"the transition `unload` needs EM's release door and nobody asked "
                          f"EM's engine: run `engine.py weights --host {em_host} --port "
                          f"{em_port}` and pass it as --em-weights, or the pair books an "
                          "unload against an engine that may not have the door")
        if door == "unknown":
            raise Verdict(NO_DOOR, "no-door",
                          f"the transition `unload` needs EM's release door and EM's engine "
                          f"({em_host}:{em_port}) does not answer for weights it could give "
                          "back — the door is not there, so EM cannot get out of ED's way")
        values["transition"] = "unload"
        values["reason"] = (f"ED is local ({ed_host}:{ed_port}) and not the EM socket "
                            f"({em_host}:{em_port}): EM releases its weights ({door}), ED's "
                            "owner starts ED, and the next request to EM restores them")

    for field in ("transition", "reason", "em_host", "em_port", "ed_host", "ed_port", "door"):
        print(f"{field}={values[field]}")
    return 0


VERBS = {"resolve": resolve, "key": cmd_key, "providers": cmd_providers,
         "models": cmd_models, "transition": cmd_transition}


def main(argv=None):
    ap = argparse.ArgumentParser(prog="leg.py", description=__doc__.split("\n")[2])
    sub = ap.add_subparsers(dest="verb", required=True)
    for verb in ("resolve", "key"):
        p = sub.add_parser(verb, help="resolve a declared provider into its leg triple")
        p.add_argument("--provider", required=True)
        p.add_argument("--model", default=None, help="a declared row; default the first")
        p.add_argument("--file", default=None, help="default $PIBAR_MODELS_JSON or ~/.pi/agent/models.json")
        if verb == "key":
            p.add_argument("--timeout", type=float, default=10.0)
    sub.add_parser("providers", help="the declared provider names").add_argument(
        "--file", default=None)
    p = sub.add_parser("models", help="the declared model ids of one provider")
    p.add_argument("--provider", required=True)
    p.add_argument("--file", default=None, help="default $PIBAR_MODELS_JSON or ~/.pi/agent/models.json")
    tr = sub.add_parser("transition",
                        help="derive the EM transition from the two declared legs")
    tr.add_argument("--em-provider", required=True)
    tr.add_argument("--ed-provider", required=True)
    tr.add_argument("--em-weights", default=None,
                    help="what `engine.py weights` answered about EM; required for `unload`")
    tr.add_argument("--file", default=None, help="default $PIBAR_MODELS_JSON or ~/.pi/agent/models.json")
    args = ap.parse_args(argv)
    # `~` is expanded HERE, once, for every path this file opens — the passed `--file`
    # and the default alike. `bin/pibar` hands it the seam value verbatim (a shell does
    # NOT expand a leading `~` in a variable assignment), so expanding only the default
    # would give one seam value two paths depending on who looked.
    args.file = os.path.expanduser(args.file or models_path())
    try:
        return VERBS[args.verb](args)
    except Verdict as verdict:
        sys.stderr.write(f"leg.py: {verdict.word}: {verdict.detail}\n")
        return verdict.code


if __name__ == "__main__":
    sys.exit(main())
