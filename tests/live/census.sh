#!/usr/bin/env bash
# census.sh — SU6a: what a switch costs on this box, family by family, and what survives it.
#
# WHAT IT MEASURES, for every family whose engine runs on this box:
#   stop -> RAM settle -> up   the tier-1 restart in wall seconds (stop_s, ram_settle_s,
#                              up_s, and their sum switch_s — the price of the rung)
#   the in-process switch      the same box's seconds where the SERVER changes what it
#                              serves without dying — the dynamic rung (inproc_s) and the
#                              verdict dynamic_rung: beats / loses / n-a. Placement on the
#                              rung must BEAT the restart, not merely differ from it.
#   what survives it           the served id (served_id), the prefix cache (cache_survives)
#                              and a resumed session (resume_survives)
# It appends rows to docs/results.tsv AND prints the lines docs/engines.md's table will
# carry, so the ladder is written from a measurement instead of an argument.
#
# WHY IT REFUSES A RESIDENT ENGINE: measured beside a live engine the number is the memory
# guard under contention, not the switch. So --go ends the run while ANY engine port
# answers, and NAMES the ports; it stops nothing itself. That is where it parts from
# tests/live/measure.sh, which may stop bystanders because its numbers are a schema's and
# not a family's. The launch stays your keystroke: stop Splash, run this, start Splash off
# the SSD cache, come back.
#
#   tests/live/census.sh              dry run (default): every verb and every port it would
#                                     touch — and it touches none: no engine verb, no row,
#                                     no table file
#   tests/live/census.sh --check      read-only: what the box answers right now (a GET is
#                                     not a verb; nothing starts, stops, or is written)
#   tests/live/census.sh --go         the measurement, in a window with no engine resident
#   options  --families "splash strata"   measure only these families
#            --spare "<PROVIDER>,..."       measure a provider engines.json does not declare
#                                         (a spare with no ctl twin answers the no-shim
#                                         refusal: MTPLX is parked, and a parked engine
#                                         has no verb to measure)
#            --results PATH                results.tsv to append to (default docs/results.tsv)
#            --table PATH                  also write the engines.md lines to this file
#   env      CTL                          where the family ctls live (default ~/.local/bin)
#            PIBAR_MODELS_JSON / PI_CODING_AGENT_DIR   pi's declaration seam
#                                         (lib/leg.py); PIBAR_ENGINES_JSON /
#                                         PIBAR_HOME — pibar's own (lib/engines.py),
#                                         so the census cannot see a different box
#                                         than the conductor does
#            MODEL_<FAMILY>               the weights to start. Default: the provider's
#                                         first declared model. MODEL always reaches the ctl
#            BRING_UP                     the line printed on every exit path to put an
#                                         engine back (default: the first family's up)
#            POLL_S / READY_S / SETTLE_S  the ready poll's step and bound, the RAM settle's
#                                         step (defaults 2 / 900 / 2)
#            WARM_TOKENS                  the prefix the cache probe warms (default 4000)
#            RAM_FLOOR_GB                 named in the settle's note. The census REPORTS a
#                                         floor it did not reach; it does not abort — a
#                                         census row is a fact, not a leg
#
# WHAT IT LEAVES THE BOX IN: no engine. That is the window. Every exit path prints the
# command that brings an engine back; the census never brings one back itself, because a
# census that starts an engine on the way out has become the bystander it refuses.
#
# EXIT CODES: 0 the run said what it had to say — a REFUSED family is an answer the
# table carries, not a failure; 2 a bad call; 3 the residency gate refused the run, or the
# declarations are not there; 4 a family was attempted and did not come back — the rows
# it wrote are real, and the run is incomplete.
set -uo pipefail

CTL="${CTL:-$HOME/.local/bin}"
REPO="${REPO:-$HOME/.pi-pkgs/pibar}"
MODELS_JSON="${PIBAR_MODELS_JSON:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/models.json}"
PIBAR_HOME_RESOLVED="${PIBAR_HOME:-$HOME/Library/Application Support/pibar}"
ENGINES_JSON="${PIBAR_ENGINES_JSON:-$PIBAR_HOME_RESOLVED/config/engines.json}"
RESULTS="${RESULTS:-$REPO/docs/results.tsv}"
RUNID="SU6a"
TABLE=""
GO=0
CHECK=0
FAMILIES="${FAMILIES:-}"
SPARE="${SPARE:-}"

while [ $# -gt 0 ]; do
  case "$1" in
    --go) GO=1 ;;
    --check) CHECK=1 ;;
    --families) FAMILIES="${2:-}"; shift ;;
    --spare) SPARE="${2:-}"; shift ;;
    --results) RESULTS="${2:-}"; shift ;;
    --table) TABLE="${2:-}"; shift ;;
    -h|--help)
      # The header IS the help: print the comment block, stop at the first line that is
      # not one, and the two can never drift apart.
      awk 'NR>1 && /^#/ { sub(/^# ?/, ""); print; next } NR>1 { exit }' "$0"
      exit 0 ;;
    *) echo "census.sh: unknown arg: $1" >&2; exit 2 ;;
  esac
  shift
