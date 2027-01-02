#!/usr/bin/env python3
"""Read the conductor's SD role profile and answer what the leg's command line is.

The conductor interprets the profile JSON ITSELF (docs/decisions.md):
the leg's tools, extensions, thinking level and prompt are declared once, in a profile,
and the launch line is derived from that declaration rather than typed into `bin/pibar`.
The profile's HOME is this repo's `profiles/sd.json`, not a per-box
config file: conductor policy that rides per-box config is shipped to every box
that pulls the home repo, including the box that runs no conductor, and it makes a
conductor change a per-box commit. `PIBAR_DELEGATOR` overrides the path, `--file` the
path for one call. The paths INSIDE the file are RELATIVE to the file's own directory
(`../extensions/x.ts`, `reviewer.md`) and resolved here into the absolute paths
`pi --extension` and `--append-system-prompt` take: a shipped profile that baked a
checkout path would name a box, and the box that pulls this repo would edit the file to
restore its own paths — the failure this header's first paragraph refuses. An absolute
path still passes through untouched (a fixture or an out-of-tree file names its own home).
A prompt file that is gone fails here (exit 2, so `ask` refuses before anything stops);
an extension path that is gone is pi's to complain about at launch.
What the trial changes is the SHAPE of the launch, not the policy: the
`delegate` tool runs its child with `--print --mode json --no-session`, and the trial
runs SD interactively in a tmux window (Decided 7), so the headless flags are dropped
and everything else is the same surface, plus `finish`.

WHAT IS NOT READ FROM THE PROFILE: the model and the provider. A `model` key names a
provider this box may not be allowed to reach — the trial's one silent failure is a
leg that ran on the remote box and measured nothing — so the leg's provider and model
come from the record and from `/v1/models` after the engine is ready, and the
conductor prints the resolved triple. A profile that starts naming a model into this
argv is the bug, not the feature.

The one model-shaped thing a profile MAY carry is `thinkingByModel`: a lookup from a
RESOLVED served id (the `--model` value the caller already picked off the port) to a
thinking level for this role. It never selects a model — an id that misses the map
falls through to the role's `thinking`, and a call with no `--model` (a precheck, a
chained resume whose birth model pi restores itself) never consults it. Precedence:
`--thinking` on the call, then the map entry for `--model`, then the role's
`thinking`. A level outside pi's set is refused (exit 2), never handed to pi to
clamp upward silently. This is the delegate's own per-model table; pi's
`settings.json` `modelThinkingLevels` stays the human session's.

Usage:
  profile.py argv     --role R [--file P] [--extra-tool T] [--extra-extension P] [--model M] [--thinking L]  pi args, shell-quoted
  profile.py deadline --role R [--file P]                                        seconds, or empty
  profile.py shape    --role R [--file P]                                        the role's shape program, resolved; empty when undeclared
  profile.py roles    [--file P]                                                 one per line

`argv` prints ONE line of shell-quoted tokens, because its caller is a shell script
that types them into a pane: quoting them here, where the tokens are still a list, is
the one place it can be done correctly. Exit 2 with the reason on stderr: a missing
file, an unknown role, a profile that is null, or a prompt file that does not exist. A
leg launched on a half-read profile is a leg whose surface nobody chose.
"""

import json
import os
import shlex
import sys

# Repo-relative, not a home path: the profile is shipped with the conductor, so the
# default follows the checkout instead of naming a box. `realpath`, not `abspath`: run
# through a symlink, `abspath` would aim the default at the LINK's directory — the same
# reason `bin/pibar` resolves `$0` through its links before it derives `$LIB`.
DEFAULT = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))),
                       "profiles", "sd.json")


def die(msg):
    print(f"profile.py: {msg}", file=sys.stderr)
    raise SystemExit(2)


def load(path):
    try:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
    except FileNotFoundError:
        die(f"no profile file at {path}")
    except ValueError as exc:
        die(f"cannot parse {path}: {exc}")
    return doc.get("profiles") or {}


def resolve_path(path, base):
    """A profile path relative to the profile file's own directory, absolute kept.

    The profile ships inside the checkout and names its siblings (`../extensions/…`,
    `reviewer.md`); the launch line needs absolute paths, so they are resolved here,
    against the REAL directory of the profile file — through a symlinked launcher the
    siblings sit with the checkout, not with the link (the same `realpath` rule as
    DEFAULT)."""
    path = str(path)
    if os.path.isabs(path):
        return path
    return os.path.normpath(os.path.join(base, path))


def profile(doc, role):
    if role not in doc:
        die(f"no profile for role {role!r} (have: {', '.join(sorted(doc)) or 'nothing'})")
    prof = doc[role]
    if not isinstance(prof, dict):
        die(f"role {role!r} has no profile yet ({doc[role]!r}) — it is a declared role, "
            "not a runnable one")
    return prof


# pi's thinking levels (docs/cli.md `--thinking`): the same set `bin/pibar`'s
# `is_thinking_level` guards. One set, two readers — a level in neither is a typo,
# and a level in only one is a launch pi clamps and nobody chose.
LEVELS = ("off", "minimal", "low", "medium", "high", "xhigh", "max")


def check_level(value, where):
    if value not in LEVELS:
        die(f"{where} names thinking level {value!r} — pi's set is: {', '.join(LEVELS)}")
    return value


