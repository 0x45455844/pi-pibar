#!/usr/bin/env bash
# pibar-l1l2.sh — the L1/L2 LIVE gates for pibar, from ONE terminal inside tmux.
#
#   L1  the swap for real: EM stops, ED loads, the SD window opens in this tmux
#       session with the delegate's own surface, EM comes back, the resume line
#       prints. The LEG is bounded by --leg-deadline (default 300 s): L1 is the
#       machinery gate, not a review — a real review round is the trial's row 3.
#   L2  the same, then `kill -9` on the conductor while the box has no engine —
#       the guard must finish the job; this script fires the pkill itself.
#
# WHAT IT COSTS YOU: it stops the engine SM (your main session) sits on; its next
# request fails, and the box is unserved for minutes. Do NOT close the SSH
# window; when it ends, `tmux attach` and run the resume line it prints.
#   (measured 26 Nov, r-2026-11-26-195017: the swap is 1.9 + 7.5 + 11.2 + 17.1 = 37.7 s of stop /
#    RAM settle / ED ready / EM ready; 29 Nov, r-2026-11-29-200725: 32.6 s. The RESUME is the
#    other cost and it is the big one. On 26 Nov SM came back warm (113,504 of its 114,040 input
#    tokens cached, TTFT 0.6 s); on 29 Nov it came back COLD — 184,087 tokens, `cached 0`, TTFT
#    108.6 s — 69 s after this script's own 24.5k probe hit disk at 0.1 s (serve log: probe Done
#    20:08:18, SM's request Started 20:09:27). So reuse
#    across a swap is not a property of the box, it is a race, and the fuller the session the
#    more it costs: budget a full cold prefill of SM's context, not the 0.6 s case. The serve log
#    prints no `state_source`, so calling a hit a DISK read is an inference — a sound one: the
#    same process had just answered the runner's own prompt with `state_source disk`, and a new
#    process cannot be holding the dead one's KV in RAM. SC1 prints what the PROBE got; the next
#    request in the serve log is what SM paid. Read both, and run the engine windows from a
#    LIGHT session — that 108.6 s is what a near-full session hands back.)
#
# THE SC1 BLOCK (on by default for a real L1; `--no-sc1` skips it): the swap is also the
# only place the SSD prefix cache can be seen across a process change, so the runner
# measures it — a prompt THIS script owns, byte-identical on both sides of the swap, is
# warmed on EM before the stop and asked again of the process that comes back, with the
# engine's own counters snapshotted at both ends and the first post-restore request's
# `input / cached / TTFT` printed off the serve log. It is what tells a cache that lost
# the states from a client that stopped asking for them; see the block for the verdict
# table. `--sc1-report` re-reads the marks of the last run, read-only, for SM's own first
# request after the resume line.
#
# WHERE the shell sits — `ask` names the SD window's tmux target off $TMUX, so:
#   * run it in a NEW WINDOW (Ctrl-b c) of the tmux SESSION SM is in — on this box SM's
#     `pi` runs in session `pi` (its WINDOW is auto-named `node`; the session is what
#     counts: tmux display-message -p '#{session_name}' in SM's pane answers `pi`);
#   * a DETACHED shell is OUTSIDE tmux, $TMUX empty, and a window of another session
#     (`tele`) opens the leg where the `SD window pi:pibar-` grep will not look. Both
#     fail L1 for a reason that is not a bug — pre-flight now refuses the first;
#   * detaching does NOT stop pi: the server keeps pi and every window, you only lose
#     the view. So switch windows (Ctrl-b n / p / w), do not detach to get a shell.
#
# Usage — from a window in SM's tmux session, not SM's own pane.
#   tests/live/pibar-l1l2.sh --check     read-only: what the box looks like now
#   tests/live/pibar-l1l2.sh --dry       the plan AND the write: no engine verb, no job, no
#                                        state file. Since T4b.3c3 a dry run that names a
#                                        --task RUNS its measures and writes its own
#                                        handoff/dry-<id>.md + receipt, and the dry verdict
#                                        below reads both of those back.
#   tests/live/pibar-l1l2.sh             L1 then L2 (asks for `yes` first)
#   tests/live/pibar-l1l2.sh --only L1   one gate
#   options: --session ID — REQUIRED for any leg. §0's `parent_session:` is one of the
#                front-matter keys the frozen linter requires, and `ask` takes it from
#                --session or $PI_SESSION_ID — which a plain tmux window does NOT have. In SM's
#                pane: `echo $PI_SESSION_ID`.
#            --repo DIR (default ~/.tools/webuicat)
#            --body FILE (the leg's BODY: §1/§2/§3/§5/§6. Default: the machinery brief this
#                script writes beside its log. Pass your own for a real review round.)
#            --measure L::CMD (the reading §4 carries. Default live-gate::printf ok: the pen
#                writes nothing over a repo whose §4 cannot be filled, and the default repo
#                has no `.gate` and no package.json, so rung 2 cannot answer.)
#            --yes (skip the prompt)  --timeout S (per phase, default 1500)
#            --leg-deadline S (the delegate leg's budget, default 300)
#            --no-sc1 (skip the prefix-cache block)  --sc1-tokens S (its prompt size,
#                        default 24000 tokens ~= 18 s of prefill on EM; raise it to
#                        80000 to sit in the same regime as a real SM session)
#            --selftest  rehearse the L2 trigger against a synthetic request: no
#                        pibar, no engine, no job — run this before the real thing
#            --try-main  LAST: hand this terminal to `pibar main` for real, so the
#                        PB2 line is proven by an actual session opening on EM
#   tests/live/pibar-l1l2.sh --sc1-report  read-only: the last run's marks, the requests
#                        it has served since, and the counters now
#   tests/live/pibar-l1l2.sh --sc1-probe   the SC1 block with NO swap: warm the prompt and
#                        read it back. Stops nothing, so it proves the plumbing (key,
#                        model, prefix, counters, verdict printer) and nothing else.
#
# NOT part of `npm test` (its glob is tests/*.test.mjs): a live gate needs the real
# engine, a real launchd job, and a human; on PASS it prints the gate line + log path.
# It never deletes anything and never touches an engine outside pibar's own verbs.
# Escape hatches it cannot undo: `pibar restore`, `pibar stop-jobs`, `pibar hold "why"`.

set -uo pipefail

PIBAR="${PIBAR_BIN:-$HOME/.local/bin/pibar}"
CTL="${PIBAR_CTL:-$HOME/.local/bin}"
PORT="${PIBAR_PORT:-8100}"
PIBAR_HOME_DIR="${PIBAR_HOME:-$HOME/Library/Application Support/pibar}"
LOG_DIR="$PIBAR_HOME_DIR/log"
STATE_DIR="$PIBAR_HOME_DIR/state"
# The derived read of the record, resolved through the same symlink the `pibar` command is:
# a checkout under test has to read its OWN record layout, not the installed one's. The
# watcher's phase question goes through this file, so a mismatch is a hung gate.
PIBAR_REAL=$(readlink -f "$PIBAR" 2>/dev/null || printf '%s' "$PIBAR")
STATE_PY="${PIBAR_STATE_PY:-$(dirname "$(dirname "$PIBAR_REAL")")/lib/state.py}"
# EM is the SM session's engine: the declaration is $PI_MODEL, never a constant.
EM_MODEL="${PI_MODEL:-}"
[ -n "$EM_MODEL" ] || { echo "pibar-l1l2: the SM session declares no PI_MODEL — EM is the SM session's engine, never a constant" >&2; exit 2; }
REPO="$HOME/.tools/webuicat"
SESSION="${PI_SESSION_ID:-}"
# The leg's BRIEF and its §4 reading. `ask` WRITES the brief since T4b.3c2b-ii and `--task`
# names the BODY FILE (not the text: `leg_preflight` reads the path), so a call that names no
# brief is a bad call — which is what killed every non-dry leg here. See `brief_write`.
BRIEF=""
MEASURE="live-gate::printf ok"
# The id of the last `ask` this run made, so the next one cannot ask for the same file name.
LAST_ASK_ID=""
ONLY=""
DRY=0
CHECK=0
SELFTEST=0
TRY_MAIN=0
ASSUME_YES=0
PHASE_TIMEOUT=1500
# The leg's own budget for the GATE. A real review is not what L1 is for, and the
# reviewer profile's deadlineMs (2.5 h) is what the leg gets if nothing bounds it.
LEG_DEADLINE=300
POLL=2
# The prefix-cache block (SC1): on for a real L1, off for dry runs and for --no-sc1.
SC1=1
SC1_TOKENS=24000
SC1_REPORT=0
SC1_PROBE=0

