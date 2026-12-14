#!/usr/bin/env python3
"""The four facts about a pi session that a leg owes its own return.

  tools        FILE                    the tool names the session DECLARED, comma-joined
  warm-return  FILE [--min-cached N] whether the FIRST request after the LAST return
                                      line came back warm (the leg that just ran)
  chain-warm   FILE [--min-cached N] whether the CHAINED leg's first request came back
                                      warm — the one after the injected brief
  find-session --name NAME [--since EPOCH_US] [--root DIR]
                                      WHERE the leg's session is — the file whose header
                                      carries the id, found by the display name the launch
                                      line gave it (C14 T1: the chain id a later ask
                                      resumes with `--sd-session`)

WHY `tools` IS AN INSPECTOR AND NOT A FLAG. pi rebuilds the system prompt for every
request and the `<tools>` and `<rules>` sections follow the ACTIVE TOOL ORDER, so the head of
the prompt is a function of that order — and the order a session RECORDS is a race across
launches: this box's two interactive sessions recorded `delegate,codemode` and
`codemode,delegate`. A head that misses the cache is expensive (measured: 4,160 tokens reused
of a 63,706-token return, TTFT 35.5 s against 0.7 s warm) and only the FIRST return pays,
because the transcript adopts whatever order it resumed with.

An explicit `--tools` allowlist on the resume line was built to pin that order and was
MEASURED DEAD: a `-p` resume inherits the order its transcript recorded WITH OR WITHOUT the
flag and writes no tools/rules patch either way, and the wire order follows the process's own
registry/activation order rather than the order of any list — reordering the active tools
before the request moves no payload byte. So the resume line carries no loadout flag and this
subcommand has no launcher caller. The head is fixed in the PAYLOAD instead: the pi-home
extension `stable-prompt-head.ts` rewrites `<tools>`, the per-tool `<rules>` bullets and the
request's tool array into one canonical order at `before_provider_request` (measured: four
launch modes render one head hash, and a `--tools` fresh run's first request hits the bare-run
cache 8,064/8,064; without the extension the same request reuses 5,120 of ~8k — the partial
reuse that was the bug). pibar's job is only not to pretend otherwise.

What `tools` is for, then: reading a transcript for what a session DECLARED, answered from the
session's OWN last `<tools>` section — the head its cached prefix was built under — and never
guessed: no file, no section, no flag.

`warm-return` is the gate as a number, not a story. pi records what the provider reported on
every assistant message (`usage.input`, `usage.cacheRead`), so "did the return come back
warm" reads off the session file; no engine log, no clock correlation, no reading of a
`reuse ended:` clause. Exit codes follow the pibar convention: 1 is the only verdict, 2 is a
bad call, 3 is this script failing.

`chain-warm` is the same gate on the chain's seam: a `--sd-session` round resumes the prior
leg's session and pibar injects the brief after the resume, so the first request after the
LAST injected brief is the chained leg's own first — and its `cacheRead` says whether the ED
warm-prefilled across the round boundary. The two seams do not overlap (a return line names
the delegate's RESULT, a brief names the job), so pointing either command at the wrong file
is an honest "holds no … line", never a guess.

`find-session` answers WHERE, not whether (C14 T1). The chain id is the SD session's own
id: a later round resumes the session the first one ran (`pi --session <id>`) so the engine
warm-prefills across the round boundary instead of every round being fresh-and-cold — and
the conductor learns the id from the session FILE, because the launch line names the session
(`--name <prefix>-<id>`) and pi assigns the id itself. The name is pi's own key: it appends
a `session_info` entry at startup, and the id rides the header's first line. The scan root
follows the agent-dir rule lib/leg.py and lib/engines.py already carry (--root beats it);
`--since` (epoch µs, the leg's t0) only narrows the scan to files touched during the leg —
the NAME is the key, and request ids are unique, so a file carrying the name IS the leg's
session. Not found is exit 1 with nothing on stdout: an honest absence, and the record
simply carries no sd.session_id.

Usage:
  session.py tools        FILE          -> "read,bash,edit,..." (empty line = nothing known)
  session.py warm-return  FILE [--min-cached N]
      -> "input=63706 cached=0 verdict=cold"      exit 1  (N default 1)
      -> "input=63706 cached=61568 verdict=warm"  exit 0
  session.py chain-warm   FILE [--min-cached N]
      -> "input=87 cached=199800 verdict=warm"    exit 0
      -> "input=200087 cached=0 verdict=cold"     exit 1
  session.py find-session --name NAME [--since EPOCH_US] [--root DIR]
      -> "<id>\t<file>"                           exit 0
      -> (nothing)                                exit 1  (nothing under the root carries it)
"""

import json
import os
import sys

# The two opening messages pibar types when a leg ends (reopen_cmd): one per mode outcome.
# A return line is the seam — the request that follows it is the one the gate is about.
RETURN_MARKS = ("Read the delegate RESULT at", "The delegate leg left no RESULT")

# The brief a chained leg answers, injected after the resume (C14 T2): the conductor types
# the SAME sentence on both rungs, and on the chained rung it rides state/return/msg.<sid>
# for pibar-return.js. The handoff path between "Read" and the mark moves per request; the
# closing sentence is the conductor's one brief_msg tail, so the mark is that tail. The
# first request after the LAST brief line is the chained leg's own first.
CHAIN_MARK = " and do the job it describes. Call finish with the RESULT when it is done."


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