done

POLL_S="${POLL_S:-2}"
READY_S="${READY_S:-900}"
SETTLE_S="${SETTLE_S:-2}"
WARM_TOKENS="${WARM_TOKENS:-4000}"
RAM_FLOOR_GB="${RAM_FLOOR_GB:-48}"
LOCAL_HOSTS="${PIBAR_LOCAL_HOSTS:-127.0.0.1 localhost ::1}"
ENGINE_PORTS="${ENGINE_PORTS:-}"

WORK="$(mktemp -d "${TMPDIR:-$HOME}/pibar-census.XXXXXX")" || exit 2
trap 'rm -rf "$WORK"' EXIT

# -------------------------------------------------------------------- printers
# Commands live as STRINGS, so a dry run prints exactly what --go would shell: a dry run
# that ran a second, gentler program would be a preview of nothing.
say() { echo "      would run: $*"; }
do_() { if [ "$GO" = 1 ]; then eval "$*"; else say "$*"; fi; }
tell() { printf '\n== %s\n' "$*"; }

rows=0
rec() { # family metric value unit note
  [ "$GO" = 1 ] || return 0
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$(date '+%Y-%m-%d %H:%M')" "$1" "$RUNID" "$2" "$3" "$4" "$5" >> "$RESULTS"
  rows=$((rows + 1))
}

# The engines.md lines. Printed in every mode (a dry run shows the shape it will write);
# written to a file only under --go, so a dry run cannot leave a document behind.
TBL="$WORK/table.md"
: > "$TBL"
tbl() { # family tier shim restart inproc survives
  printf '| %s | %s | %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4" "$5" "$6" >> "$TBL"
}
print_table() {
  echo "  the docs/engines.md table lines (these numbers are this run's):"
  echo '  | family | tier | shim | restart (stop + settle + up) | in-process switch | survives |'
  echo '  |---|---|---|---|---|---|'
  cat "$TBL"
  [ -n "$TABLE" ] && [ "$GO" = 1 ] && echo "  written to $TABLE"
}

# -------------------------------------------------------------------- box probes
now() { date +%s; }
dur() { python3 -c "import time,sys;print(f'{time.time()-float(sys.argv[1]):.1f}')" "$1"; }

# Reclaimable memory, for timing the purge. Three traps in vm_stat: the page size is
# 16 KiB on Apple Silicon (hardcoding 4096 under-reads 4x); "Pages tag-store free:" also
# matches /free/ and its field is the word "free:"; and the counts end the line, so $NF.
free_gb() {
  vm_stat | awk '/page size/{if (match($0,/[0-9]+/)) ps=substr($0,RSTART,RLENGTH)}
      /^Pages free:/{f=$NF} /^Pages speculative:/{s=$NF} /^Pages purgeable:/{p=$NF}
      END{print (f+s+p)*(ps?ps:4096)/1073741824}'
}

# RSS is NOT residency: an mmap'd engine reads 0.0 GB after a purge and still holds the
# GPU. The listener is the probe.
listener() { lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1; }
engine_of() { # port -> the family answering on it, or none
  local pid args
  pid=$(listener "$1")
  [ -n "$pid" ] || { echo none; return 0; }
  args=$(ps -o command= -p "$pid" 2>/dev/null)
  case "$args" in
    *strata*) echo strata ;;
    *omlx*) echo omlx ;;
    *mtplx*) echo mtplx ;;
    *) echo splash ;;
  esac
}
resident() { # -> "8100:splash 8000:omlx" for every answering engine port
  local p e out=""
  for p in $ENGINE_PORTS; do
    e=$(engine_of "$p")
    [ "$e" = none ] || out="$out $p:${e%%:*}"
  done
  echo "${out# }"
}
# Poll until free memory stops climbing — the purge is what is being timed. Two flat
# samples end it. (A first draft seeded prev=-1, which made the flat test true on sample
# one and turned every row into sleep granularity instead of a purge.)
wait_free_gb() {
  local prev=0 cur=0 flat=0 i=0
  while [ "$i" -lt 90 ]; do
    cur=$(free_gb)
    if awk -v a="$cur" -v b="$prev" 'BEGIN{exit !(a-b < 0.2)}'; then
      flat=$((flat + 1))
      [ "$flat" -ge 2 ] && { printf '%.1f' "$cur"; return 0; }
    else
      flat=0
    fi
    prev="$cur"
    sleep "$SETTLE_S"
    i=$((i + 1))
  done
  printf '%.1f' "$cur"
}

