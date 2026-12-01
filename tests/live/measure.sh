#!/usr/bin/env bash
# measure.sh — the swap tax and both prefill rates, for schema A and schema B.
# RUN IT YOURSELF: it stops the engine a session may be sitting on.
#
#   SCHEMA=A ./measure.sh               dry run (default): print, touch nothing
#   SCHEMA=A ./measure.sh --go          M1-M3: swap legs + both prefill rates
#   SCHEMA=A ./measure.sh --go --long   + M4: the 150k prefix walk (~3 min)
#
#   A: EM strata:8080 (QFN) <-> ED splash:8100 (27B)   two servers, one resident
#   B: EM splash:8100 (QFN) <-> ED splash:8100 (27B)   one server, weights swapped
#
# Two rules the script enforces, because the box bites without them:
#   * MODEL is ALWAYS explicit. `splash-ctl` with MODEL unset serves the FIRST
#     entry of models.list — on this box that is the abliterated 27B, not QFN.
#     `strata-ctl` with STRATA_MODEL unset does not guess either: this install
#     dir holds two run configs (huihui and unsloth), so `up` refuses and exits.
#     The tag is the file stem minus "strata-" -> strata-unsloth-ud-q4_k_xl.json.
#   * the id actually served is read back from /v1/models and logged: a model id
#     does not identify a box (a local 27B and Splash2's share one string).
#   * ONE engine resident, on the ports this schema owns. A bystander engine on
#     any other port is stopped before M1 and NOT restored — decision 2 is part
#     of the measurement, and a co-resident strata is what OOM-killed a serving
#     strata mid-request (`mtl: Insufficient Memory`) while schema B ran. KEEP_PORTS="8080"
#     exempts a port when a session is sitting on it; the run then says so. A
#     server already holding a leg the run times cold is stopped too: `up` no-ops
#     on a ready server, so that leg would be timed warm and probed on the wrong
#     weights — and that stop is not exempt.
# EM is restored on every exit path, and the resume line is printed. Nothing else
# is: the run leaves the box with EM only, and you start whatever you want to read
# the results with.
set -uo pipefail

SCHEMA="${SCHEMA:-A}"
CTL="$HOME/.local/bin"
MAIN_PORT="${MAIN_PORT:-8080}"          # A: strata.  B: same port as ED.
ED_PORT="${ED_PORT:-8100}"
# EM is the SM session's engine: the declaration is $PI_MODEL, never a constant.
EM_QFN="${PI_MODEL:-}"
[ -n "$EM_QFN" ] || { echo "measure.sh: the SM session declares no PI_MODEL — EM is the SM session's engine, never a constant" >&2; exit 2; }
# Strata run-config tag (stem of <install-dir>/strata-<tag>.json, minus "strata-").
EM_TAG="${STRATA_MODEL:-unsloth-ud-q4_k_xl}"
ED_MODEL="${ED_MODEL:-unsloth/Qwen3.8-27B-GGUF:UD-Q6_K_XL}"
RESULTS="${RESULTS:-$HOME/.pi-pkgs/pibar/docs/results.tsv}"
# Every engine port on the box, for the residency gate. 8000 is the OMLX/MTPLX
# pair: not a leg of either schema, and still a second engine holding the GPU.
ENGINE_PORTS="${ENGINE_PORTS:-8000 8080 8100}"
KEEP_PORTS="${KEEP_PORTS:-}"
GO=0; LONG=0
for a in "$@"; do case "$a" in --go) GO=1;; --long) LONG=1;; *) echo "unknown arg: $a" >&2; exit 2;; esac; done
[ "$SCHEMA" = A ] || [ "$SCHEMA" = B ] || { echo "SCHEMA must be A or B" >&2; exit 2; }

