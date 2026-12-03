#!/usr/bin/env python3
"""The two facts about a pi session that a leg owes its own return.

  tools        FILE                    the tool names the session DECLARED, comma-joined
  warm-return  FILE [--min-cached N] whether the FIRST request after the LAST return
                                      line came back warm (the leg that just ran)

WHY `tools` EXISTS (LM1b2). pi rebuilds the system prompt for every request, and the
`<tools>` and `<rules>` sections follow the ACTIVE TOOL ORDER — so the head of the prompt is
a function of that order. A fresh `pi` process and a resumed one do not enumerate the same
order: the resume path restores the loadout from the transcript's tool DELTAS
(`toolsAdded`/`toolsRemoved`), and a tool that was already there when the session was created
carries no delta, so it comes back in registry order instead of the order the session started
in. Measured on this box, every resumed session's head then differs from every cached prefix
at the same place — the engine reuses 4,160 tokens and re-prefills the rest (TTFT 35.5 s on a
63,706-token return against 0.7 s warm), and the SECOND return is warm because the transcript
has by then adopted the flipped order.

The pin is an explicit `--tools` allowlist on the resume line: pi treats a plain list as a
SET (it matches names, it does not order by them) and, more to the point, an explicit list
skips the transcript-restore path entirely, so the resumed process enumerates the order a
fresh one does. The set is read from the session's OWN last `<tools>` section — the loadout
it actually ran with — and never guessed: no file, no section, no flag on the resume line.

`warm-return` is the gate as a number, not a story. pi records what the provider reported on
every assistant message (`usage.input`, `usage.cacheRead`), so "did the return come back
warm" reads off the session file; no engine log, no clock correlation, no reading of a
`reuse ended:` clause. Exit codes follow the pibar convention: 1 is the only verdict, 2 is a
bad call, 3 is this script failing.

Usage:
  session.py tools        FILE          -> "read,bash,edit,..." (empty line = nothing known)
  session.py warm-return  FILE [--min-cached N]
      -> "input=63706 cached=0 verdict=cold"      exit 1  (N default 1)
      -> "input=63706 cached=61568 verdict=warm"  exit 0
"""

import json
import sys

# The two opening messages pibar types when a leg ends (reopen_cmd): one per mode outcome.
# A return line is the seam — the request that follows it is the one the gate is about.
RETURN_MARKS = ("Read the delegate RESULT at", "The delegate leg left no RESULT")


def die(msg, code=2):
    sys.stderr.write(f"session.py: {msg}\n")
    raise SystemExit(code)


def entries(path):
    """Every parseable JSONL entry, in file order. A torn line is skipped, not fatal: a
    session file is being appended to while a leg reads it."""
    try:
        fh = open(path, encoding="utf-8", errors="replace")
    except OSError as exc:
        die(f"cannot read {path}: {exc.strerror or exc}")
    with fh:
        for raw in fh:
            raw = raw.strip()
            if not raw:
                continue
            try:
                yield json.loads(raw)
            except ValueError:
                continue


def tool_names(section):
    """The names of a `<tools>` section, in the order it lists them."""
    names = []
    for line in section.split("\n"):
        if not line.startswith("- "):
            continue
        name = line[2:].split(":", 1)[0].strip()
        if name:
            names.append(name)
    return names


def text_of(message):
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict))
    return ""


def cmd_tools(argv):
    if not argv:
        die("tools needs a session file")
    path = argv[0]
    names = []
    for entry in entries(path):
        message = entry.get("message") or {}
        if message.get("role") != "system":
            continue
        section = (message.get("sections") or {}).get("tools")
        if section:
            names = tool_names(section)  # the LAST one is the loadout it runs with now
    print(",".join(names))
    return 0


def cmd_warm_return(argv):
    min_cached = 1
    path = None
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--min-cached":
            if i + 1 >= len(argv):
                die("--min-cached wants a number")
            try:
                min_cached = int(argv[i + 1])
            except ValueError:
                die(f"--min-cached is not a number: {argv[i + 1]}")
            i += 2
            continue
        if path is not None:
            die(f"unexpected argument: {arg}")
        path = arg
        i += 1
    if path is None:
        die("warm-return needs a session file")

    seam = -1          # index of the LAST return line (a session can host several legs)
    rows = []          # (role, text, usage) in file order
    for entry in entries(path):
        message = entry.get("message") or {}
        role = message.get("role")
        if role not in ("user", "assistant"):
            continue
        rows.append((role, text_of(message), message.get("usage") or {}))
    for index, (role, text, _) in enumerate(rows):
        if role == "user" and text.startswith(RETURN_MARKS):
            seam = index
    if seam < 0:
        die(f"{path} holds no pibar return line — nothing to gate")
    for role, _, usage in rows[seam + 1:]:
        if role != "assistant":
            continue
        # The FIRST assistant message after the seam is the gate's request, and it is the
        # only one this command will answer for. Shopping forward for a turn that did report
        # tokens would read a later, warm turn as the return's own — the exact false pass a
        # gate cannot afford. An aborted turn (no usage, or zero input) is no evidence: say
        # so and leave the verdict unasked.
        if not usage or usage.get("input", 0) == 0:
            die("the first assistant message after the return line reports no input — that "
                "turn never asked, so the return has no measurement to gate")
        cached = usage.get("cacheRead", 0)
        verdict = "warm" if cached >= min_cached else "cold"
        print(f"input={usage.get('input', 0)} cached={cached} verdict={verdict}")
        return 0 if verdict == "warm" else 1
    die("no assistant message after the return line — the resumed session has not answered yet")


def main():
    if len(sys.argv) < 2:
        die(__doc__.strip().split("\n")[0])
    command, rest = sys.argv[1], sys.argv[2:]
    if command in ("-h", "--help"):
        sys.stdout.write(__doc__)
        return 0
    try:
        return {"tools": cmd_tools, "warm-return": cmd_warm_return}[command](rest)
    except KeyError:
        die(f"unknown command: {command}")


if __name__ == "__main__":
    raise SystemExit(main())