# The credential the DECLARATION names — the provider's own key command, the same one pi
# runs on every request. Never a copy, and never a guess.
key_of() { # provider -> key, or empty
  PROVIDER="$1" MODELS_JSON="$MODELS_JSON" python3 - <<'PY'
import json, os, subprocess
name = os.environ["PROVIDER"]
try:
    row = json.load(open(os.environ["MODELS_JSON"]))["providers"][name]
except Exception:
    raise SystemExit(0)
cmd = (row.get("apiKey") or "").strip()
if not cmd:
    raise SystemExit(0)
if not cmd.startswith("!"):
    print(cmd)
    raise SystemExit(0)
try:
    out = subprocess.run(cmd[1:], shell=True, capture_output=True, text=True, timeout=20)
    print((out.stdout or "").strip())
except Exception:
    pass
PY
}
ids_of() { # host port key -> every id the engine lists, one per line (empty = nobody home)
  curl -sf -m 5 -H "Authorization: Bearer $3" "http://$1:$2/v1/models" 2>/dev/null |
    python3 -c 'import json,sys
try:
    print("\n".join(m.get("id", "") for m in json.load(sys.stdin)["data"]))
except Exception:
    pass'
}
wait_ready() { # host port key -> the first id, once it answers; empty on timeout
  local host="$1" port="$2" key="$3" t0 out
  t0=$(now)
  while [ "$(($(now) - t0))" -lt "$READY_S" ]; do
    out=$(ids_of "$host" "$port" "$key" | head -1)
    if [ -n "$out" ]; then echo "$out"; return 0; fi
    [ "$GO" = 1 ] || return 0
    sleep "$POLL_S"
  done
  echo ""
  return 1
}

# One chat request, timed. The cache verdict reads the engine's OWN cached-token count
# where it reports one; a family that reports nothing gets `unknown`, which is a fact
# about the family and not a shrug. The prompt is a pure function of the tag, so the warm
# ask and the re-ask are byte-identical — a prompt that drifted would measure nothing.
ask_chat() { # host port key model tag mode maxtokens ntokens -> wall \t prompt \t cached(-1 unknown)
  C_HOST="$1" C_PORT="$2" C_KEY="$3" C_MODEL="$4" C_TAG="$5" C_MODE="$6" C_MAX="$7" C_TOK="$8" python3 - <<'PY'
import json, os, time, urllib.request
e = os.environ
base = "http://%s:%s/v1" % (e["C_HOST"], e["C_PORT"])
H = {"Content-Type": "application/json", "Authorization": "Bearer " + e["C_KEY"]}
tok = int(e["C_TOK"])
unit = "census-%s word-run " % e["C_TAG"]
prompt = (unit * (tok // 4 + 2))[: tok * 4]
msgs = [{"role": "user", "content": prompt}]
if e["C_MODE"] == "resume":
    # The shape a resumed session sends: the same history, then the next turn.
    msgs += [{"role": "assistant", "content": "noted"},
             {"role": "user", "content": "carry on from there"}]
body = json.dumps({"model": e["C_MODEL"], "messages": msgs,
                   "max_tokens": int(e["C_MAX"]), "stream": False}).encode()
t = time.time()
try:
    d = json.load(urllib.request.urlopen(
        urllib.request.Request(base + "/chat/completions", data=body, headers=H), timeout=1800))
    dt = time.time() - t
    u = d.get("usage") or {}
    cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens")
    print("%.1f\t%s\t%s" % (dt, u.get("prompt_tokens") or 0,
                            -1 if cached is None else cached))
except Exception as exc:
    print("failed\t0\t-1", file=__import__("sys").stderr)
    print("-1\t-1\t-1")
PY
}
# A failed ask is NOT a fast ask. ask_chat answers -1 when the request did not complete,
# and a -1 must never be read as a duration, a token count, or a verdict: `max()` over a
# failed direction would take the OTHER direction's seconds and hand the dynamic rung a win
# for a switch that never happened. Every caller checks this before it does arithmetic.
ask_failed() { [ "${1:--1}" = "-1" ]; }
secs_or_failed() { if ask_failed "$1"; then echo "did not complete"; else printf '%ss' "$1"; fi; }
cache_verdict() { # cached_tokens -> survives | lost | unknown
  case "$1" in
    -1 | "") echo unknown ;;
    0) echo lost ;;
    *) echo survives ;;
  esac
}

# -------------------------------------------------------------------- the plan
# One row per family: family, provider, tier, host, port, model, reach, model-count. The
# declarations decide the list — the census carries no list of this box's sockets, any
# more than bin/pibar carries a list of this box's engines.
PLAN="$WORK/plan.tsv"
M="$MODELS_JSON" E="$ENGINES_JSON" LH="$LOCAL_HOSTS" ONLY="$FAMILIES" SP="$SPARE" python3 - > "$PLAN" <<'PY'
import json, os, urllib.parse

def load(path, key):
    try:
        with open(os.path.expanduser(path), encoding="utf-8") as fh:
            return json.load(fh).get(key) or {}
    except Exception:
        return {}