RUN_DIR="$HOME/Tmp/logs"
TS=$(date +%Y-%m-%d-%H%M%S)
OUT="$RUN_DIR/pibar-l1l2-$TS.log"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
grn()  { printf '\033[32m%s\033[0m\n' "$*"; }
ylw()  { printf '\033[33m%s\033[0m\n' "$*"; }
hdr()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
die()  { red "ABORT: $*"; exit 2; }

# Every argument is validated up front: a typo at 3 a.m. must not become a
# half-run swap.
while [ $# -gt 0 ]; do
  case "$1" in
    --only)      ONLY="${2:-}"; shift 2 ;;
    --dry)       DRY=1; shift ;;
    --check)     CHECK=1; shift ;;
    --selftest)  SELFTEST=1; shift ;;
    --try-main)  TRY_MAIN=1; shift ;;
    --yes|-y)    ASSUME_YES=1; shift ;;
    --repo)      REPO="${2:-}"; shift 2 ;;
    --session)   SESSION="${2:-}"; shift 2 ;;
    --body)      BRIEF="${2:-}"; shift 2 ;;
    --measure)   MEASURE="${2:-}"; shift 2 ;;
    --timeout)   PHASE_TIMEOUT="${2:-}"; shift 2 ;;
    --leg-deadline) LEG_DEADLINE="${2:-}"; shift 2 ;;
    --no-sc1)    SC1=0; shift ;;
    --sc1-tokens) SC1_TOKENS="${2:-}"; shift 2 ;;
    --sc1-report) SC1_REPORT=1; shift ;;
    --sc1-probe) SC1_PROBE=1; shift ;;
    # The usage block is the header comment block: print it to its own end rather than to
    # a line number, which has now twice been left behind by a header that grew (37, 51,
    # 60) and silently cut the tail of --help.
    -h|--help)   awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
    *)           die "unknown argument '$1' (see --help)" ;;
  esac
done
case "$ONLY" in "" | L1 | L2) ;; *) die "--only takes L1 or L2" ;; esac
case "$PHASE_TIMEOUT" in '' | *[!0-9]*) die "--timeout wants seconds" ;; esac
case "$LEG_DEADLINE" in '' | *[!0-9]*) die "--leg-deadline wants seconds" ;; esac
# A --body that is not a readable regular file is a swap paid for and a leg that opens on
# nothing, so it is checked with the other arguments rather than at the ask. `-r` alone is true
# for a directory. The ask's body reader DOES answer that with a reason (`cannot read the body
# …: Is a directory`, rc 2, re-logged into the request log), but that reason is the PEN's and it
# arrives after the yes-prompt — this one fires before anyone is asked to stop their engine.
[ -z "$BRIEF" ] || { [ -f "$BRIEF" ] && [ -r "$BRIEF" ]; } \
  || die "--body $BRIEF is not a readable regular file"