now() { date +%s; }
dur() { python3 -c "import time,sys;print(f'{time.time()-float(sys.argv[1]):.1f}')" "$1"; }
tell(){ printf '\n== %s\n' "$*"; }
say() { echo "  would run: $*"; }
run() { if [ "$GO" = 1 ]; then eval "$*"; else say "$*"; fi; }
ask() { [ "$GO" = 1 ] || { say "$*"; return 0; }; eval "$*"; }
rec() { # phase metric value unit note
  echo "  -> $2 = $3 $4"
  [ "$GO" = 1 ] && printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$(date '+%Y-%m-%d %H:%M')" "$SCHEMA" "$1" "$2" "$3" "$4" "$5" >> "$RESULTS"
  return 0
}
# Reclaimable memory, for timing the purge after a stop. Three traps in vm_stat:
# the page size is 16 KiB on Apple Silicon (hardcoding 4096 under-reads 4x);
# "Pages tag-store free:" also matches /free/ and its $3 is the word "free:",
# which silently zeroes the term; and the counts end each line, so take $NF.
# Purgeable counts as reclaimable; "inactive" does not (it is file cache).
free_gb() { vm_stat | awk '/page size/{if (match($0,/[0-9]+/)) ps=substr($0,RSTART,RLENGTH)}
    /^Pages free:/{f=$NF} /^Pages speculative:/{s=$NF} /^Pages purgeable:/{p=$NF}
    END{print (f+s+p)*(ps?ps:4096)/1073741824}'; }
rss_gb()  { ps -axo rss,comm | grep -Ei "$1" | grep -v grep | awk '{s+=$1} END {printf "%.1f", s/1048576}'; }
# Who answers on a port, for the note column. Read BEFORE the stop that erases it.
engine_of() { # port -> strata[:model] | splash[:model] | none
  local pid args model
  pid=$(lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1)
  [ -n "$pid" ] || { echo none; return 0; }
  args=$(ps -o command= -p "$pid" 2>/dev/null)
  case "$args" in *strata*) echo -n strata ;; *) echo -n splash ;; esac
  model=$(printf '%s' "$args" | sed -n 's/.*--model[= ]\([^ ]*\).*/\1/p')
  echo "${model:+:$model}"
}
# Which engine is on which port, per schema. In B both legs share :8100, so the
# main leg is NOT on MAIN_PORT — that mistake is why this block names engines.
if [ "$SCHEMA" = A ]; then EM_PORT="$MAIN_PORT"; EM_ENGINE=strata
else                         EM_PORT="$ED_PORT";   EM_ENGINE=splash; fi
ED_ENGINE=splash
if [ "$SCHEMA" = A ]; then OWNED_PORTS="$MAIN_PORT $ED_PORT"; LEGS="strata:$MAIN_PORT,splash:$ED_PORT"
else                         OWNED_PORTS="$ED_PORT";          LEGS="splash:$ED_PORT"; fi
# What each leg actually served, read back while it was up; M3 compares the row
# against these. Initialized because the script runs under `set -u`.
EM_SERVED=""; ED_SERVED=""

# Which engine ports are answering. RSS is NOT the probe: strata's weights are
# mmap'd clean file, so after a page-cache purge `ps` reads 0.0 GB for an engine
# that is alive, holding its GPU allocations, and OOMs on the next request.
resident_ports() { # -> "8080:strata 8100:splash" for every listener on ENGINE_PORTS
  local p e out=""
  for p in $ENGINE_PORTS; do e=$(engine_of "$p"); [ "$e" = none ] || out="$out $p:${e%%:*}"; done
  echo "${out# }"
}
bystanders() { # -> resident engines on ports this schema does not own (KEEP_PORTS exempt)
  local p e out=""
  for p in $ENGINE_PORTS; do
    case " $OWNED_PORTS $KEEP_PORTS " in *" $p "*) continue ;; esac
    e=$(engine_of "$p"); [ "$e" = none ] || out="$out $p:${e%%:*}"
  done
  echo "${out# }"
}
# A server already holding a leg the run is about to time is a measurement bug, not
# a residency one: `up` no-ops on a ready server, so M1 would report a warm start
# and probe whatever weights happen to be loaded. KEEP_PORTS does not exempt this —
# exempting it would mean running A for numbers that are not A's.
stale_legs() { # -> listeners on owned ports that are not the EM port
  local p e out=""
  for p in $OWNED_PORTS; do
    [ "$p" = "$EM_PORT" ] && continue
    e=$(engine_of "$p"); [ "$e" = none ] || out="$out $p:${e%%:*}"
  done
  echo "${out# }"
}
# The two fields that tell the two legs apart. The engines spell the same weights
# differently (strata: qwen3.8-flash-next-unsloth-ud-q4_k_xl; splash: the HF id),
# so "is this the model I asked for?" is answered on family and quant, not string.
sig() { # model id -> flash/q4 | 27b/q6 | other/?
  local s; s=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
  case "$s" in *flash-next*) printf flash ;; *27b*) printf 27b ;; *) printf other ;; esac
  printf /
  case "$s" in *q4*) printf q4 ;; *q6*) printf q6 ;; *q8*) printf q8 ;; *) printf '?' ;; esac
  printf '\n'
}
same_weights() { [ -n "$1" ] && [ "$(sig "$1")" = "$(sig "$2")" ]; }