providers = load(os.environ["M"], "providers")
engines = load(os.environ["E"], "engines")
locals_ = set(os.environ["LH"].split())
only = {f.strip().lower() for f in os.environ["ONLY"].split() if f.strip()}
spare = {s.strip() for s in os.environ["SP"].split(",") if s.strip()}
rows = []
for name in sorted(providers):
    row = providers[name]
    if not isinstance(row, dict):
        continue
    declared = isinstance(engines.get(name), dict)
    if not declared and name not in spare:
        # A provider engines.json does not declare is refused by name at the ask; the
        # census measures one only when the operator names it with --spare.
        continue
    fam = str((engines.get(name) or {}).get("family") or name).lower()
    tier = (engines.get(name) or {}).get("tier")
    tier = "?" if tier is None else str(tier)
    try:
        url = urllib.parse.urlparse(row.get("baseUrl") or "")
        host, port = url.hostname or "", str(url.port or "")
    except Exception:
        host, port = "", ""
    ids = [m.get("id") for m in (row.get("models") or []) if isinstance(m, dict)]
    if only and fam not in only:
        continue
    rows.append((fam, name, tier, host, port, ids[0] if ids else "",
                 "local" if host in locals_ else "remote", str(len(ids))))


# Highest declared tier first: the tier is the declaration's own ranking of what the loop
# may do with the engine, so the box's main leg leads the run and its up command is the
# one printed on the way out. A spare (tier "?") sorts last.
def rank(r):
    return -(int(r[2]) if r[2].isdigit() else -1)


# UNIT SEPARATOR, not a tab: a tab is IFS whitespace, and bash `read` collapses runs of
# it — a provider that declares no model would shift every later field left, and the
# census would read the reach column as the weights. \x1f has no such mercy.
for r in sorted(rows, key=rank):
    print("\x1f".join(r))
PY

# The family's ctl twin: the shim in $CTL first, so the census measures the verb the
# loop will shell; the engine's own launcher only where no twin exists yet and the engine
# actually runs here — that is the fact this census exists to remove. A family with neither is
# refused naming its verbs: MTPLX is parked, so it has no entry here and
# no invented argv, and the refusal is the line the table carries for it.
shim_of() { # family -> "path kind", kind in {ctl, native}; empty for no shim
  local f="$1"
  if [ -x "$CTL/$f-ctl" ]; then echo "$CTL/$f-ctl ctl"; return 0; fi
  case "$f" in
    omlx) [ -x "$HOME/.omlx/bin/omlx" ] && { echo "$HOME/.omlx/bin/omlx native"; return 0; } ;;
  esac
  echo ""
}
up_cmd_of() { # family kind shim port model -> command string
  case "$2" in
    ctl)
      case "$1" in
        strata) echo "STRATA_MODEL=$STRATA_TAG \"$3\" up $4" ;;
        *) echo "MODEL=$5 \"$3\" up $4" ;;
      esac ;;
    native)
      case "$1" in
        omlx) echo "\"$3\" start" ;;
        *) echo "" ;;
      esac ;;
    *) echo "" ;;
  esac
}
stop_cmd_of() { # family kind shim port -> command string
  case "$2" in
    ctl) echo "\"$3\" stop $4" ;;
    native)
      case "$1" in
        omlx) echo "\"$3\" stop" ;;
        *) echo "" ;;
      esac ;;
    *) echo "" ;;
  esac
}
# strata-ctl takes a RUN-CONFIG TAG, not a model id, and refuses on its own when the
# install dir holds two run configs and none is named. The tag is derived from the
# declaration (the stem is a suffix of the id) rather than guessed, and printed.
strata_tag_of() { # model -> tag, or empty with the candidates on stderr
  local model="$1" dir f stem out="" n=0
  dir=$("$CTL/strata-ctl" install-dir 2>/dev/null | head -1)
  [ -n "$dir" ] || dir="$HOME/.tools/strata"
  for f in "$dir"/strata-*.json; do
    [ -e "$f" ] || continue
    stem=$(basename "$f" .json)
    stem="${stem#strata-}"
    case "$model" in *"$stem") out="$stem"; n=$((n + 1)) ;; esac
  done
  if [ "$n" = 1 ]; then echo "$out"; return 0; fi
  echo "      strata run config: $n candidates for '$model' under $dir — name one with STRATA_MODEL" >&2
  return 1
}
model_override() { # family -> MODEL_<FAMILY>, or empty
  eval "printf '%s' \"\${MODEL_$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]'):-}\""
}

# -------------------------------------------------------------------- residency gate
# The row's whole claim is that the number is the switch and not the guard, so ANY
# answering engine port ends the run — by name — and nothing is stopped on the way out.
gate_resident() { # -> 0 clear, 1 something is resident
  local list p lp lpid
  list=$(resident)
  if [ -z "$list" ]; then
    echo "  residency gate: clear — no engine port answers"
    return 0
  fi
  echo "  residency gate: REFUSED — an engine is resident. Beside a live engine this"
  echo "  measures the memory guard under contention, not the switch:"
  for p in $list; do
    lp=${p%%:*}
    lpid=$(listener "$lp")
    echo "    :$lp answers (${p##*:}, pid ${lpid:-?}): $(ps -o command= -p "${lpid:-0}" 2>/dev/null | cut -c1-88)"
  done
  if [ "$GO" = 1 ]; then
    echo "  Nothing was stopped and no row was written. Stop them yourself, run this again,"
    echo "  then start your engine back off the SSD cache:"
    for p in $list; do
      lp=${p%%:*}
      lpid=$(listener "$lp")
      echo "    ${p##*:}-ctl stop $lp    (or: kill ${lpid:-?} — a family with no ctl has no ctl to ask)"
    done
  else
    echo "  (dry run: nothing stopped — and --go refuses here rather than stopping them)"
  fi
  return 1
}