def _gate_first_after_seam(argv, name, seam_match, seam_label, leg_label):
    """The verdict both warmth gates share. `seam_match` picks the seam lines (a return
    line, an injected brief); the LAST one is the gate's seam — a session can host several
    legs, and only the request after the last of them is this gate's. The FIRST assistant
    message after that seam is the request answered for, and the only one: shopping forward
    for a turn that did report tokens would read a later, warm turn as the seam's own — the
    exact false pass a gate cannot afford. An aborted turn (no usage, or zero input) is no
    evidence: say so and leave the verdict unasked."""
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
        die(f"{name} needs a session file")

    seam = -1          # index of the LAST seam line (a session can host several legs)
    rows = []          # (role, text, usage) in file order
    for entry in entries(path):
        message = entry.get("message") or {}
        role = message.get("role")
        if role not in ("user", "assistant"):
            continue
        rows.append((role, text_of(message), message.get("usage") or {}))
    for index, (role, text, _) in enumerate(rows):
        if role == "user" and seam_match(text):
            seam = index
    if seam < 0:
        die(f"{path} holds no {seam_label} — nothing to gate")
    for role, _, usage in rows[seam + 1:]:
        if role != "assistant":
            continue
        if not usage or usage.get("input", 0) == 0:
            die(f"the first assistant message after the {seam_label} reports no input — that "
                f"turn never asked, so the {leg_label} has no measurement to gate")
        cached = usage.get("cacheRead", 0)
        verdict = "warm" if cached >= min_cached else "cold"
        print(f"input={usage.get('input', 0)} cached={cached} verdict={verdict}")
        return 0 if verdict == "warm" else 1
    die(f"no assistant message after the {seam_label} — the resumed session has not answered yet")


def cmd_warm_return(argv):
    return _gate_first_after_seam(
        argv, "warm-return",
        lambda text: text.startswith(RETURN_MARKS), "pibar return line", "return")


def cmd_chain_warm(argv):
    return _gate_first_after_seam(
        argv, "chain-warm",
        lambda text: text.endswith(CHAIN_MARK), "chained-leg brief line", "leg")


def cmd_find_session(argv):
    name = None
    root_arg = None
    since_us = None
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("--name", "--root", "--since"):
            if i + 1 >= len(argv):
                die(f"{arg} wants a value")
            value = argv[i + 1]
            if arg == "--name":
                name = value
            elif arg == "--root":
                root_arg = value
            else:
                try:
                    since_us = int(value)
                except ValueError:
                    die(f"--since is not a number: {value}")
            i += 2
            continue
        die(f"unexpected argument: {arg}")
    if not name:
        die("find-session needs --name: the launch line's display name is the key")

    root = root_arg or os.path.join(
        os.path.expanduser((os.environ.get("PI_CODING_AGENT_DIR") or "").strip() or "~/.pi/agent"),
        "sessions")
    # The scan cap is a backstop, not the rule: pi appends the `session_info` entry at
    # startup, so the name rides within the first entries of the file — a scan that never
    # finds it stops here instead of reading the whole transcript at the end of every leg.
    scan_cap = 256 * 1024
    # The since filter narrows; it does not decide. A couple of seconds of slack covers
    # float rounding on st_mtime, and the name — unique per request id — is what excludes
    # a file that is not the leg's anyway.
    since_s = since_us / 1e6 - 2 if since_us is not None else None

    hits = []
    if os.path.isdir(root):
        for dirpath, _dirnames, filenames in os.walk(root):
            for filename in sorted(filenames):
                if not filename.endswith(".jsonl") or filename.startswith("."):
                    continue
                path = os.path.join(dirpath, filename)
                try:
                    mtime = os.stat(path).st_mtime
                except OSError:
                    continue
                if since_s is not None and mtime < since_s:
                    continue
                sid, matched = _session_identity(path, name, scan_cap)
                if matched and sid:
                    hits.append((mtime, path, sid))
    if not hits:
        return 1
    hits.sort(key=lambda hit: hit[0])
    if len(hits) > 1:
        print(f"session.py: {len(hits)} files carry the name {name!r} — taking the newest",
              file=sys.stderr)
    _mtime, path, sid = hits[-1]
    print(f"{sid}\t{path}")
    return 0


def _session_identity(path, name, scan_cap):
    """(the header's id, does the file carry `name`?) — torn lines are skipped, not fatal:
    a session file is an artifact, and one that cannot be parsed names no session."""
    sid = None
    matched = False
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            used = 0
            for raw in fh:
                used += len(raw)
                if used > scan_cap:
                    break
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    entry = json.loads(raw)
                except ValueError:
                    continue
                if not isinstance(entry, dict):
                    continue
                etype = entry.get("type")
                if etype == "session" and sid is None:
                    value = entry.get("id")
                    if isinstance(value, str) and value.strip():
                        sid = value.strip()
                elif etype == "session_info" and not matched:
                    value = entry.get("name")
                    if isinstance(value, str) and value.strip() == name:
                        matched = True
    except OSError:
        return None, False
    return sid, matched


def main():
    if len(sys.argv) < 2:
        die(__doc__.strip().split("\n")[0])
    command, rest = sys.argv[1], sys.argv[2:]
    if command in ("-h", "--help"):
        sys.stdout.write(__doc__)
        return 0
    try:
        return {"tools": cmd_tools, "warm-return": cmd_warm_return,
                "chain-warm": cmd_chain_warm,
                "find-session": cmd_find_session}[command](rest)
    except KeyError:
        die(f"unknown command: {command}")


if __name__ == "__main__":
    raise SystemExit(main())