key_of() { case "$1" in
    strata) "$CTL/strata-ctl" key --show "$2" ;;
    *)      "$CTL/splash-ctl" key --show "$2" ;;
  esac; }
log_of() { case "$1" in
    strata) echo "$HOME/.tools/strata/strata-$EM_TAG.log" ;;
    *)      echo "$HOME/Library/Logs/splash/serve-$2.log" ;;
  esac; }

# Commands as STRINGS so a dry run prints exactly what --go would run.
# EM_RESTART exists because `up` is idempotent: a server already up keeps the
# weights it started with, so restoring the WRONG model needs the restart.
if [ "$SCHEMA" = A ]; then
  EM_UP="STRATA_MODEL=$EM_TAG \"$CTL/strata-ctl\" up $MAIN_PORT"
  EM_RESTART="STRATA_MODEL=$EM_TAG \"$CTL/strata-ctl\" restart $MAIN_PORT"
  EM_STOP="\"$CTL/strata-ctl\" stop $MAIN_PORT"
else
  EM_UP="MODEL=$EM_QFN \"$CTL/splash-ctl\" up $ED_PORT"
  EM_RESTART="MODEL=$EM_QFN \"$CTL/splash-ctl\" restart $ED_PORT"
  EM_STOP="\"$CTL/splash-ctl\" stop $ED_PORT"
fi
ED_UP="MODEL=$ED_MODEL \"$CTL/splash-ctl\" up $ED_PORT"
ED_STOP="\"$CTL/splash-ctl\" stop $ED_PORT"

# Poll /v1/models until the engine answers, then report the id it really serves.
wait_ready() { # engine port timeout -> prints the served id
  local eng="$1" port="$2" lim="${3:-900}" t0 k
  t0=$(now); k=$(key_of "$eng" "$port")
  while [ "$GO" = 1 ] && [ "$(($(now) - t0))" -lt "$lim" ]; do
    if curl -sf -m 5 -H "Authorization: Bearer $k" "http://127.0.0.1:$port/v1/models" \
         | python3 -c 'import json,sys;print(json.load(sys.stdin)["data"][0]["id"])' 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  echo ""; return 1
}

# Poll until free memory stops climbing — the purge is what we are timing.
# Two consecutive samples that no longer climb end the wait. (The first draft
# seeded prev=-1, so its "stopped climbing" test was true on sample one and
# every ram_settle_s row it wrote was sleep granularity, not a purge.)
wait_free_gb() {
  local prev=0 cur=0 flat=0 i=0
  while [ "$i" -lt 90 ]; do
    cur=$(free_gb)
    if awk -v a="$cur" -v b="$prev" 'BEGIN{exit !(a-b < 0.2)}'; then
      flat=$((flat+1)); [ "$flat" -ge 2 ] && { printf '%.1f' "$cur"; return; }
    else flat=0; fi
    prev="$cur"; sleep 2; i=$((i+1))
  done
  printf '%.1f' "$cur"
}