# -------------------------------------------------------------------- one family
# The verdicts and the rows, in the order the numbers are taken. The return code is the
# tally the run reports: 0 measured, 1 REFUSED (an answer the table carries — no shim, no
# credential, weights unnamed), 2 attempted and the engine did not come back.
measure_family() { # family provider tier host port model shim kind
  local fam="$1" prov="$2" tier="$3" host="$4" port="$5" model="$6" shim="$7" kind="$8"
  local key t0 id after ids n up_s stop_s settle_s total inproc verdict warm_s resume_s

  echo
  echo "-- $fam ($prov, declared tier $tier) at $host:$port"
  echo "   shim: $([ -n "$shim" ] && echo "$shim ($kind)" || echo "NONE — no $fam-ctl in $CTL and no native launcher known")"

  if [ -z "$shim" ]; then
    echo "   refused: the verbs it cannot shell — up, stop, restart"
    tbl "$fam" "$tier" "none" "refused: no shim" "n-a" "n-a"
    return 1
  fi
  # A native twin starts whatever the app's own config says, so the census names weights
  # only where the twin can take them.
  case "$fam" in
    omlx) echo "   weights: the app's own config picks them — omlx start names no model" ;;
    *) echo "   weights: ${model:-UNDECLARED}" ;;
  esac

  key=$(key_of "$prov")
  [ -n "$key" ] || echo "   credential: NOT RESOLVED — the reads will refuse, and a refused read resolves nothing"
  if [ "$GO" = 1 ] && [ -z "$key" ]; then
    # The readiness read is a keyed GET. Without the credential the census would wait
    # READY_S seconds for an answer it is not allowed to hear, so it refuses now — the
    # port authority's own rule: a refused read resolves no verb, including this one.
    echo "   refused: no credential for $prov — the declaration's key command answered nothing"
    tbl "$fam" "$tier" "$kind" "refused: no credential" "n-a" "n-a"
    return 1
  fi
  # An unnamed MODEL is not "no weights": it is whatever the ctl's own list holds first,
  # which is the wrong-engine trap measure.sh's header names. The census refuses rather
  # than measure an engine it did not choose and report it as this family's cost.
  local named="$model" want
  [ "$fam" = strata ] && named="$STRATA_TAG"
  if [ "$kind" = ctl ] && [ -z "$named" ]; then
    want="MODEL_$(printf '%s' "$fam" | tr '[:lower:]' '[:upper:]')"
    [ "$fam" = strata ] && want=STRATA_MODEL
    echo "   refused: no weights named — $want names them, and an unnamed ctl serves its own first list entry"
    tbl "$fam" "$tier" "$kind" "refused: weights not named" "n-a" "n-a"
    return 1
  fi
  ids=$(ids_of "$host" "$port" "$key")
  [ -z "$ids" ] || echo "   answering now: $(echo "$ids" | tr '\n' ' ')"
  if [ "$CHECK" = 1 ]; then
    tbl "$fam" "$tier" "$kind" "unmeasured" "unmeasured" "unmeasured"
    return 0
  fi

  # The verbs, printed in every mode but --check: this is the list the gate asks a dry
  # run to name — every verb and every port, before anything runs.
  echo "   verbs it would shell, in order:"
  do_ "$UP_CMD"
  do_ "$STOP_CMD"
  do_ "$UP_CMD"
  do_ "$STOP_CMD"
  echo "     (up cold, stop, up again — the switch — then a last stop: the box is left"
  echo "      empty for the next family, which is the only way a second engine does not"
  echo "      end up resident halfway through the run)"
  echo "   port it would touch: $host:$port — GET /v1/models, POST /v1/chat/completions"
  echo "   rows it would write: first_up_s warm_s stop_s ram_settle_s up_s switch_s" \
    "inproc_s dynamic_rung served_id cache_survives resume_survives"
  [ "$GO" = 1 ] || { tbl "$fam" "$tier" "$kind" "unmeasured" "unmeasured" "unmeasured"; return 0; }

  # 1. cold start — the box had no engine, so this is the load and not a switch.
  t0=$(now)
  do_ "$UP_CMD"
  id=$(wait_ready "$host" "$port" "$key")
  rec "$fam" first_up_s "$(dur "$t0")" s "cold start of $prov; served=${id:-NONE}; weights=$model"
  if [ -z "$id" ]; then
    echo "   NEVER READY after ${READY_S}s — the family is not measured further"
    rec "$fam" up_failed_s "$(dur "$t0")" s "$prov on :$port never answered /v1/models"
    tbl "$fam" "$tier" "$kind" "up never ready" "n-a" "n-a"
    # The stop is the cleanup, not a measurement: an engine that booted and never served
    # is still an engine, and the next family's cold start needs the box empty.
    do_ "$STOP_CMD"
    return 2
  fi
  echo "   served: $id"

  # 2. warm TWO prefixes, each asked exactly ONCE after the switch. One prefix cannot
  # serve both probes: the first ask after the switch repopulates the cache, so the
  # second would report a hit the switch never granted. A is the history a resumed
  # session sends, B is the identical re-ask.
  local a_line b_line a_pt b_pt warm2_s warm_ok=1
  a_line=$(ask_chat "$host" "$port" "$key" "$id" "$RUNID-$fam-res" warm 1 "$WARM_TOKENS")
  IFS=$'\t' read -r warm_s a_pt _ <<<"$a_line"
  b_line=$(ask_chat "$host" "$port" "$key" "$id" "$RUNID-$fam-cache" warm 1 "$WARM_TOKENS")
  IFS=$'\t' read -r warm2_s b_pt _ <<<"$b_line"
  if ask_failed "$warm_s" || ask_failed "$warm2_s"; then
    # The prefix was never served, so the switch has nothing to be asked about: a
    # post-switch `cached=0` here would say the SWITCH destroyed a cache that was never
    # written. The family is reported, not measured.
    warm_ok=0
    echo "   warm: FAILED — the prefix was never served, so the survival probes cannot be asked"
    rec "$fam" warm_s failed verdict \
      "the warm ask did not complete (resume $(secs_or_failed "$warm_s"), cache $(secs_or_failed "$warm2_s")) — a failed ask is not a 0-second ask"
  else
    echo "   warm: resume prefix ${warm_s}s, cache prefix ${warm2_s}s (${a_pt}/${b_pt} tokens)"
    rec "$fam" warm_s "$warm_s" s \
      "resume prefix ${a_pt} tok in ${warm_s}s; cache prefix ${b_pt} tok in ${warm2_s}s; one token out each"
  fi

  # 3. the switch: stop -> RAM actually free -> up.
  t0=$(now)
  do_ "$STOP_CMD"
  stop_s=$(dur "$t0")
  rec "$fam" stop_s "$stop_s" s "stop of $prov on :$port"
  local f0 g
  f0=$(free_gb | awk '{printf "%.1f", $1}')
  t0=$(now)
  g=$(wait_free_gb)
  settle_s=$(dur "$t0")
  rec "$fam" ram_settle_s "$settle_s" s "free $f0 -> $g GB (floor ${RAM_FLOOR_GB} GB)"

  t0=$(now)
  do_ "$UP_CMD"
  after=$(wait_ready "$host" "$port" "$key")
  up_s=$(dur "$t0")
  rec "$fam" up_s "$up_s" s "ready again; served=${after:-NONE}"
  total=$(awk -v a="$stop_s" -v b="$settle_s" -v c="$up_s" 'BEGIN{printf "%.1f", a+b+c}')
  echo "   switch: stop ${stop_s}s + settle ${settle_s}s + up ${up_s}s = ${total}s"
  rec "$fam" switch_s "$total" s "stop ${stop_s} + settle ${settle_s} + up ${up_s} on :$port"
  if [ -z "$after" ]; then
    # Nothing came back, so nothing survived: the probes would all answer `unknown` and
    # the in-process timing would answer 0 s for a dead port — a zero that reads as a
    # win on the dynamic rung. Stop, say so, and let the next family have the box.
    echo "   nothing answers after the switch — the survival probes cannot be asked"
    rec "$fam" served_id lost verdict "nothing answered /v1/models after up (${up_s}s)"
    rec "$fam" cache_survives unknown verdict "not asked: the port was dead"
    rec "$fam" resume_survives unknown verdict "not asked: the port was dead"
    rec "$fam" dynamic_rung n-a verdict "not asked: the port was dead"
    tbl "$fam" "$tier" "$kind" "${total}s, then dead" "n-a" "id lost, cache unknown, resume unknown"
    do_ "$STOP_CMD"
    return 2
  fi

  # 4. what survived it: the id, then each prefix asked ONCE — so neither probe reads
  # what the other just wrote. The resume shape goes first because it is the question the
  # loop pays for (SM resumed on its cache); the identical re-ask is the cache question on
  # its own terms.
  if [ -n "$after" ]; then
    [ "$after" = "$id" ] && verdict=same || verdict=changed
    echo "   served id: $verdict ($id -> $after)"
    rec "$fam" served_id "$verdict" verdict "before=$id after=$after"
  else
    verdict=lost
    echo "   served id: lost (nothing answers after the switch)"
    rec "$fam" served_id lost verdict "nothing answered after up"
  fi

  local resume_line cache_line resume_s cache_s resume_pt cache_pt resume_c cache_c
  if [ "$warm_ok" = 0 ]; then
    # No warm baseline means no survival question: `lost` would blame the switch for a
    # prefix the engine never read, and `survives` would invent a hit.
    echo "   survival: not asked — the warm baseline failed"
    rec "$fam" resume_survives unknown verdict "not asked: the warm baseline failed, the prefix was never served"
    rec "$fam" cache_survives unknown verdict "not asked: the warm baseline failed, the prefix was never served"
  else
  resume_line=$(ask_chat "$host" "$port" "$key" "${after:-$id}" "$RUNID-$fam-res" resume 1 "$WARM_TOKENS")
  IFS=$'\t' read -r resume_s resume_pt resume_c <<<"$resume_line"
  if ask_failed "$resume_s"; then
    echo "   resume: the probe did not complete"
    rec "$fam" resume_survives unknown verdict "the probe did not complete — no cached count was read"
  else
  echo "   resume: $(cache_verdict "$resume_c") (history + one turn ${resume_s}s, cached=${resume_c})"
  rec "$fam" resume_survives "$(cache_verdict "$resume_c")" verdict \
    "same history + one turn: ${resume_s}s, cached=${resume_c} of ${resume_pt}"
  fi

  cache_line=$(ask_chat "$host" "$port" "$key" "${after:-$id}" "$RUNID-$fam-cache" cache 1 "$WARM_TOKENS")
  IFS=$'\t' read -r cache_s cache_pt cache_c <<<"$cache_line"
  if ask_failed "$cache_s"; then
    echo "   cache: the probe did not complete"
    rec "$fam" cache_survives unknown verdict "the probe did not complete — no cached count was read"
  else
  echo "   cache: $(cache_verdict "$cache_c") (identical re-ask ${cache_s}s, cached=${cache_c})"
  rec "$fam" cache_survives "$(cache_verdict "$cache_c")" verdict \
    "identical ${cache_pt}-token prefix re-asked: ${cache_s}s vs ${warm2_s}s warm, cached=${cache_c}"
  fi
  fi

  # 5. the dynamic rung: only a server that lists more than one id can switch
  # in-process, and the census asks the SERVER that question rather than assuming it.
  ids=$(ids_of "$host" "$port" "$key")
  n=$(printf '%s\n' "$ids" | sed '/^$/d' | wc -l | tr -d ' ')
  if [ "${n:-0}" -lt 2 ]; then
    inproc="n-a"
    echo "   in-process switch: n-a — the server lists $n id, so there is nothing to switch to"
    rec "$fam" inproc_s n-a verdict "the server lists $n id; no in-process switch to time"
    rec "$fam" dynamic_rung n-a verdict "no in-process switch on :$port"
  else
    # Each direction is asked with its OWN prefix: re-asking a prefix the switch just
    # served would time a cache hit, and a cache hit is not a switch.
    local second t1 t2 rung back_s
    second=$(printf '%s\n' "$ids" | sed '/^$/d' | sed -n 2p)
    IFS=$'\t' read -r t1 _ _ <<<"$(ask_chat "$host" "$port" "$key" "$second" "$RUNID-$fam-to2-$$" warm 1 64)"
    IFS=$'\t' read -r t2 _ _ <<<"$(ask_chat "$host" "$port" "$key" "$after" "$RUNID-$fam-back-$$" warm 1 64)"
    if ask_failed "$t1" || ask_failed "$t2"; then
      # THE GUARD: a direction that did not complete has no seconds, and max() over it
      # would take the OTHER direction's seconds — a fast back-switch would become a win
      # for a switch that never happened. No verdict is computed from a failed request.
      echo "   in-process switch: FAILED — no verdict from a request that did not complete"
      rec "$fam" inproc_s n-a verdict \
        "the switch request did not complete (to $(secs_or_failed "$t1"), back $(secs_or_failed "$t2")) — a failed switch is not a fast one"
      rec "$fam" dynamic_rung n-a verdict "not measured: the in-process switch failed"
      inproc="n-a"
    else
    back_s="$t2"
    inproc=$(awk -v a="$t1" -v b="$t2" 'BEGIN{printf "%.1f", (a>b)?a:b}')
    rung=$(awk -v i="$inproc" -v s="$total" 'BEGIN{print (i<s)?"beats":"loses"}')
    echo "   in-process switch: ${inproc}s (max of both directions) vs ${total}s restart -> $rung"
    rec "$fam" inproc_s "$inproc" s "switch between the two ids the server lists (${second} <- -> ${after}; ${back_s} s back)"
    rec "$fam" dynamic_rung "$rung" verdict "in-process ${inproc} s vs restart ${total} s"
    inproc="${inproc}s $rung"
    fi
  fi

  tbl "$fam" "$tier" "$kind" "${total}s (${stop_s} + ${settle_s} + ${up_s})" "$inproc" \
    "id $verdict, cache $(cache_verdict "$cache_c"), resume $(cache_verdict "$resume_c")"

  # 6. leave the box empty. The next family's cold start needs no engine resident, and a
  # census that leaves one standing has become the second engine its own gate refuses.
  t0=$(now)
  do_ "$STOP_CMD"
  rec "$fam" final_stop_s "$(dur "$t0")" s "left no engine resident for the next family"
  return 0
}