def flag(name):
    return name if name.startswith("--") else f"--{name}"


def take(argv, name):
    """Pop `--name VALUE` out of argv, returning None when absent."""
    if name in argv:
        i = argv.index(name)
        if i + 1 >= len(argv):
            die(f"{name} needs a value")
        argv.pop(i)
        return argv.pop(i)
    return None


def main(argv):
    if len(argv) < 2:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        return 2
    cmd, rest = argv[1], list(argv[2:])
    path = take(rest, "--file") or os.environ.get("PIBAR_DELEGATOR") or DEFAULT
    # The directory relative profile paths hang off: the file's real dir, so a
    # symlinked --file still finds its siblings next to the checkout.
    base = os.path.dirname(os.path.realpath(path))
    role = take(rest, "--role")
    if cmd != "roles" and not role:
        die(f"`{cmd}` needs --role")
    doc = load(path)

    if cmd == "roles":
        if rest:
            die(f"unknown argument {rest[0]!r}")
        for name, prof in doc.items():
            if isinstance(prof, dict):
                print(name)
        return 0

    prof = profile(doc, role)

    if cmd == "deadline":
        if rest:
            die(f"unknown argument {rest[0]!r}")
        ms = prof.get("deadlineMs")
        print(int(ms / 1000) if isinstance(ms, (int, float)) and ms > 0 else "")
        return 0

    if cmd == "shape":
        # The RESULT rule is the ROLE's: the profile names the program that owns its
        # shape, resolved like every other profile path. Empty when the profile
        # declares none — the conductor's default (the reviewer's program) is the
        # conductor's to apply, not this reporter's to invent. Declared-but-gone
        # dies HERE, so `ask` refuses before anything stops — the prompt file's rule.
        if rest:
            die(f"unknown argument {rest[0]!r}")
        shape = prof.get("shape")
        if not shape:
            print("")
            return 0
        path = resolve_path(shape, base)
        if not os.path.isfile(path):
            die(f"role {role!r} names a shape program that does not exist: {path}")
        print(path)
        return 0

    if cmd == "tools":
        # The allowlist alone, extras merged by the SAME rule `argv` merges them by —
        # a second opinion about one list is how the two answers drift. The chain
        # guard compares it against what a resumed session's transcript
        # DECLARED (`session.py tools`), so the two name one surface in one order.
        tools = [str(t) for t in prof.get("tools") or []]
        while True:
            extra_tool = take(rest, "--extra-tool")
            if extra_tool is None:
                break
            if extra_tool not in tools:
                tools.append(extra_tool)
        if rest:
            die(f"unknown argument {rest[0]!r}")
        print(",".join(tools))
        return 0

    if cmd != "argv":
        die(f"unknown command {cmd!r}")

    tools = [str(t) for t in prof.get("tools") or []]
    extensions = [resolve_path(e, base) for e in prof.get("extensions") or []]
    while True:
        extra_tool = take(rest, "--extra-tool")
        if extra_tool is None:
            break
        # A tool the profile does not list is not a tool the leg can call: `--tools` is
        # an ALLOWLIST, so `finish` — the one tool that ends the leg — has to be in it.
        if extra_tool not in tools:
            tools.append(extra_tool)
    while True:
        extra_ext = take(rest, "--extra-extension")
        if extra_ext is None:
            break
        if extra_ext not in extensions:
            extensions.append(extra_ext)
    model = take(rest, "--model")
    invoked = take(rest, "--thinking")
    if rest:
        die(f"unknown argument {rest[0]!r}")

    # The thinking level, resolved once here: the call's `--thinking`, then the
    # role's `thinkingByModel` entry for the resolved `--model` id, then the role's
    # `thinking`. Every level the role declares is checked, map entries included,
    # so a bad entry fails the PRECHECK too — not only the launch that hits it.
    # A map entry that misses (or no `--model` at all) is a fall-through, not an
    # error: most models have no entry, and that is the normal case.
    by_model = prof.get("thinkingByModel")
    if by_model is not None and not isinstance(by_model, dict):
        die(f"role {role!r} declares thinkingByModel as {by_model!r} — "
            "a map from served id to thinking level")
    for key, level in (by_model or {}).items():
        check_level(level, f"role {role!r} thinkingByModel[{key!r}]")
    if invoked is not None:
        thinking = check_level(invoked, "--thinking")
    elif model is not None and by_model and model in by_model:
        thinking = by_model[model]
    elif prof.get("thinking"):
        thinking = check_level(prof["thinking"], f"role {role!r} thinking")
    else:
        thinking = None

    out = []
    if thinking:
        out += ["--thinking", str(thinking)]
    if tools:
        out += ["--tools", ",".join(tools)]
    for ext in extensions:
        out += ["--extension", str(ext)]
    for skill in prof.get("skills") or []:
        out += ["--skill", str(skill)]
    prompt = prof.get("prompt")
    if prompt:
        prompt = resolve_path(prompt, base)
        if not os.path.isfile(prompt):
            die(f"role {role!r} names a prompt file that does not exist: {prompt}")
        out += ["--append-system-prompt", prompt]
    print(" ".join(shlex.quote(str(token)) for token in out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