probe() { # engine port ntoks tag -> prefill rate for genuinely NEW tokens
  python3 - "$2" "$(key_of "$1" "$2")" "$3" "$4" <<'PY'
import json, sys, time, urllib.request
port, key, n, tag = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
base = f"http://127.0.0.1:{port}/v1"
H = {"Content-Type": "application/json", "Authorization": f"Bearer {key}"}
mid = json.load(urllib.request.urlopen(urllib.request.Request(f"{base}/models", headers=H)))["data"][0]["id"]
unit = f"probe-{tag}-{n}-word-run "            # unique per call: nothing is reused
prompt = (unit * (n // 4 + 2))[: n * 4]
body = json.dumps({"model": mid, "messages": [{"role": "user", "content": prompt}],
                   "max_tokens": 1, "stream": False}).encode()
t = time.time()
try:
    d = json.load(urllib.request.urlopen(
        urllib.request.Request(f"{base}/chat/completions", data=body, headers=H), timeout=1800))
    dt = time.time() - t
    pt = d.get("usage", {}).get("prompt_tokens") or n
    print(f"{dt:.1f}\t{pt}\t{pt/dt:.0f}")
except Exception as e:
    print(f"failed\t0\t0\t{e}")
PY
}

# One stamp line per run: a number with no build on it is an orphan, and the
# whole reason to re-measure is that the logged numbers came from an older one.
# It names the engine it probed (the old one printed `strata=` during a schema B
# run, which is how a co-resident strata hid in the provenance) and every port
# still answering, so the stamp is the residency tripwire as well as the build.
stamp() {
  python3 - "$SCHEMA" "$LEGS" "$(resident_ports)" <<'PY'
import json, os, subprocess, sys, time, urllib.request
schema, legs, resident = sys.argv[1], sys.argv[2], sys.argv[3]
CTL = os.path.expanduser("~/.local/bin")
def sh(*a):
    try: return subprocess.run(a, capture_output=True, text=True, timeout=20).stdout.strip() or "?"
    except Exception: return "?"
def get(engine, port, path):
    key = sh(f"{CTL}/{engine}-ctl", "key", "--show", port)
    return json.load(urllib.request.urlopen(urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        headers={"Authorization": f"Bearer {key}"}), timeout=5))
# Each engine reports its knobs on its own endpoint: strata answers /metrics as
# JSON, splash answers /status (its /metrics is Prometheus text).
def build(engine, port):
    try:
        if engine == "strata":
            e = get(engine, port, "/metrics")["engine"]
            return (f"strata:{port}={e.get('version')} spec={e.get('spec')}"
                    f" drafting={e.get('drafting')} prefill_cap={e.get('prefill_cap')}")
        s = get(engine, port, "/status")
        kv = ((s.get("identity") or {}).get("kv") or {}).get("format")
        draft = (((s.get("memory_plan") or {}).get("model") or {})
                 .get("memory") or {}).get("draft_weights_bytes")
        return (f"splash:{port}={sh('splash','--version').removeprefix('Splash ')}"
                f" ctx={s.get('maximum_context_tokens')} kv={kv}"
                f" draft={'yes' if draft else 'no'}")
    except Exception:
        return f"{engine}:{port}=down"
mem = int(sh("sysctl", "-n", "hw.memsize").split("?")[0] or 0) // 2**30
print("  ".join([
    f"# {time.strftime('%Y-%m-%d %H:%M')}  schema={schema}",
    f"splash_build={sh('splash','--version').removeprefix('Splash ')}",
    "legs: " + ", ".join(build(*(p.split(":"))) for p in legs.split(",") if p),
    f"resident={resident or 'none'}",
    f"box={sh('sysctl','-n','machdep.cpu.brand_string')} {mem} GB"]))
PY
}

# Decision 2 is part of the measurement, not a courtesy: a second resident engine
# changes every number on the page. A bystander is stopped and NOT restored — the
# run leaves the box with EM only, and reading the results is your own choice of
# engine afterwards.
gate_residency() {
  local list stale p eng t0 g
  list=$(bystanders); stale=$(stale_legs)
  if [ -z "$list" ] && [ -z "$stale" ]; then
    echo "  residency gate: clean — resident: $(resident_ports | tr ' ' ',')"
    [ -n "$KEEP_PORTS" ] && echo "    (KEEP_PORTS=$KEEP_PORTS is exempt: decision 2 is not enforced on it)"
    return 0
  fi
  [ -n "$list" ] && {
    echo "  residency gate: a second engine is resident on a port schema $SCHEMA does not own:"
    for p in $list; do echo "    :${p%%:*} is ${p##*:}"; done
  }
  [ -n "$stale" ] && {
    echo "  a server already holds a leg this run times cold (its \`up\` would no-op):"
    for p in $stale; do echo "    :${p%%:*} is ${p##*:}"; done
  }
  if [ "$GO" != 1 ]; then
    for p in $list $stale; do echo "  would run: $CTL/${p##*:}-ctl stop ${p%%:*}"; done
    echo "  (dry run: nothing stopped). Two engines do not fit — SPIKE: co-residency is out."
    return 0
  fi
  echo "  Stopping them now, and NOT restoring them. A live session on that port loses"
  echo "  its engine here: that is the OOM that killed a serving strata mid-request"
  echo "  while schema B ran. To exempt a port: KEEP_PORTS=\"<port>\" SCHEMA=$SCHEMA $0 --go"
  for p in $list; do
    eng="${p##*:}"; t0=$(now)
    "$CTL/${eng}-ctl" stop "${p%%:*}" >/dev/null 2>&1
    g=$(wait_free_gb)
    rec M0 bystander_stop_s "$(dur "$t0")" s "${eng} on :${p%%:*} stopped, free now ${g} GB (not restored)"
  done
  for p in $stale; do
    eng="${p##*:}"; t0=$(now)
    "$CTL/${eng}-ctl" stop "${p%%:*}" >/dev/null 2>&1
    g=$(wait_free_gb)
    rec M0 stale_leg_stop_s "$(dur "$t0")" s "${eng} on :${p%%:*} stopped so its leg is timed cold (not restored)"
  done
  echo "  residency gate: resident now $(resident_ports | tr ' ' ',')"
}

# Does the catalogue row name the weights this leg actually served? Read-only:
# the measurement reports the gap, following the swap stays a hand command.
row_vs_served() { # provider label served_id
  python3 - "$1" "$2" "$3" <<'PY'
import json, os, sys
from pathlib import Path
name, label, served = sys.argv[1], sys.argv[2], sys.argv[3]
path = Path(os.environ.get("ENGINE_SYNC_MODELS") or Path.home() / ".pi/agent/models.json")
if not served:
    print(f"  {name} [{label}]: the leg never came up — nothing to compare"); raise SystemExit
try:
    entry = json.loads(path.read_text()).get("providers", {}).get(name)
except Exception as exc:
    print(f"  {name} [{label}]: cannot read {path}: {exc}"); raise SystemExit
if entry is None:
    print(f"  {name} [{label}]: no provider {name!r} in {path.name}"); raise SystemExit
listed = [m.get("id") for m in entry.get("models") or []]
if served in listed:
    print(f"  {name} [{label}]: served {served} — the row lists it, nothing to adopt")
else:
    print(f"  {name} [{label}]: served {served} — the row lists {listed}: STALE")
PY
}

tell "schema $SCHEMA — pre-flight (nothing stopped yet)"
echo "  EM: $EM_ENGINE:$EM_PORT ($(sig "$EM_QFN") $EM_QFN)"
echo "  ED: $ED_ENGINE:$ED_PORT ($(sig "$ED_MODEL") $ED_MODEL)"
echo "  resident: $(resident_ports | tr ' ' ',')"
echo "  free $(free_gb | awk '{printf "%.1f GB", $1}'), rss strata $(rss_gb strata) GB / splash $(rss_gb splash) GB"
echo "  RSS is not residency: an mmap'd engine reads 0.0 GB and still holds the GPU."
[ "$GO" = 1 ] || echo "  MODEL is passed explicitly on BOTH legs; this is a dry run."

tell "exit rule: EM is up and the resume line is printed on every path"
if [ "$GO" = 1 ]; then
  RESTORED=0
  restore() {
    [ "$RESTORED" = 1 ] && return; RESTORED=1
    local id
    echo "  restoring EM (schema $SCHEMA)..."
    id=$(wait_ready "$EM_ENGINE" "$EM_PORT" 5) || id=""
    if same_weights "$id" "$EM_QFN"; then
      echo "  EM already up on the main leg: $EM_ENGINE:$EM_PORT serving $id"
    else
      if [ -n "$id" ]; then
        echo "  :$EM_PORT answers $(sig "$id") ($id), not the main leg $(sig "$EM_QFN")"
      fi
      eval "$EM_UP" >/dev/null 2>&1
      id=$(wait_ready "$EM_ENGINE" "$EM_PORT" 900) || id=""
      if [ -n "$id" ] && ! same_weights "$id" "$EM_QFN"; then
        # `up` no-ops on a server that is already up, so a wrong-model EM needs
        # the restart: printing "restoring EM" over a 27B would be a lie.
        echo "  still $(sig "$id") after up — restarting with the main leg weights"
        eval "$EM_RESTART" >/dev/null 2>&1
        id=$(wait_ready "$EM_ENGINE" "$EM_PORT" 900) || id=""
      fi
      echo "  EM: $EM_ENGINE:$EM_PORT serving ${id:-NONE}"
      if [ -z "$id" ]; then echo "  EM IS DOWN — start it by hand: $EM_UP"; fi
    fi
    echo "  resume: pi --session <id> on $EM_ENGINE:$EM_PORT"
    echo "  bystanders stopped by the residency gate are not restored."
  }
  # EXIT alone does not fire on Ctrl-C, and decision 9 has no exceptions. Set
  # before M1: a Ctrl-C during the first leg also leaves EM down.
  trap restore EXIT
  trap 'restore; exit 130' INT TERM

  # Both legs time a swap AWAY from a resident EM. With EM already down there is
  # no swap to time, and the script would record the stop of nothing as a leg of
  # the tax — so refuse before touching anything.
  em_id=$(wait_ready "$EM_ENGINE" "$EM_PORT" 5) || em_id=""
  [ -n "$em_id" ] || {
    echo "  EM ($EM_ENGINE:$EM_PORT) is not answering — there is nothing to swap away from."
    echo "  Start it first, then re-run:  $EM_UP"
    RESTORED=1; exit 3
  }
  echo "  EM resident: $EM_ENGINE:$EM_PORT serving $em_id"
  same_weights "$em_id" "$EM_QFN" \
    || echo "  WARNING: EM serves $em_id, not the main leg ($EM_QFN)."
  # After the EM check and before the stamp: a refused run must not have stopped
  # anything, and the stamp describes the box the numbers are taken on.
  gate_residency
  stamp >> "$RESULTS"
else
  gate_residency
fi

tell "M1  ED leg: stop EM -> RAM settles -> ED ready -> 27B prefill"
if [ "$GO" = 1 ]; then EM_BEFORE=$(engine_of "$EM_PORT"); FREE0=$(free_gb); fi
t0=$(now); ask "$EM_STOP"
if [ "$GO" = 1 ]; then
  rec M1 stop_EM_s "$(dur "$t0")" s "EM was $EM_BEFORE"
  t1=$(now); g=$(wait_free_gb)
  rec M1 ram_settle_s "$(dur "$t1")" s "free $(awk -v x="$FREE0" 'BEGIN{printf "%.1f",x}') -> ${g} GB"
fi
t0=$(now); ask "$ED_UP"
if [ "$GO" = 1 ]; then
  id=$(wait_ready "$ED_ENGINE" "$ED_PORT" 900); echo "  served: ${id:-NONE}"; ED_SERVED=$id
  rec M1 ED_ready_s "$(dur "$t0")" s "id=$id"
  for n in 8000 32000; do
    r=$(probe "$ED_ENGINE" "$ED_PORT" "$n" "ed$n"); IFS=$'\t' read -r s pt rate _ <<<"$r"
    rec M1 "ED_prefill_${n}_tok_s" "${rate:-0}" tok/s "${pt} tok in ${s}s, one token out"
  done
  rec M1 ED_rss_gb "$(rss_gb splash)" GB "27B resident"
fi

tell "M2  EM leg: stop ED -> RAM settles -> EM ready -> QFN prefill (the A-vs-B question)"
if [ "$GO" = 1 ]; then ED_BEFORE=$(engine_of "$ED_PORT"); FREE0=$(free_gb); fi
t0=$(now); ask "$ED_STOP"
if [ "$GO" = 1 ]; then
  rec M2 stop_ED_s "$(dur "$t0")" s "ED was $ED_BEFORE"
  t1=$(now); g=$(wait_free_gb)
  rec M2 ram_settle_s "$(dur "$t1")" s "free $(awk -v x="$FREE0" 'BEGIN{printf "%.1f",x}') -> ${g} GB"
fi
t0=$(now); ask "$EM_UP"
if [ "$GO" = 1 ]; then
  id=$(wait_ready "$EM_ENGINE" "$EM_PORT" 900); echo "  served: ${id:-NONE}"; EM_SERVED=$id
  rec M2 EM_ready_s "$(dur "$t0")" s "id=$id"
  for n in 8000 32000; do
    r=$(probe "$EM_ENGINE" "$EM_PORT" "$n" "em$n"); IFS=$'\t' read -r s pt rate _ <<<"$r"
    rec M2 "EM_prefill_${n}_tok_s" "${rate:-0}" tok/s "${pt} tok in ${s}s, one token out"
  done
fi

tell "M3  the catalogue that has to follow the swap (read-only: nothing is written)"
# The old M3 ran `engine-sync --adopt --write` blind: in schema A it asked Splash
# about an engine M2 had just stopped, so it could only ever print "connection
# refused", and in schema B it wrote to pi's config to follow a swap the row has
# no room for. M3 answers the question instead: does the row name the weights the
# leg served? — compared against the id each leg read back while it was up.
if [ "$SCHEMA" = A ]; then
  echo "  two providers, two ports: Strata :$MAIN_PORT and Splash :$ED_PORT each own a row."
else
  echo "  one provider, one port: the row cannot move, so the two legs cannot both match it."
fi
if [ "$GO" = 1 ]; then
  if [ "$SCHEMA" = A ]; then
    row_vs_served Strata "EM leg" "$EM_SERVED"
    row_vs_served Splash "ED leg" "$ED_SERVED"
    echo "  live check on the engine that is up now (EM):"
    ask "python3 \$HOME/.pi/scripts/engine-sync.py --provider Strata"
    echo "  Splash :$ED_PORT is down by construction after M2 — nothing to ask it."
    echo "  Its live check belongs after M1, or in schema B."
  else
    row_vs_served Splash "EM leg (the row's own weights)" "$EM_SERVED"
    row_vs_served Splash "ED leg (same provider, other weights)" "$ED_SERVED"
    echo "  live check on the engine that is up now (EM):"
    ask "python3 \$HOME/.pi/scripts/engine-sync.py --provider Splash"
  fi
else
  echo "  dry run: no leg ran, so no leg served anything to compare the rows against."
fi
echo "  nothing was written. To follow a swap by hand:"
echo "    python3 \$HOME/.pi/scripts/engine-sync.py --provider <NAME> --adopt --write"

tell "M4  prefix reuse over a long session (schema B's daily-drive question)"
if [ "$LONG" = 1 ] && [ "$GO" = 1 ]; then
  LOG=$(log_of "$EM_ENGINE" "$EM_PORT"); echo "  log: ${LOG:-none found}"
  [ -n "${LOG:-}" ] && python3 - "$EM_PORT" "$(key_of "$EM_ENGINE" "$EM_PORT")" "$LOG" "$SCHEMA" <<'PY'
import json, os, re, sys, time, urllib.request
port, key, log, schema = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
base, H = f"http://127.0.0.1:{port}/v1", {"Content-Type": "application/json",
                                          "Authorization": f"Bearer {key}"}
row = json.load(urllib.request.urlopen(urllib.request.Request(f"{base}/models", headers=H)))["data"][0]
mid, ctx = row["id"], row.get("max_model_len") or row.get("context_length") or 0
mark, msgs, per = os.path.getsize(log), [], 15000
# The walk stops short of the window instead of being refused inside it: a turn
# that 400s past max_model_len is a harness bug, not a measurement (measured: turn
# 7 died at ~281k on a 262 144 window, and the reuse table lost its last row).
print(f"  window {ctx or 'unknown'} tokens; the walk stops before it")
print(f"  {'turn':>4} {'prompt':>8} {'cached':>8} {'reuse':>6} {'wall s':>7}")
last, growth = 0, 3 * per
for i in range(1, 11):
    if ctx and last and last + growth > ctx - 4096:
        print(f"  turn {i} not sent: {last} + ~{growth} would pass the {ctx} window")
        break
    filler = " ".join(f"filler{schema}{i}{j} alpha beta gamma delta" for j in range(per // 4))
    msgs.append({"role": "user", "content": filler})
    msgs.append({"role": "assistant", "content": f"noted {i}"})
    body = json.dumps({"model": mid, "messages": msgs[-40:], "max_tokens": 4}).encode()
    t = time.time()
    try:
        d = json.load(urllib.request.urlopen(
            urllib.request.Request(f"{base}/chat/completions", data=body, headers=H), timeout=1800))
        pt = d.get("usage", {}).get("prompt_tokens", 0)
    except Exception as e:
        print(f"  turn {i} failed: {e}"); break
    if last: growth = max(pt - last, 1)
    last = pt
    print(f"  {i:>4} {pt:>8} {'':>8} {'':>6} {time.time()-t:>7.1f}")
with open(log, "rb") as f:
    f.seek(mark); txt = f.read().decode(errors="replace")
sp = re.findall(r"input ([\d,]+) · cached ([\d,]+)", txt)
st = re.findall(r"prompt ([\d,]+) tokens = ([\d,]+) reused \+ ([\d,]+) read in ([\d.]+) ms", txt)
print(f"  engine-reported reuse ({'splash' if sp else 'strata' if st else 'nothing logged'}):")
for a, b in sp:
    a, b = int(a.replace(",", "")), int(b.replace(",", ""))
    print(f"    input {a:>7}  cached {b:>7}  {100*b/max(a,1):5.1f}%")
for a, b, c, d in st:
    a, b, c = (int(x.replace(",", "")) for x in (a, b, c))
    print(f"    prompt {a:>7}  reused {b:>7}  new {c:>6}  {100*b/max(a,1):5.1f}%  {c/(float(d)/1000):.0f} tok/s on the new part")
PY
else
  echo "  skipped (needs --go --long). This is the number that says whether B can be"
  echo "  daily-driven: a 150k-token session that stops reusing its prefix turns"
  echo "  every turn into a re-prefill, and no swap tax accounting survives that."
fi

tell "finished"
[ "$GO" = 1 ] && echo "  the EXIT trap now restores EM if it is not already up."

tell "what to do with the numbers"
cat <<TXT
  swap tax (A) = stop_EM + settle + ED_ready + stop_ED + EM_ready
  swap tax (B) = stop_ED + settle + EM_ready            (one server, so one leg shorter)
  worth it     = wall(remote delegate) - wall(local delegate) > ~3 x swap tax

  M0 (bystander_stop_s) is what makes these one-engine numbers: an engine on a
  port the schema does not own is stopped before M1 and not restored, so the box
  is left with EM only and you choose what to read the results on.

  The A-vs-B question is not the tax, it is M2: QFN's prefill on splash against
  strata's 1 357 tok/s measured today. If splash wins on the current build, B
  wins on both axes and A is only the rehearsal.
  Rows append to $RESULTS (date, schema, phase, metric, value, unit, note), under
  a per-run stamp line (hash-prefixed): splash build, strata build and its
  prefill knobs, box.
TXT