# The L::CMD shape with BOTH halves filled. `measure.py`'s `split_measure` splits on the FIRST
# `::` and strips BOTH halves; the pattern below only proves a `::` exists with something on each
# side, so the halves are then derived the resolver's own way and checked again. Two strings slip
# past the pattern and resolve to an EMPTY label — `::a::b`, and a label of blanks (`  ::CMD`)
# — and an unlabelled record is a reading nobody can point at later in `request.measure.N`.
case "$MEASURE" in *?*::*?*) ;; *) die "--measure wants a LABEL and a COMMAND around :: (got '$MEASURE')" ;; esac
MEASURE_LABEL=$(printf '%s' "${MEASURE%%::*}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
[ -n "$MEASURE_LABEL" ] \
  || die "--measure $MEASURE has no label before the first :: — the label names the reading in the record"
# The command half is what §4 stamps (the label lives only in the record), and it is what the
# dry verdict looks for in §4 — so it is derived the same way, or a spec typed with a space
# after `::` greps for text the stamped line does not carry. A command whose text `measure.py`'s
# `quote()` rewrites (a backtick, a control character) is not what this gate declares, and the
# grep fails SAFE on it: a FAIL on a handoff that is fine, never a PASS on one that is not.
MEASURE_CMD=$(printf '%s' "${MEASURE#*::}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
[ -n "$MEASURE_CMD" ] || die "--measure $MEASURE has no command after the first ::"
# A compose needs a parent session, and this gate ALWAYS composes: §0's `parent_session:` is
# required by the frozen linter (`lib/handoff.py` FM_KEYS), `compose.py` SKIPS a key with no
# value rather than inventing one, and `ask` takes the value from --session or $PI_SESSION_ID.
# A plain tmux window — the environment this script's own header documents — has no
# PI_SESSION_ID, so every leg was refused exit 1 ("the linter refused the body") before an
# engine verb ran: the same dead gate T12 was filed for, one exit code over from the one it
# fixed. Measured: `env -u PI_SESSION_ID pibar handoff --body <this brief> --repo R --scope S`
# answers `front matter has no parent_session`, rc 1; the same call with --session writes.
# Refused HERE, not after the yes-prompt, and not on the read-only modes that compose nothing.
if [ "$CHECK" != 1 ] && [ "$SELFTEST" != 1 ] && [ "$SC1_REPORT" != 1 ] && [ "$SC1_PROBE" != 1 ]; then
  [ -n "$SESSION" ] || die "no session for the brief's parent_session: run this in a window of SM's tmux session from a shell that has PI_SESSION_ID, or pass --session <SM session id> (in SM's pane: echo \$PI_SESSION_ID)"
fi

mkdir -p "$RUN_DIR" || die "cannot write $RUN_DIR"
# Keep the real terminal on 3/4: `--try-main` hands them back to pi, because a TUI
# behind a `tee` pipe is not a terminal.
exec 3>&1 4>&2
exec > >(tee -a "$OUT") 2>&1

say() { printf '%s  %s\n' "$(date +%H:%M:%S)" "$*"; }

# ------------------------------------------------------------------ what is true

ctl_status() { "$CTL/splash-ctl" status "$PORT" 2>&1; }
# `grep -q` inside a PIPELINE is a trap under `set -o pipefail`: grep closes the pipe
# the moment it matches, the writer dies of SIGPIPE (141), and the pipeline reports
# failure on a MATCH — or, with `!`, success on a FINDING. Every match below reads a
# here-string or a file, so there is no upstream process to kill.
port_ready() { grep -q READY <<<"$(ctl_status)"; }
port_model() { ctl_status | awk '/^model/{print $2}'; }
live_pi()    { ps -axo pid=,args= | awk '$2=="pi"{print $1}'; }
req_id()     { printf '%s\n' "$1" | grep -o 'r-[0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}-[0-9]\{6\}' | sed -n 1p; }
req_log()    { printf '%s/%s.log' "$LOG_DIR" "$1"; }
# The state file, not the log: the log also carries `phase -> X REFUSED` lines, and
# a refused transition is exactly the case a grep would read as the wrong phase.
phase_of() {
  local f="$STATE_DIR/$1.json"
  [ -f "$f" ] || return 0
  # Ask `state.py`, do not parse the file: PB5 split the record into a base, per-writer
  # fact logs and a lease, and the phase is a fact. The merge in state.py is the only
  # place that knows where it is, and a grep here would read the wrong file.
  python3 "$STATE_PY" get "$f" phase 2>/dev/null
}

# ------------------------------------------------------------- the SC1 block
#
# A swap is the one moment this box can be asked: did the SSD prefix cache survive the
# process change, and if the answer is no, WHO lost it? Two candidates survive the 26 Nov
# probe and they are told apart by which side of the request the state went missing on:
#
#   (a) the engine had nothing to give — the KV is written behind the request, and the new
#       process started before the index held the states this session had earned;
#   (b) the engine had them and the request did not ask for them — the client re-rendered
#       the front of the prompt, and the cache is a strict prefix chain, so one changed
#       token at the front costs every token behind it.
#
# The control is a prompt THIS script owns: random bytes, written once, sent twice before
# the stop and once after, with nothing in between touching it. No client renders it, so
# its front cannot have drifted, and it is fresh per run so the disk cannot already be
# holding it from an earlier run:
#
#   it comes back from disk while SM's session misses  ->  (b): the engine carried a
#       byte-identical prefix across the same swap, so the miss is in what the client sent;
#   it misses and `taken_back.states` is 0              ->  (a): nothing was in the index
#       when the request arrived;
#   it misses and `taken_back.states` is not 0          ->  the states stood in the index
#       and the request found none of them: the key, not the write and not the client;
#   it hits PARTLY (0 < cached < prompt)                ->  the chain broke at token
#       `cached`: that number names where the two renders diverged.
#
# The counters say the same story from the engine's side: `written_bytes` and the state
# publications moving across the warm is the write happening while the process is still
# alive to do it; `taken_back` at the new process's first snapshot is the states standing
# in the index when it arrived; `kv_restores` and `read_bytes` moving on the first request
# are the read path firing at all. `capture_cuts` and `disk_state_publications` are NOT
# among them: they stay 0 on a run that demonstrably writes and reads states.
#
# Cost: one prefill of ~$SC1_TOKENS tokens before the swap (~12 s at 24 k) and one read
# after it. Everything here is read-only against the engine except that one request.

# The counters SC1 reads, one per line, in the order the snapshot files hold them: the
# two files of a pair are pasted side by side, so the order is the contract.
SC1_COUNTERS="cache.hits
cache.cold_misses
cache.kv_hit_tokens
cache.kv_disk_hit_tokens
cache.lost_state_misses
cache.replay_state_publications
cache.checkpoint_publications
disk.kv_restores
disk.kv_restore_failures
disk.read_bytes
disk.written_bytes
disk.kv_copies
disk.used_bytes
disk.writes_gated
disk.write_behind.waiting
disk.write_behind.durable
disk.taken_back.states
disk.taken_back.kv_blocks
disk.taken_back.left_behind"
SC1_DIR="$RUN_DIR/sc1"
SC1_KEY="" SC1_BASE="" SC1_MODEL="" SC1_PREFIX="" SC1_MARK="" SERVE_LOG=""
SC1_LAST_SNAP="" SC1_S0="" SC1_S1="" SC1_S2="" SC1_S3=""
SC1_ASK_PROMPT="" SC1_ASK_CACHED="" SC1_ASK_SRC="" SC1_ASK_LABEL=""

sc1_init() { # the HTTP side of the box: key, base, model, serve log
  SC1_KEY=$("$CTL/splash-ctl" key --show "$PORT" 2>/dev/null | head -1)
  [ -n "$SC1_KEY" ] || { ylw "  sc1: no API key for :$PORT (splash-ctl key --show)"; return 1; }
  SC1_BASE="http://127.0.0.1:$PORT"
  SERVE_LOG=$(ctl_status | awk '/^log/{print $2}')
  SC1_MODEL=$(curl -s -m 5 -H "Authorization: Bearer $SC1_KEY" "$SC1_BASE/v1/models" \
    | python3 -c "import json,sys;print(json.load(sys.stdin)['data'][0]['id'])" 2>/dev/null)
  [ -n "$SC1_MODEL" ] || { ylw "  sc1: :$PORT answers no /v1/models"; return 1; }
  mkdir -p "$SC1_DIR" || { ylw "  sc1: cannot write $SC1_DIR"; return 1; }
  SC1_MARK="$SC1_DIR/last.mark"
  say "engine   :$PORT $SC1_MODEL  (log $SERVE_LOG)"
  return 0
}

sc1_status() { # -> "name<TAB>value" lines in SC1_COUNTERS order; non-zero, no answer
  curl -s -m 10 -H "Authorization: Bearer $SC1_KEY" "$SC1_BASE/status" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    raise SystemExit(1)
for path in sys.argv[1].splitlines():
    cur = d
    for part in path.split("."):
        cur = cur.get(part) if isinstance(cur, dict) else None
        if cur is None:
            break
    print("%s\t%s" % (path, "?" if cur is None else cur))
' "$SC1_COUNTERS"
}

sc1_val() { awk -F'\t' -v k="$2" '$1==k{print $2; exit}' "$1"; }
# A counter that answered `?` (or nothing) is not a number, and bash arithmetic on an
# empty string is a syntax error in the middle of a verdict: name it 0 and say so above.
sc1_num() { local v; v=$(sc1_val "$1" "$2"); case "$v" in '' | *[!0-9]*) printf '0' ;; *) printf '%s' "$v" ;; esac; }

sc1_took_back() { # the CURRENT process's own adoption line, not the last one logged
  [ -n "$SERVE_LOG" ] && [ -f "$SERVE_LOG" ] || { printf '(no serve log)'; return 0; }
  # The two legs write to different cache dirs (this box: af91… EM, 333a… ED) and the serve
  # log interleaves them, so a bare `tail -1` answers with whichever engine STARTED LAST —
  # the EM in the L1 flow, but not a --sc1-report taken while ED is the resident weight.
  # The line that belongs to the engine answering /status is the last adoption after the
  # LAST `Loading ·` of ANY model; when that start was a different model, say so rather
  # than print another process's numbers under this one's label.
  awk -v m="$SC1_MODEL" '
    index($0, "Loading · ") { seen = NR; line = ""; mine = (index($0, m) > 0) }
    index($0, "took back") && seen { line = $0 }
    END {
      if (line == "") { print "(no adoption line since the last engine start)"; exit }
      sub(/.*Persistent cache /, "Persistent cache ", line)
      if (mine) print line
      else print "(logged by the engine that started last, not this model) " line
    }
  ' "$SERVE_LOG"
}

sc1_snap() { # label — the counters, to the log and to the file the delta reads
  local f="$SC1_DIR/$1.tsv"
  if ! sc1_status >"$f"; then
    red "  sc1: /status did not answer — no snapshot for '$1'"
    SC1_LAST_SNAP=""
    return 1
  fi
  SC1_LAST_SNAP="$f"
  hdr "SC1 counters — $1"
  awk -F'\t' '{printf "  %-34s %s\n", $1, $2}' "$f"
  say "  adopted at start: $(sc1_took_back)"
  return 0
}

sc1_delta() { # before.tsv, after.tsv, label — what moved between two snapshots
  local a="$1" b="$2"
  [ -s "$a" ] && [ -s "$b" ] || { ylw "  sc1: a snapshot is missing, no delta for '$3'"; return 1; }
  hdr "SC1 delta — $3"
  paste -d'\t' "$a" "$b" | awk -F'\t' '{
    d = ($2 ~ /^[0-9]+$/ && $4 ~ /^[0-9]+$/) ? ($4 - $2) : "";
    printf "  %-34s %s -> %s%s\n", $1, $2, $4, (d == "" ? "" : sprintf("  (%+d)", d)) }'
}