# -------------------------------------------------------------------- run
tell "census $RUNID — mode: $([ "$GO" = 1 ] && echo 'MEASURE (--go)' || { [ "$CHECK" = 1 ] && echo 'read-only check' || echo 'dry run'; })"
echo "  models:  $MODELS_JSON"
echo "  engines: $ENGINES_JSON"
echo "  ctls in: $CTL"
echo "  results: $RESULTS"

if [ ! -f "$MODELS_JSON" ]; then
  echo "  no models.json at $MODELS_JSON — the census reads the box from the declarations"
  exit 3
fi

# The engine ports to watch: every LOCALLY declared port, plus anything the operator
# names. A remote arm's port is not a socket on this box, and watching it would have the
# census refuse its own run over somebody else's engine.
PLAN_PORTS=$(awk -F '\037' '$7 == "local" && $5 != "" {print $5}' "$PLAN" | sort -u | tr '\n' ' ')
ENGINE_PORTS=$(printf '%s %s\n' "$PLAN_PORTS" "$ENGINE_PORTS" | tr ' ' '\n' | sed '/^$/d' | sort -u | tr '\n' ' ' | sed 's/ *$//')
echo "  engine ports: ${ENGINE_PORTS:-none declared}"

tell "residency gate"
if [ "$GO" = 1 ] && ! gate_resident; then
  print_table
  exit 3
