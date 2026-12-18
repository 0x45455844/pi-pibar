#!/bin/bash
# Spawn census — count every process ONE happy-path `run` case starts.
#
# The trick: a directory of PATH shims, each logging its own argv and exec'ing the
# binary the suite's PATH would have found. Run one test case with the shim dir
# prepended (the harness seam: PIBAR_SPAWN_CENSUS names the dir), and the log is
# the census: every python3 boot, every tmux, every sleep, attributed by argv.
#
# The harness's OWN state.py reads (readState via spawnSync) resolve on the OUTER
# PATH and are not counted — this measures the conductor's children, not the test's.
#
# Usage:  tests/live/spawn-census.sh [test-name-pattern]
#         tests/live/spawn-census.sh --raw            # keep the raw log, print its path
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PATTERN="${1:-walks every phase}"
RAW="${RAW:-0}"; [ "${1:-}" = "--raw" ] && { RAW=1; PATTERN="${2:-walks every phase}"; }

SHIM="$(mktemp -d "${TMPDIR:-/tmp}/pibar-census-shim.XXXXXX")"
LOG="$SHIM/exec.log"
FAKE_BIN="$REPO/tests/fake-bin"

# The binaries pibar execs. Resolution PATH: FAKE_BIN first (so `date`, `tmux`,
# `launchctl` resolve to the suite's fakes, which is what the run would exec),
# then the system paths — and NOT the shim dir, or the wrappers chain.
RESOLVE="$FAKE_BIN:/bin:/usr/bin:/usr/sbin:/sbin"
for cmd in python3 tmux sleep date head sed awk cut tr wc mv cat basename dirname \
           ps lsof grep sh launchctl; do
  real="$(PATH="$RESOLVE" command -v "$cmd" || true)"
  [ -n "$real" ] || continue
  # Attribution: walk the parent chain to the pibar invocation that spawned this,
  # and tag the line `ask` or `run` — the row's gate counts the RUN's spawns only.
  # The walk uses ABSOLUTE /bin/ps and no shims: the shim dir is on PATH here, and a
  # shim that calls a shim is an infinite regress.
  printf '#!/bin/sh\np=$PPID; tag=other; i=0\nwhile [ "$p" -gt 1 ] && [ "$i" -lt 8 ]; do\n  i=$((i+1))\n  a=$(/bin/ps -o command= -p "$p" 2>/dev/null)\n  case "$a" in\n    *"pibar run "*) tag=run; break ;;\n    *"pibar ask "*) tag=ask; break ;;\n  esac\n  q=$(/bin/ps -o ppid= -p "$p" 2>/dev/null); p=${q//[!0-9]/}\ndone\nprintf '\''%%s\\t%%s\\t%%s\\n'\'' %s "$*" "$tag" >> "%s"\nexec %s "$@"\n' \
    "'$cmd'" "$LOG" "$real" > "$SHIM/$cmd"
  chmod 755 "$SHIM/$cmd"
done

: > "$LOG"
PIBAR_SPAWN_CENSUS="$SHIM" node --experimental-strip-types --no-warnings \
  --test --test-name-pattern "$PATTERN" "$REPO/tests/conductor-swap--happy-path.test.mjs" \
  > "$SHIM/test.out" 2>&1 || { echo "the censed run FAILED —"; tail -30 "$SHIM/test.out"; exit 1; }

echo "=== spawn census: one happy-path run ($PATTERN) ==="
RUN_LOG="$SHIM/run.log"
awk -F'\t' '$3=="run"' "$LOG" > "$RUN_LOG"
total=$(wc -l < "$RUN_LOG" | tr -d ' ')
echo "total spawns (the run invocation): $total   (whole case incl. ask: $(wc -l < "$LOG" | tr -d ' '))"
echo
echo "-- by binary (run only) --"
cut -f1 "$RUN_LOG" | sort | uniq -c | sort -rn
echo
echo "-- python3, by what it was asked --"
awk -F'\t' '$1=="python3"' "$RUN_LOG" | awk -F'\t' '{
  a=$2
  if (a ~ /-c /)                          k="python3 -c (one-liner)"
  else if (a ~ /state.py get /)           k="state.py get"
  else if (a ~ /state.py set /)           k="state.py set"
  else if (a ~ /state.py renew /)         k="state.py renew"
  else if (a ~ /state.py lease /)         k="state.py lease"
  else if (a ~ /state.py release /)       k="state.py release"
  else if (a ~ /state.py phase /)         k="state.py phase"
  else if (a ~ /state.py snapshot /)      k="state.py snapshot"
  else if (a ~ /state.py view /)          k="state.py view"
  else if (a ~ /state.py new /)           k="state.py new"
  else if (a ~ /state.py pids /)          k="state.py pids"
  else if (a ~ /state.py stale /)         k="state.py stale"
  else if (a ~ /state.py attempt /)       k="state.py attempt"
  else if (a ~ /state.py find-session/)   k="state.py find-session-record"
  else if (a ~ /handoff.py/)              k="handoff.py"
  else if (a ~ /\.py/)                    k="state.py other"
  else                                    k="python3 other"
  c[k]++
} END { for (k in c) printf "%4d  %s\n", c[k], k }' | sort -rn
echo
echo "-- state.py get, by key --"
awk -F'\t' '$1=="python3" && $2 ~ /state.py get /' "$RUN_LOG" | awk '{
  # argv: <state.py path> get <file> <key> [default]
  print $4
}' | sort | uniq -c | sort -rn
echo
echo "-- python3 -c, by snippet --"
awk -F'\t' '$1=="python3" && $2 ~ /-c/ {print substr($2,1,72)}' "$RUN_LOG" | sort | uniq -c | sort -rn
echo
echo "-- every binary, run only, full argv sample of each shape --"
awk -F'\t' '{print $1 "\t" substr($2,1,60)}' "$RUN_LOG" | sort | uniq -c | sort -rn | head -40

if [ "$RAW" = 1 ]; then
  echo; echo "raw log: $LOG"
else
  rm -rf "$SHIM"
fi