sc1_prefix() { # a prompt this run owns alone: random per run, unique lines per file
  SC1_PREFIX="$SC1_DIR/prefix-$TS.txt"
  # The engine's tokenizer decides the token count; this filler measures ~2.45 characters
  # a token on this box (a 96 kB file came back as 39,197 tokens), so the file is sized
  # from that and the number printed by `sc1_ask` is the one that is true.
  python3 - "$SC1_PREFIX" "$SC1_TOKENS" "$TS" <<'PY'
import random, sys
path, want, seed = sys.argv[1], int(sys.argv[2]) * 245 // 100, sys.argv[3]
random.seed(seed)
words = ("alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike "
         "november oscar papa quebec romeo sierra tango uniform victor whiskey xray "
         "yankee zulu").split()
out, n = [], 0
while n < want:
    line = "sc1 %s line %05d: %s" % (seed, len(out),
                                     " ".join(random.choice(words) for _ in range(14)))
    out.append(line)
    n += len(line)
open(path, "w").write("\n".join(out) + "\n")
PY
  [ -s "$SC1_PREFIX" ] || { red "  sc1: the prefix file came out empty"; return 1; }
  say "prefix   $SC1_PREFIX ($(wc -l <"$SC1_PREFIX" | tr -d ' ') lines, fresh bytes for this run)"
}

sc1_ask() { # label — the same bytes, and the engine's own answer about where they came from
  local label="$1" body resp t0 t1 rc
  body=$(python3 - "$SC1_MODEL" "$SC1_PREFIX" <<'PY'
import json, sys
print(json.dumps({"model": sys.argv[1], "temperature": 0, "max_tokens": 1, "stream": False,
                  "messages": [{"role": "user", "content": open(sys.argv[2]).read()}]}))
PY
)
  t0=$(date +%s)
  resp=$(curl -s -m 300 -H "Authorization: Bearer $SC1_KEY" -H 'content-type: application/json' \
         "$SC1_BASE/v1/chat/completions" -d "$body")
  rc=$?; t1=$(date +%s)
  if [ "$rc" != 0 ] || ! printf '%s\n' "$resp" | python3 -c '
import json, sys
d = json.load(sys.stdin)
u = d.get("usage", {}) or {}
p = u.get("prompt_tokens_details", {}) or {}
print("  %-26s prompt %-8s cached %-8s prefix %-8s state_source %-8s wall %ss"
      % (sys.argv[1], u.get("prompt_tokens", "?"), p.get("cached_tokens", "?"),
         p.get("prefix_tokens", "?"), p.get("state_source") or "null", sys.argv[2]))
' "$label" "$((t1 - t0))"; then
    red "  sc1: '$label' got no usable answer: $(printf '%s' "$resp" | head -c 160)"
    return 1
  fi
  if [ "$label" = "$SC1_ASK_LABEL" ]; then
    SC1_ASK_PROMPT=$(printf '%s\n' "$resp" | python3 -c \
      'import json,sys;d=json.load(sys.stdin);u=d.get("usage",{})or{};print(u.get("prompt_tokens","0"))' 2>/dev/null)
    SC1_ASK_CACHED=$(printf '%s\n' "$resp" | python3 -c \
      'import json,sys;d=json.load(sys.stdin);u=d.get("usage",{})or{};p=u.get("prompt_tokens_details",{})or{};print(p.get("cached_tokens","0"))' 2>/dev/null)
    SC1_ASK_SRC=$(printf '%s\n' "$resp" | python3 -c \
      'import json,sys;d=json.load(sys.stdin);u=d.get("usage",{})or{};p=u.get("prompt_tokens_details",{})or{};print(p.get("state_source") or "null")' 2>/dev/null)
  fi
  return 0
}

# The serve log is where a request's own cost lives, per request: `Done · request N ·
# input · cached · TTFT`. The mark is where the log stood the moment EM came back, so
# everything after it is a post-restore request — the probe's and SM's, in that order.
sc1_mark() {
  [ -n "$SERVE_LOG" ] && [ -f "$SERVE_LOG" ] || { ylw "  sc1: no serve log to mark"; return 1; }
  printf '%s\t%s\t%s\n' "$SERVE_LOG" "$(wc -c <"$SERVE_LOG" | tr -d ' ')" "$(date +%s)" >"$SC1_MARK"
  say "mark     $SC1_MARK (byte $(awk -F'\t' '{print $2}' "$SC1_MARK") of $SERVE_LOG)"
}

sc1_since() { # the request lines the restored engine has served since the mark
  local log off
  [ -s "$SC1_MARK" ] || { ylw "  sc1: no mark from a past run ($SC1_MARK)"; return 1; }
  IFS=$'\t' read -r log off _ <"$SC1_MARK"
  [ -f "$log" ] || { red "  sc1: the marked log is gone ($log)"; return 1; }
  # The mark can land mid-line, so the first line it cuts may be lost: the probe's own
  # request is asked for by name above, and this is here for the requests nobody owns.
  tail -c "+$((off + 1))" "$log" | grep -E 'Done · request|Started · request' | head -10
}

sc1_verdict() {
  hdr "SC1 — what the block above says"
  local wrote pubs took cached prompt
  wrote=0; pubs=0; took='?'
  if [ -n "$SC1_S0" ] && [ -n "$SC1_S1" ]; then
    wrote=$(( $(sc1_num "$SC1_S1" disk.written_bytes) - $(sc1_num "$SC1_S0" disk.written_bytes) ))
    pubs=$(( $(sc1_num "$SC1_S1" cache.checkpoint_publications) + $(sc1_num "$SC1_S1" cache.replay_state_publications) \
            - $(sc1_num "$SC1_S0" cache.checkpoint_publications) - $(sc1_num "$SC1_S0" cache.replay_state_publications) ))
  fi
  [ -n "$SC1_S2" ] && took=$(sc1_val "$SC1_S2" disk.taken_back.states)
  prompt="${SC1_ASK_PROMPT:-0}"; cached="${SC1_ASK_CACHED:-0}"
  say "  the warm wrote   $wrote bytes, $pubs state publication(s)"
  say "  the new process  adopted ${took:-?} states at its start"
  say "  the same prefix  read back $cached of $prompt tokens, state_source ${SC1_ASK_SRC:-?}"
  case "$SC1_ASK_SRC" in
    disk)
      grn "  VERDICT: the byte-identical prefix came back off the DISK across the swap."
      say "  The engine's write and read path carried a prefix no client rendered, so a miss"
      say "  on SM's own first request is not the cache losing the states — it is the front of"
      say "  that prompt not being the front that was written down: candidate (b)."
      say "  Read SM's line below (--sc1-report after the resume) for the cost it paid."
      ;;
    *)
      if [ "$cached" = "0" ]; then
        if [ "$took" = "0" ]; then
          grn "  VERDICT: nothing was in the index when the request arrived — candidate (a)."
          say "  written_bytes moved $wrote across the warm; the new process adopted 0 states."
        else
          grn "  VERDICT: $took states stood in the index and the request found none of them."
          say "  Neither the write (it happened) nor the client (these bytes never changed) —"
          say "  the miss is in the KEY: what the new process indexed them under."
        fi
      else
        grn "  VERDICT: a partial hit — the chain broke at token $cached of $prompt."
        say "  That number is where the two renders diverge; compare it with the size of"
        say "  system+tools (this box has answered 8,288 there more than once)."
      fi
      ;;
  esac
}

sc1_pre() { # before the swap: warm the prompt, and write down what the engine says now
  hdr "SC1 — before the swap (warm a prompt the engine has never seen)"
  if ! sc1_init; then SC1=0; return 0; fi
  sc1_prefix || { SC1=0; return 0; }
  sc1_snap "before the warm"; SC1_S0="$SC1_LAST_SNAP"
  SC1_ASK_LABEL="warm 1 (builds the prefix)"; sc1_ask "$SC1_ASK_LABEL"
  SC1_ASK_LABEL="warm 2 (should be a RAM hit)"; sc1_ask "$SC1_ASK_LABEL"
  sc1_snap "before the stop"; SC1_S1="$SC1_LAST_SNAP"
  sc1_delta "$SC1_S0" "$SC1_S1" "what the warm wrote down"
}