fi
[ "$GO" = 1 ] || gate_resident

# The families, in declaration order, each with its shim resolved and its weights named.
STRATA_TAG=""
UP_CMD=""
STOP_CMD=""
reach=local
FIRST_UP=""
# Three outcomes, and they are not one counter: MEASURED is a number for the table,
# REFUSED is an answer the table carries (no shim, remote arm, weights unnamed), and FAILED is
# a run that tried and did not get an engine back — which is the one that must not exit 0.
measured=0
would=0
refused=0
failed=0
tell "the families"
while IFS=$'\037' read -r fam prov tier host port model reach nids; do
  [ -n "$fam" ] || continue
  if [ "$reach" = remote ]; then
    echo
    echo "-- $fam ($prov) is a remote arm: refused, this box only"
    tbl "$fam ($prov, remote)" "$tier" "n-a" "refused: remote arm" "n-a" "n-a"
    refused=$((refused + 1))
    continue
  fi
  shimline=$(shim_of "$fam")
  shim=${shimline% *}
  kind=${shimline##* }
  [ "$shimline" = "" ] && kind=none
  ov=$(model_override "$fam")
  [ -n "$ov" ] && model="$ov"
  if [ "$fam" = strata ]; then
    STRATA_TAG="${STRATA_MODEL:-$(strata_tag_of "$model" || true)}"
    [ -n "$STRATA_TAG" ] || echo "   strata: no run config resolved — the up would refuse"
  fi
  UP_CMD=$(up_cmd_of "$fam" "$kind" "$shim" "$port" "$model")
  STOP_CMD=$(stop_cmd_of "$fam" "$kind" "$shim" "$port")
  [ -n "$FIRST_UP" ] || FIRST_UP="$UP_CMD"
  measure_family "$fam" "$prov" "$tier" "$host" "$port" "$model" "$shim" "$kind"
  case "$?" in
    # A dry run's 0 means "this family COULD be measured", not "it was": counting it as
    # measured would print a tally that contradicts the unmeasured table under it.
    0) if [ "$GO" = 1 ]; then measured=$((measured + 1)); else would=$((would + 1)); fi ;;
    1) refused=$((refused + 1)) ;;
    *) failed=$((failed + 1)) ;;
  esac
