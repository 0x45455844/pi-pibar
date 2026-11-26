#!/usr/bin/env python3
"""Read a pi-delegator profile and answer what the SD leg's command line is.

The conductor interprets the profile JSON ITSELF (spike P3, notes/trial-machinery.md):
one policy source for the delegate surface, so a role's tools, extensions, thinking
level and prompt are not written down twice — once for the `delegate` tool and once
for the pane. What the trial changes is the SHAPE of the launch, not the policy: the
`delegate` tool runs its child with `--print --mode json --no-session`, and the trial
runs SD interactively in a tmux window (Decided 7), so the headless flags are dropped
and everything else is the same surface, plus `finish`.

WHAT IS NOT READ FROM THE PROFILE: the model and the provider. `model` there names a
provider this box may not be allowed to reach — the trial's one silent failure is a
leg that ran on the remote box and measured nothing — so the leg's provider and model
come from the record and from `/v1/models` after the engine is ready, and the
conductor prints the resolved triple. A profile that starts naming a model into this
argv is the bug, not the feature.

Usage:
  profile.py argv     --role R [--extra-tool T] [--extra-extension P]   pi args, shell-quoted
  profile.py deadline --role R                                         seconds, or empty
  profile.py roles                                                     one per line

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

DEFAULT = os.path.expanduser("~/.pi/agent/pi-delegator.json")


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


def profile(doc, role):
    if role not in doc:
        die(f"no profile for role {role!r} (have: {', '.join(sorted(doc)) or 'nothing'})")
    prof = doc[role]
    if not isinstance(prof, dict):
        die(f"role {role!r} has no profile yet ({doc[role]!r}) — it is a declared role, "
            "not a runnable one")
    return prof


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

    if cmd != "argv":
        die(f"unknown command {cmd!r}")

    tools = [str(t) for t in prof.get("tools") or []]
    extensions = [str(e) for e in prof.get("extensions") or []]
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
    if rest:
        die(f"unknown argument {rest[0]!r}")

    out = []
    thinking = prof.get("thinking")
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
        if not os.path.isfile(str(prompt)):
            die(f"role {role!r} names a prompt file that does not exist: {prompt}")
        out += ["--append-system-prompt", str(prompt)]
    print(" ".join(shlex.quote(str(token)) for token in out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