sc1_post() { # after EM is back: the same bytes, a process that never saw them
  hdr "SC1 — after the restore (the same bytes, a process that never saw them)"
  [ "$SC1" = 1 ] || { say "  sc1: skipped above, nothing to read back"; return 0; }
  if ! port_ready; then red "  :$PORT is not READY — nothing to ask"; return 1; fi
  case "$(printf '%s' "$(port_model)" | tr '[:upper:]' '[:lower:]')" in
    *flash-next*) ;;
    *) ylw "  :$PORT serves $(port_model), not EM — the SC1 read is skipped"; return 1 ;;
  esac
  sc1_mark
  sc1_snap "just after the restore, before any request"; SC1_S2="$SC1_LAST_SNAP"
  SC1_ASK_LABEL="same prefix, new process"; sc1_ask "$SC1_ASK_LABEL"
  sc1_snap "after that request"; SC1_S3="$SC1_LAST_SNAP"
  sc1_delta "$SC1_S2" "$SC1_S3" "what the first post-restore request read"
  sc1_verdict
  hdr "SC1 — the first requests the restored engine served"
  sc1_since || true
  say "SM's own first request lands here after you press Enter on the resume line:"
  say "  $0 --sc1-report   (read-only, any time)"
}

# Read-only: the marks of the last real run, and everything the restored engine has
# served since. This is how SM's OWN first post-restore request gets read — the one
# number the header costs, and it cannot be read before the human resumes SM.
sc1_report() {
  hdr "SC1 report — the last run's marks (read-only)"
  sc1_init || die "no engine to ask"
  if [ -s "$SC1_MARK" ]; then
    say "mark     $SC1_MARK ($(awk -F'\t' '{print $2}' "$SC1_MARK") bytes in, at $(awk -F'\t' '{print $3}' "$SC1_MARK"))"
    hdr "requests since the mark"
    sc1_since || true
  else
    ylw "  no mark file at $SC1_MARK — run the gate first (--only L1)"
  fi
  sc1_snap "right now"
}

show_box() {
  hdr "the box, right now"
  say "pibar code   $(git -C "$HOME/.pi-pkgs/pibar" log --oneline -1 2>/dev/null || echo '?')"
  say "engine :$PORT $(ctl_status | tr '\n' ' ')"
  say "EM weights   $EM_MODEL"
  say "live pi      $(live_pi | tr '\n' ' ')— SM is the subject under test: the gates want exactly one"
  say "hold file    $([ -f "$PIBAR_HOME_DIR/hold" ] && echo HELD || echo no)"
  say "state dir    $STATE_DIR"
  say "state reader $STATE_PY"
  say "tmux pane    ${TMUX_PANE:-NONE — this shell is outside tmux, the leg has no target}"
  [ -z "${TMUX:-}" ] || say "opens in     $(tmux display-message -p -t "${TMUX_PANE:-last}" '#{session_name}:#{window_name}' 2>/dev/null) -> <session>:pibar-<id>"
}

# ------------------------------------------------------------------- pre-flight

preflight() {
  hdr "pre-flight (read-only)"
  [ -x "$PIBAR" ] || die "no pibar at $PIBAR (PIBAR_BIN overrides)"
  [ -f "$STATE_PY" ] || die "no state.py at $STATE_PY (PIBAR_STATE_PY overrides): the phase watcher reads it and cannot watch without it"
  [ -x "$CTL/splash-ctl" ] || die "no splash-ctl in $CTL (PIBAR_CTL overrides)"
  [ -d "$REPO" ] || die "--repo $REPO does not exist"

  if [ -f "$PIBAR_HOME_DIR/hold" ]; then
    die "pibar is HELD ($PIBAR_HOME_DIR/hold: $(head -1 "$PIBAR_HOME_DIR/hold")) — run: pibar unhold"
  fi
  say "hold           not held"

  local doctor
  doctor=$("$PIBAR" doctor 2>&1)
  if grep -q '^STALLED' <<<"$doctor"; then
    printf '%s\n' "$doctor" | grep '^STALLED' | sed 's/^/  /'
    die "a request is in flight or left stalled — reconcile first: pibar doctor --fix"
  fi
  say "stalled state  none"

  if ! port_ready; then
    ctl_status | sed 's/^/  /'
    die ":$PORT is not READY — bring EM up first, then re-run"
  fi
  local m
  m=$(port_model)
  case "$(printf '%s' "$m" | tr '[:upper:]' '[:lower:]')" in
    *flash-next*) say "engine         READY on :$PORT, main-leg weights ($m)" ;;
    *) die ":$PORT serves $m, not the main leg ($EM_MODEL) — L1 starts FROM the main leg" ;;
  esac

  local n
  n=$(live_pi | wc -w | tr -d ' ')
  if [ "$n" != 1 ]; then
    ylw "live pi sessions: $n — pibar's pre-flight wants exactly 1 (SM itself)."
    ylw "  with 0, the ask command refuses with rc 5: open your SM session, then re-run this."
    return 1
  fi
  say "live pi        exactly one — SM will lose the engine mid-run"

  # The SD window's target is named off $TMUX (`ask`'s tmux_target). A detached or
  # untmuxed shell has none, and `ask` then logs "no tmux target in the record — there
  # is no window to open": the leg never starts, yet `SD window` and `send-keys` are
  # still in the log and L1 reads a leg that never existed as a pass. Refuse up front.
  [ -n "${TMUX:-}" ] || die "no \$TMUX here: this shell is detached or outside tmux. Attach (tmux attach -t pi), open a window (Ctrl-b c), run it there — detaching does not stop pi."
  local tmtarget
  tmtarget=$(tmux display-message -p -t "${TMUX_PANE:-last}" '#{session_name}:#{window_name}' 2>/dev/null)
  [ -n "$tmtarget" ] || die "tmux answered no target for TMUX_PANE=${TMUX_PANE:-unset}"
  case "${tmtarget%%:*}" in
    pi) say "tmux target    $tmtarget — the leg opens as pi:pibar-<id>, beside SM" ;;
    *)  ylw "tmux target    $tmtarget — the leg opens in '${tmtarget%%:*}', and L1 greps for 'pi:pibar-'"
        ylw "                 wrong session? run this in a window of the session SM is in"
        FAIL="$FAIL
  FAIL  pre-flight: the SD window would open in '${tmtarget%%:*}', not SM's session" ;;
  esac
  return 0
}

# ------------------------------------------------------------------- the watcher

# Stream the request log from a line offset, watch the phase, and on L2 fire the
# pkill. The trigger is `phase -> ed_loading`: EM is stopped and the RAM has
# settled, so the very next verb is the ED load — the moment the box has nothing
# resident, which is the moment Decided 9 is named for.
watch_phase() { # id, fire-kill(0/1), timeout
  local id="$1" fire="$2" lim="$3"
  local t0 now lines=0 new log ph killed=0 victims
  # An empty id would widen the pattern to `pibar run ` and match SOMEONE ELSE's
  # conductor — the id is regex-shaped by req_id, and this is the belt to that brace.
  case "$id" in r-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]) ;;
    *) red "  watch_phase: refusing to watch a non-request id '$id'"; return 2 ;;
  esac
  log=$(req_log "$id"); t0=$(date +%s)
  while :; do
    if [ -f "$log" ]; then
      new=$(wc -l <"$log" | tr -d ' ')
      if [ "$new" -gt "$lines" ]; then
        tail -n "+$((lines + 1))" "$log" | sed 's/^/  | /'
        lines=$new
      fi
      if [ "$fire" = 1 ] && [ "$killed" = 0 ] && grep -q 'phase -> ed_loading' "$log"; then
        killed=1
        sleep 2   # inside `splash-ctl up` on ED: nothing is resident right now
        say "  L2 TRIGGER: EM down, ED loading — kill -9 on the conductor"
        victims=$(pgrep -f "pibar run $id" | tr '\n' ' ')
        if [ -n "$victims" ] && pkill -9 -f "pibar run $id"; then
          say "  killed: $victims"
        else
          ylw "  no run pid to kill — the conductor already left the ring; the guard still has to act"
        fi
      fi
    fi
    ph=$(phase_of "$id")
    case "$ph" in done | failed | abandoned) say "  terminal phase: $ph"; return 0 ;; esac
    now=$(date +%s)
    [ $((now - t0)) -ge "$lim" ] && { red "  TIMEOUT after ${lim}s, phase=$(phase_of "$id")"; return 1; }
    sleep "$POLL"
  done
}

