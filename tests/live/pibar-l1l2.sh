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
#   (measured 25 Nov: the whole L1 swap, ED's cold load included, was 37s)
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
#   tests/live/pibar-l1l2.sh --dry       the whole plan, no engine verb, no job
#   tests/live/pibar-l1l2.sh             L1 then L2 (asks for `yes` first)
#   tests/live/pibar-l1l2.sh --only L1   one gate
#   options: --repo DIR (default ~/.tools/webuicat)  --session ID (the resume line)
#            --yes (skip the prompt)  --timeout S (per phase, default 1500)
#            --leg-deadline S (the delegate leg's budget, default 300)
#            --selftest  rehearse the L2 trigger against a synthetic request: no
#                        pibar, no engine, no job — run this before the real thing
#            --try-main  LAST: hand this terminal to `pibar main` for real, so the
#                        PB2 line is proven by an actual session opening on EM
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
EM_MODEL="${PIBAR_EM_MODEL:-unsloth/Qwen3.8-Flash-Next-GGUF:UD-Q4_K_XL}"
REPO="$HOME/.tools/webuicat"
SESSION="${PI_SESSION_ID:-}"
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
    --timeout)   PHASE_TIMEOUT="${2:-}"; shift 2 ;;
    --leg-deadline) LEG_DEADLINE="${2:-}"; shift 2 ;;
    -h|--help)   sed -n '2,37p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)           die "unknown argument '$1' (see --help)" ;;
  esac
done
case "$ONLY" in "" | L1 | L2) ;; *) die "--only takes L1 or L2" ;; esac
case "$PHASE_TIMEOUT" in '' | *[!0-9]*) die "--timeout wants seconds" ;; esac
case "$LEG_DEADLINE" in '' | *[!0-9]*) die "--leg-deadline wants seconds" ;; esac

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

run_phase() { # L1|L2
  local name="$1" out id rc fire=0
  [ "$name" = L2 ] && fire=1
  hdr "$name — pibar ask (repo $REPO)"
  set -- ask --repo "$REPO" --deadline "$LEG_DEADLINE"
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
  say "$name request: $id"
  if [ "$DRY" = 1 ]; then say "$name (dry): no state file, no job, no engine verb"; return 0; fi
  say "watching: $(req_log "$id")"

  if ! watch_phase "$id" "$fire" "$PHASE_TIMEOUT"; then
    FAIL="$FAIL
  FAIL  $name: no terminal phase within ${PHASE_TIMEOUT}s"
    return 1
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
  hdr "self-test — the L2 trigger and the phase watcher (nothing is started)"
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

[ "$DRY" = 1 ] && ylw "DRY RUN: every verb below is a plan, not an act"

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