done < "$PLAN"
tell "tally"
if [ "$GO" = 1 ]; then
  echo "  measured $measured, refused $refused, failed $failed"
else
  echo "  would measure $would, would refuse $refused, would fail $failed"
  echo "  (a dry run measures nothing: measured 0 is the mode, not a failure)"
fi

tell "what the box looks like now"
echo "  resident: $(resident | tr ' ' ',')"
echo "  free: $(free_gb | awk '{printf "%.1f GB", $1}')"
echo "  rows written this run: $rows -> $RESULTS"
echo
if [ "$GO" = 1 ]; then
  echo "  The census leaves the box with NO engine — that is the window it asked for. Bring"
  echo "  your engine back yourself (it is your keystroke, not the script's):"
  echo "    ${BRING_UP:-${FIRST_UP:-<family>-ctl up <port> with MODEL= set}}"
else
  # Only --go stops anything. Claiming an empty box here would contradict the `resident:`
  # line four rows above — and the resident case is the COMMON one in these two modes.
  echo "  Nothing was stopped and nothing was started: what is resident above is what you"
  echo "  left there. --go is the mode that empties the box, and it is the only mode that"
  echo "  asks you to bring an engine back."
fi

tell "the table"
# Written before it is announced: the line that says where the lines went is printed
# after they have gone there.
[ -n "$TABLE" ] && [ "$GO" = 1 ] && cp "$TBL" "$TABLE"
print_table
# A run that stopped an engine and did not get it back is not a success, whatever rows
# it managed to write first.
if [ "$GO" = 1 ] && [ "$failed" -gt 0 ]; then
  echo "  $failed family/families were attempted and did not come back — the run is INCOMPLETE"
  exit 4
fi
exit 0