# The block rehearsed without the swap: every code path it has, and no engine verb. A
# hit here proves nothing about a restart (the process never changed) — it proves the
# numbers a real run will print are read from the right places.
sc1_probe() {
  hdr "SC1 --sc1-probe — warm and read back, NOTHING is stopped"
  sc1_pre
  [ "$SC1" = 1 ] || die "the SC1 block could not reach the engine (above)"
  sc1_mark
  sc1_snap "before the read-back"; SC1_S2="$SC1_LAST_SNAP"
  SC1_ASK_LABEL="same prefix, same process"; sc1_ask "$SC1_ASK_LABEL"
  sc1_snap "after that request"; SC1_S3="$SC1_LAST_SNAP"
  sc1_delta "$SC1_S2" "$SC1_S3" "what the read-back read"
  hdr "SC1 --sc1-probe: nothing was stopped, so the answer above is NOT evidence about a swap"
  say "what it did prove: the key, the model, the prefix file, the counter block, the"
  say "serve-log mark, and that the verdict printer has numbers to print."
  say "the real thing: $0 --only L1   then   $0 --sc1-report"
}

# -------------------------------------------------------------------- verdicts

PASS="" FAIL=""
check() { # label, 0 = ok
  if [ "$2" = 0 ]; then grn "  PASS  $1"; PASS="$PASS
  ok    $1"; else red "  FAIL  $1"; FAIL="$FAIL
  FAIL  $1"; fi
}
has() { grep -q "$2" "$(req_log "$1")" 2>/dev/null; }
not_stalled() { local d; d=$("$PIBAR" doctor 2>&1); ! grep -q "^STALLED  $1" <<<"$d"; }

verdict_L1() { # id
  local id="$1"
  hdr "L1 verdict — $id"
  has "$id" 'phase -> em_stopped';           check "EM stopped (the swap really started)" $?
  has "$id" 'ACCEPT  leg=ED';                check "ED resolved off /v1/models" $?
  has "$id" 'SD window pi:pibar-';           check "the SD window opened in SM's session" $?
  has "$id" 'send-keys -t pi:pibar-';        check "the leg's launch line was typed into the pane" $?
  has "$id" 'RESULT  state=';                check "the leg's outcome is recorded (state, mode, findings)" $?
  # A leg that never started also leaves a window, a typed line, a RESULT and a terminal
  # phase: `never_started` (pane still a shell at SD_START_S) and `no_window` walk the
  # same happy checks. The `end=` field is the only one that separates a leg that drew
  # tokens from a leg that never woke up, and L1 is the gate that a LIVE leg is owed on.
  has "$id" 'end=\(finished\|exited\|deadline\)'
  check "the leg actually ran (end= is not never_started / no_window)" $?
  case "$(phase_of "$id")" in
    done | failed | abandoned) check "the machine walked to a terminal phase" 0 ;;
    *) check "the machine walked to a terminal phase (it reads $(phase_of "$id"))" 1 ;;
  esac
  has "$id" 'ACCEPT  leg=EM .*restored';     check "EM restored on the main leg" $?
  has "$id" 'RESUME  ';                      check "the resume or forward line printed" $?
  has "$id" 'TIMING';                        check "the timing row written" $?
  port_ready;                                check ":$PORT answers READY again" $?
  [ "$(port_model)" = "$EM_MODEL" ];         check ":$PORT serves the main-leg weights" $?
}

verdict_L2() { # id
  local id="$1"
  hdr "L2 verdict — $id (the killed-conductor gate)"
  has "$id" 'guard: takeover — conductor pid .* is gone'; check "the guard noticed the conductor died" $?
  has "$id" 'exit rule (guard: conductor pid';           check "the guard ran the exit rule" $?
  has "$id" 'ACCEPT  leg=EM .*restored';                 check "EM restored by the GUARD, not by run" $?
  has "$id" 'RESUME  pi ';                               check "the resume line printed anyway" $?
  port_ready;                                            check ":$PORT answers READY again" $?
  [ "$(port_model)" = "$EM_MODEL" ];                     check "the box ends on the main leg" $?
  not_stalled "$id";                                     check "no stalled request left behind" $?
  ylw "  note: the request reads '$(phase_of "$id")', and that is the honest record — a killed"
  ylw "        conductor does not earn done. The phase is a claim about the RUN; the verdict"
  ylw "        above is the claim about the BOX, and the box is fine."
}

# ------------------------------------------------------------------ the phases

# The leg's BODY, written beside the log so `request.task_file` names a file that still exists
# when someone reads the record tomorrow.
#
# WHY this exists at all: since T4b.3c2b-ii `ask` composes the handoff from a body on the pen's
# one write path, and a call naming none is refused exit 2 before an engine verb. The old
# body-less `ask` here died on that, and `npm test` never noticed because a BODY-LESS DRY RUN
# is legal and composes nothing — the half of the gate that kept passing was the half that had
# stopped testing anything.
#
# The body is pointer-free and number-free for the reason `tests/brief.mjs` gives: the linter
# resolves `file:line` and measurement-shaped numbers against `--repo`, and this body gets
# composed in whatever repo `--repo` names.
brief_write() {
  if [ -n "$BRIEF" ]; then say "brief          $BRIEF (--body)"; return 0; fi
  BRIEF="$RUN_DIR/pibar-l1l2-$TS-brief.md"
  cat >"$BRIEF" <<'BRIEF_BODY' || die "cannot write the leg's body next to $OUT"
## 1. TASK

This leg tests the SWAP, not the repo. Prove that a delegate session opened on the delegate
weights, read its brief, and closed itself.

## 2. REASONING

- The leg's brief is a handoff, and a handoff has two authors: the body is the SM's half and
  §0 and §4 are the tool's, so a body that typed either is a collision the writer refuses.
- §4 here is a reading the live gate declared, not a gate the repo owns: the repo under review
  carries no gate of its own, and this leg is not here to test one.

## 3. JOB

- Read the front matter and §4, look at the repo from the outside, and answer in a few lines:
  what §4 stamped, and what this repo is.
- Call the finish tool with that answer. Do not start reviewing code: the leg's budget is the
  machinery gate's, and a review round is a different task.

## 5. RULINGS

- Nothing is ruled here; the leg's answer is the finding.

## 6. NEXT

1. Read the RESULT this leg writes and judge the machinery, not the repo.
BRIEF_BODY
  say "brief          $BRIEF (the machinery brief; --body FILE overrides)"
}

# §4's lines, ASKED OF THE LINTER rather than cut out of the file with a range: where §4 starts
# and ends is `handoff.py`'s rule, and a `sed` range here would be a second copy of it. The same
# two calls `bin/pibar`'s `handoff_state_lines` makes, from the other side of the boundary.
state_lines() { # file -> §4's lines
  python3 - "$(dirname "$STATE_PY")" "$1" <<'PY'
import sys

sys.path.insert(0, sys.argv[1])
import handoff as H

lines = open(sys.argv[2], encoding="utf-8").read().splitlines()
_fields, start = H.parse_front_matter(lines)
sections, _extras = H.parse_sections(lines, start)
for _n, line in (sections.get(4) or {"body": []})["body"]:
    if line.strip():
        print(line)
PY
}

# §0's parent id, compared as BYTES. The id arrives from `--session`, and the first version
# interpolated it into grep's BRE — so an id carrying a regex metacharacter made grep find
# nothing (or exit 2 on an unbalanced one) and FAILed a handoff that was fine. `-xF` asks for one
# whole line equal to `parent_session: <id>`, which is what `publish.py` writes, and it closes the
# other hole the pattern had: an unanchored match let a PREFIX of the id pass as the id. The three
# cases are pinned by `--selftest`, which needs no pibar and no engine.
parent_named() { # file id -> 0 only when a line IS `parent_session: <id>`
  grep -qxF -- "parent_session: $2" "$1" 2>/dev/null
}

# The dry leg is the WRITE PATH, not a picture of it. Since T4b.3c3 `ask --dry-run` runs the
# declared measures (§4 is a reading, and a stamp is a time a command finished) and writes
# handoff/dry-<id>.md with its receipt — so a dry run earns the compose and the rung, and the
# two files are the evidence. The ABSENT state file is what says it stayed a dry run: the claim
# pibar makes in its own log line, checked against the filesystem rather than re-read back.
verdict_dry() { # name id
  local name="$1" id="$2"
  local h="$PIBAR_HOME_DIR/handoff/dry-$id.md"
  hdr "$name dry verdict — $id (the write path, no engine verb)"
  [ -f "$h" ];                            check "the composed handoff exists (handoff/dry-$id.md)" $?
  [ -f "${h%.md}.json" ];                 check "its receipt exists beside it" $?
  [ ! -e "$STATE_DIR/$id.json" ];         check "no state file — a dry run submits no request" $?
  # `--repo` on the LINT, the same repo the write resolved against: §0's `scope:` sha is
  # checked with `git cat-file` in `--repo`, so linting the composed bytes from any other
  # directory refuses a handoff the pen wrote clean.
  "$PIBAR" handoff --repo "$REPO" "$h" >/dev/null 2>&1
  check "the frozen linter accepts the composed handoff" $?
  # §4 ONLY, through the linter's own section parse. Grepping the whole file is a false PASS
  # waiting to happen and was one: §0's `gate:` line carries the same command text, so a grep
  # over the file could report a stamped reading from a handoff whose §4 was empty. And the
  # STAMP is checked apart from the command, because a §4 line is a reading with a time on it —
  # a line naming a command with no stamp is a claim that it ran.
  local s4
  s4=$(state_lines "$h" 2>/dev/null)
  grep -qF -- "$MEASURE_CMD" <<<"$s4"
  check "§4 carries the declared reading (\`$MEASURE_CMD\`)" $?
  grep -q ' at [0-9]\{4\}-[0-9][0-9]-[0-9][0-9]T' <<<"$s4"
  check "§4's line is a READING: it carries the stamp, not just a command" $?
  # The key that made this verdict exist: a leg whose §0 names no parent is refused before an
  # engine verb, and the refusal reads "the linter refused the body" — so the gate checks the
  # key itself instead of trusting the shell it was started from.
  parent_named "$h" "$SESSION"
  check "§0 names the session the leg resumes ($SESSION)" $?
  grep -q 'DRY RUN — wrote' "$(req_log "dry-$id")" 2>/dev/null
  check "the dry log names what it wrote, in those words" $?
}

run_phase() { # L1|L2
  local name="$1" out id rc fire=0
  [ "$name" = L2 ] && fire=1
  hdr "$name — pibar ask (repo $REPO)"
  # SC1's pre-swap half has to land while EM is still the process holding the warm
  # prefix, which means before `ask` submits: the run stops the engine the moment it
  # starts. It is read-only against the engine apart from the two warm requests.
  if [ "$name" = L1 ] && [ "$SC1" = 1 ] && [ "$DRY" = 0 ]; then sc1_pre; fi
  # `ask` names the handoff off the CLOCK SECOND (`r-<%Y-%m-%d-%H%M%S>`), and the pen refuses to
  # overwrite a handoff that already carries its receipt — so two legs started inside one second
  # ask for ONE file and the second is refused. A live leg runs for minutes and cannot collide;
  # a dry leg finishes inside its own second, so L2 always collided with L1. The gate waits for
  # the clock to move on rather than deleting what the first leg wrote (this script deletes
  # nothing), and the wait is on the live path too, where it costs a second and buys the same
  # guarantee.
  if [ -n "$LAST_ASK_ID" ]; then
    while [ "$(date +%Y-%m-%d-%H%M%S)" = "${LAST_ASK_ID#r-}" ]; do sleep 1; done
  fi
  # The brief and its §4 ride on every leg, dry included: a dry leg that names a body is the
  # write path, and that is the half of this gate T4b.3c3 made worth running.
  set -- ask --repo "$REPO" --deadline "$LEG_DEADLINE" --task "$BRIEF" --measure "$MEASURE"
  [ -n "$SESSION" ] && set -- "$@" --session "$SESSION"
  [ "$DRY" = 1 ] && set -- "$@" --dry-run

  out=$("$PIBAR" "$@" 2>&1); rc=$?
  printf '%s\n' "$out" | sed 's/^/  | /'
  if [ "$rc" != 0 ]; then
    red "$name: pibar ask refused (rc $rc, above)"
    FAIL="$FAIL
  FAIL  $name: ask refused (rc $rc)"
    return 1
  fi
  id=$(req_id "$out")
  [ -n "$id" ] || die "$name: no request id in ask's output"
  LAST_ASK_ID="$id"
  say "$name request: $id"
  if [ "$DRY" = 1 ]; then verdict_dry "$name" "$id"; return 0; fi
  say "watching: $(req_log "$id")"

  if ! watch_phase "$id" "$fire" "$PHASE_TIMEOUT"; then
    FAIL="$FAIL
  FAIL  $name: no terminal phase within ${PHASE_TIMEOUT}s"
    return 1
  fi
  # The read-back runs first, before the verdict greps the log: EM is up NOW, and every
  # second before the probe request is a second the restored cache sits untouched.
  if [ "$name" = L1 ] && [ "$DRY" = 0 ]; then
    sc1_post || FAIL="$FAIL
  FAIL  SC1: the post-restore read-back did not run"
  fi
  if [ "$name" = L1 ]; then verdict_L1 "$id"; else verdict_L2 "$id"; fi
}

# PB2's live residue, and it is read-only: the line pibar builds must name THIS
# box off the real record and the real port. The suite can only pin argv against a
# fake client — this is the real engine and the real models.json row.
check_main_line() {
  hdr "pibar main --print (read-only: the line you type after a swap)"
  local line rc
  line=$("$PIBAR" main --print 2>/dev/null); rc=$?
  printf '  %s\n' "${line:-(no line, rc $rc)}"
  check "pibar main --print exits 0" "$rc"
  grep -q -- '--provider Splash' <<<"$line"
  check "the line names provider Splash" $?
  grep -qF -- "--model $EM_MODEL" <<<"$line"
  check "the line names the main-leg model" $?
  if grep -q -- '--thinking' <<<"$line"; then check "no thinking level invented (SU4)" 1
  else check "no thinking level invented (SU4)" 0; fi
}

# ------------------------------------------------------------------- self-test

# The L2 trigger is the one piece a live run cannot rehearse cheaply: if the watcher
# never fires, the gate silently becomes L1 again and the run proves nothing. So it is
# rehearsed here against a synthetic request — a log that plays the swap, a state file
# that turns terminal, and a stand-in conductor whose command line is what the pkill
# matches. No pibar, no engine, no job.
selftest() {
  hdr "self-test — the L2 trigger, the phase watcher, and §0's parent id (nothing is started)"
  local root id log st dummy rc writer
  root=$(mktemp -d "$RUN_DIR/selftest-XXXXXX") || die "mktemp failed"
  mkdir -p "$root/log" "$root/state"
  LOG_DIR="$root/log"; STATE_DIR="$root/state"   # the watcher reads these two globals
  id="r-1999-01-01-000000"
  log="$LOG_DIR/$id.log"; st="$STATE_DIR/$id.json"

  printf '%s\n' "00:00:00  [run]  phase -> em_stopped" > "$log"
  printf '{"phase":"em_stopped"}' > "$st"
  # argv[0] is the whole phrase, so `pkill -f "pibar run <id>"` matches exactly what it
  # matches against a real launchd job, and NOT the guard's `pibar guard <id>`. It is
  # short-lived on purpose: if the watcher never fires, the wait below must time out in
  # seconds rather than hang the self-test.
  ( exec -a "pibar run $id" sleep 20 ) &
  dummy=$!
  sleep 1
  if pgrep -f "pibar run $id" >/dev/null 2>&1; then check "the stand-in conductor is matchable by the pkill pattern" 0
  else check "the stand-in conductor is matchable by the pkill pattern" 1; fi

  # The rest of the swap, on the same clock the real guard keeps: ED starts loading,
  # and only LATER does the takeover get logged — so a watcher that never fires returns
  # 0 anyway, and the kill check below is what catches it.
  (
    sleep 2; printf '%s\n' "00:00:02  [run]  phase -> ed_loading" >> "$log"
    sleep 4; printf '%s\n' "00:00:06  [guard]  guard: takeover — conductor pid $dummy is gone" >> "$log"
    printf '{"phase":"failed"}' > "$st"
  ) &
  writer=$!

  watch_phase "$id" 1 40; rc=$?
  wait "$writer" 2>/dev/null

  [ "$rc" = 0 ];                              check "the watcher saw the terminal phase" $?
  # `kill -0` on a KILLED child answers "alive" — a zombie is a process until it is
  # reaped — so the proof is the wait status: 137 is 128+9, SIGKILL, from our pkill.
  # Bounded by the stand-in's own 20 s, so a watcher that never fires FAILs, not hangs.
  wait "$dummy" 2>/dev/null; local wrc=$?
  [ "$wrc" = 137 ];                           check "the conductor was SIGKILLed at the ed_loading window (wait rc $wrc)" $?
  grep -q 'guard: takeover' "$log";           check "the takeover line is in the log the verdict reads" $?
  # and the guard's own line must never be a kill target
  ( exec -a "pibar guard $id" sleep 20 ) &
  local g=$!
  sleep 1
  if pgrep -f "pibar run $id" >/dev/null 2>&1; then check "the guard's command line is NOT matched by the run pattern" 1
  else check "the guard's command line is NOT matched by the run pattern" 0; fi
  kill -9 "$g" 2>/dev/null; wait "$g" 2>/dev/null

  # §0's parent id, as data. The id comes from `--session`; the first version put it in a BRE,
  # so an id carrying metacharacters matched nothing and FAILed a handoff that was fine, and the
  # unanchored pattern let a PREFIX of the id pass as the id. Both holes are checked here.
  local pf="$root/parent.md"
  printf '%s\n' '---' 'id: r-1999-01-01-000000' 'parent_session: 01a2(x)+[5]' '---' > "$pf"
  parent_named "$pf" '01a2(x)+[5]'; rc=$?
  [ "$rc" = 0 ];  check "an id with regex metacharacters is DATA, and it still matches" $?
  parent_named "$pf" '01a2'; rc=$?
  [ "$rc" != 0 ]; check "a PREFIX of the id is not the id (the check can still refuse)" $?
  parent_named "$pf" 'deadbeef'; rc=$?
  [ "$rc" != 0 ]; check "a different id is refused" $?

  [ -n "$root" ] && [ -d "$root" ] && rm -rf "$root"
  return 0
}

# ----------------------------------------------------------------------- main

trap 'printf "\n"; red "interrupted — the box may be mid-swap."; ylw "  engine:   $CTL/splash-ctl status $PORT"; ylw "  by hand:  pibar restore      (bring EM back now)"; ylw "  jobs off: pibar stop-jobs    (touches no engine)"; ylw "  freeze:   pibar hold \"why\""; exit 130' INT TERM

say "log: $OUT"

if [ "$SELFTEST" = 1 ]; then
  selftest
  hdr "self-test summary"
  printf '%s\n' "$PASS"; printf '%s\n' "$FAIL"
  if grep -q FAIL <<<"$FAIL"; then red "SELF-TEST: BROKEN — do not run the live gates on this script"; exit 1
  else grn "SELF-TEST: OK — the watcher fires, and the guard's line is not a kill target"; exit 0; fi
fi

show_box

if [ "$SC1_REPORT" = 1 ]; then
  sc1_report
  exit 0
fi

if [ "$SC1_PROBE" = 1 ]; then
  sc1_probe
  exit 0
fi

if [ "$CHECK" = 1 ]; then
  hdr "--check: nothing was started, no engine was touched"
  "$PIBAR" status 2>&1 | sed 's/^/  | /'
  check_main_line
  exit 0
fi

preflight || die "pre-flight did not pass — fix what it names and re-run (nothing was touched)"

if [ "$DRY" = 0 ] && [ "$ASSUME_YES" = 0 ]; then
  hdr "this is the one that stops your engine"
  ylw "  * SM (your main session) loses the engine; its next request fails."
  ylw "  * the box is unserved for minutes: ED is a 27B and a cold load is slow."
  ylw "  * keep this SSH window open; when it ends, tmux attach and run the resume line."
  printf '  type yes to start: '
  read -r ans
  [ "$ans" = yes ] || die "not started (you typed '$ans')"
fi

brief_write
[ "$DRY" = 1 ] && ylw "DRY RUN: every ENGINE verb below is a plan, not an act; the measures run"

case "$ONLY" in
  L1) run_phase L1 ;;
  L2) run_phase L2 ;;
  *)  run_phase L1; run_phase L2 ;;
esac

check_main_line

hdr "what the box looks like now (pibar doctor, read-only)"
doc_now=$("$PIBAR" doctor 2>&1)
if [ -n "$doc_now" ]; then printf '%s\n' "$doc_now" | sed 's/^/  | /'
else say "  clean: no stalled request, no live pibar job"; fi

hdr "summary"
printf '%s\n' "$PASS"
printf '%s\n' "$FAIL"
if [ "$DRY" = 1 ]; then
  # A dry run cannot pass a live gate, and printing PASS for one is exactly the
  # vacuous-gate trap: the line reads like evidence and proves nothing. A read-only
  # check that FAILED is still a failure, though — that is not live evidence either.
  if grep -q FAIL <<<"$FAIL"; then
    red "DRY RUN — and the read-only checks did NOT pass. Nothing was started."
    rc=1
  else
    ylw "DRY RUN — nothing was started, so NOTHING above is live evidence."
    ylw "The read-only checks (the built line, the box state) did run and did pass."
    say "to take the gates for real: $0 --only L1   then   $0 --only L2"
    rc=0
  fi
else
  # The line names what RAN: `--only L1` used to print "L1/L2 live: PASS", a paste-ready
  # claim for a gate that never happened.
  GATES=${ONLY:-L1/L2}
  if grep -q FAIL <<<"$FAIL"; then
    red "$GATES LIVE GATES: NOT CLEAN — read the FAIL lines above, then: pibar doctor"
    rc=1
  else
    grn "$GATES LIVE GATES: PASS"
    say "paste-ready gate line for the commit message:"
    say "  $GATES live: PASS on $(git -C "$HOME/.pi-pkgs/pibar" log --oneline -1 2>/dev/null | cut -d' ' -f1) — log: $OUT"
    rc=0
  fi
fi
say "full log: $OUT"
say "resume line for your SM: $(grep -h 'RESUME  pi ' "$LOG_DIR"/r-*.log 2>/dev/null | tail -1 | sed 's/.*RESUME  //; s/[[:space:]]*#.*//')"

# --try-main LAST: it replaces this shell with a real session, so everything worth
# logging is logged before the terminal is handed over.
if [ "$TRY_MAIN" = 1 ] && [ "$DRY" = 0 ]; then
  ylw "  --try-main: opening a real pi session on EM in THIS terminal (Ctrl-C to skip)."
  printf '  press Enter to run: '
  read -r _
  eval "exec >&3 2>&4; exec $PIBAR main"
fi

exit "$rc"
