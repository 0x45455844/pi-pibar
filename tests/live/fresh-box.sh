#!/usr/bin/env bash
# fresh-box.sh — the G1 drill: pibar + one tel on a clean HOME, from docs alone.
#
# Copies this repo's working tree and the in-repo reference tel
# (tests/live/ref-tel/ref-ctl) into a scratch layout (never ~/.tools) — the
# working tree, because a drill run before the commit must test what is about
# to land, not the last commit. No private *-tel repo is cloned: the
# reference tel implements the public ctl contract (docs/engines.md) against a
# state file, which is what makes this drill runnable from a clean clone.
# Seeds a scratch agent dir (models.json) and a scratch $PIBAR_HOME/config
# (engines.json, ed-menu.json) from lib/*.json.example retargeted at the `ref`
# family, symlinks bin/pibar and ref-ctl into a scratch $PIBAR_CTL, and runs
# the four verbs README § Install promises: help, status, bare `ask --dry-run`,
# and a `--dry-run --task` preview. No engine is started and no live swap
# happens: a 20-line fake answers /v1/models + /status on a scratch port so
# ask's pre-flight has an EM to plan against, and the key file it reads is
# the one `ref-ctl key --show` reads — seeded with the fake's key. `pi
# install` (README step 1) is not drilled: there is no pi in a clean HOME,
# and the conductor verbs are what this proves.
#
#   tests/live/fresh-box.sh
#
# Exits non-zero at the first verb that disagrees; the scratch tree is kept
# and its path printed, so a failure can be inspected.

set -eu

REPO=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
EM_ID="drill/model"
D=$(mktemp -d "${TMPDIR:-/tmp}/pibar-fresh-box.XXXXXX")
echo "fresh-box: scratch $D"

fail() { echo "fresh-box: FAIL: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "need $1 on PATH"; }
need git; need python3; need node

# A scratch port nobody answers on — the drill's own, never a live engine's.
PORT=""
for candidate in 18923 18924 18925 18926 18927; do
  if python3 -c "import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(('127.0.0.1', $candidate)) else 1)"; then
    PORT=$candidate; break
  fi
done
[ -n "$PORT" ] || fail "no free port in 18923-18927"

mkdir -p "$D/home" "$D/tools" "$D/agent" "$D/ctl" "$D/repo"
mkdir -p "$D/tools/pibar"
tar -C "$REPO" --exclude=.git --exclude=node_modules -cf - . | tar -C "$D/tools/pibar" -xf - \
  || fail "copy pibar working tree"
cp "$REPO/tests/live/ref-tel/ref-ctl" "$D/ctl/ref-ctl" || fail "copy reference tel"
chmod +x "$D/ctl/ref-ctl" || fail "reference tel is not executable"
ln -sfn "$D/tools/pibar/bin/pibar" "$D/ctl/pibar" || fail "link pibar"
[ -x "$D/ctl/pibar" ] || fail "pibar link is not executable"

# Seed from the examples, retargeted at the reference tel's `ref` family: every
# field the README's Install step names, nothing else. models.json seeds the
# agent dir (pi's declaration); engines.json and ed-menu.json seed pibar's
# config home ($PIBAR_HOME/config, here $D/state/config).
mkdir -p "$D/state/config"
cp "$REPO/lib/engines.json.example" "$D/state/config/engines.json"
cp "$REPO/lib/ed-menu.json.example" "$D/state/config/ed-menu.json"
cp "$REPO/lib/models.json.example" "$D/agent/models.json"
D="$D" PORT="$PORT" EM_ID="$EM_ID" python3 - <<'PYEOF' || fail "seed declarations"
import json, os
d, port, em = os.environ["D"], os.environ["PORT"], os.environ["EM_ID"]
agent = os.path.join(d, "agent")
config = os.path.join(d, "state", "config")
engines = json.load(open(os.path.join(config, "engines.json")))
engines["engines"] = {"Ref": {"family": "ref", "tier": 1}}
json.dump(engines, open(os.path.join(config, "engines.json"), "w"), indent=2)
menu = json.load(open(os.path.join(config, "ed-menu.json")))
menu["default"] = {"provider": "Ref", "model": em}
json.dump(menu, open(os.path.join(config, "ed-menu.json"), "w"), indent=2)
models = json.load(open(os.path.join(agent, "models.json")))
row = models["providers"]["Example"]
row["baseUrl"] = f"http://127.0.0.1:{port}/v1"
row["apiKey"] = "!" + chr(36) + f"PIBAR_CTL/ref-ctl key --show {port}"
row["models"] = [{"id": em, "reasoning": True, "input": ["text"],
                  "contextWindow": 262144, "maxTokens": 16384}]
models["providers"] = {"Ref": row}
json.dump(models, open(os.path.join(agent, "models.json"), "w"), indent=2)
PYEOF

# The key file `ref-ctl key --show` reads — seeded with the fake's key.
KEY_DIR="$D/home/Library/Application Support/Ref/api-keys"
mkdir -p "$KEY_DIR"
printf 'fakekey\n' > "$KEY_DIR/$PORT"

# The askable repo: HEAD + .gate + a §1/§2/§3/§5/§6 body (tests/brief.mjs shape).
cat > "$D/repo/BRIEF.md" <<'EOF'
## 1. TASK

Review the change in the repo named in the front matter and say what is wrong with it.

## 2. REASONING

- The leg's brief is a handoff, and a handoff has two authors: the body is the SM's half and
  §0 and §4 are the tool's, so a body that typed either is a collision the writer refuses.

## 3. JOB

- Read the diff and its tests, then name what is wrong and where.

## 5. RULINGS

- Nothing is ruled here; the leg's findings are the answer.

## 6. NEXT

1. Fix every finding and re-run the gate the front matter names.
EOF
printf 'printf ok\n' > "$D/repo/.gate"
printf '# Fixture\n' > "$D/repo/README.md"
git -C "$D/repo" init -q
git -C "$D/repo" config user.email drill@example.com
git -C "$D/repo" config user.name "fresh-box drill"
git -C "$D/repo" add -A
git -C "$D/repo" commit -q -m "the fixture repo"

# The fake engine: /status says what /v1/models says, idle, behind the key.
cat > "$D/fake-engine.mjs" <<'EOF'
import http from "node:http";
const [port, id] = [Number(process.argv[2]), process.argv[3]];
http.createServer((req, res) => {
  if (req.headers.authorization !== "Bearer fakekey") {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "bad key" }));
    return;
  }
  if (req.url === "/status") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ instance: { model: id }, active_requests: [] }));
  } else if (req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ id }] }));
  } else {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "no door" }));
  }
}).listen(port, "127.0.0.1");
EOF
node "$D/fake-engine.mjs" "$PORT" "$EM_ID" &
FAKE_PID=$!
trap 'kill "$FAKE_PID" 2>/dev/null || true' EXIT
for _ in 1 2 3 4 5 6 7 8 9 10; do
  python3 -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:$PORT/v1/models', headers={'Authorization': 'Bearer fakekey'}), timeout=2).status == 200 else 1)" 2>/dev/null && break
  sleep 0.2
done

# The reference tel's contract, driven directly: down -> up -> READY -> stop ->
# down, with the vocabulary asserted (not just a `port :` line), then the
# failure paths a state-file tel must not mask: an unreadable state file is an
# error, a failed write is not "started", an unreadable key is not a key.
REF_STATE="$D/ref-state" REF_KEYS_DIR="$D/ref-keys"
mkdir -p "$REF_STATE" "$REF_KEYS_DIR"
printf 'fakekey\n' > "$REF_KEYS_DIR/$PORT"
OUT=$(REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" 2>&1) || fail "ref-ctl status (down) exited non-zero"
printf '%s' "$OUT" | grep -q "not running" || fail "ref-ctl status (down) did not say not running: $OUT"
OUT=$(REF_STATE="$REF_STATE" MODEL="$EM_ID" "$D/ctl/ref-ctl" up "$PORT" 2>&1) || fail "ref-ctl up exited non-zero"
printf '%s' "$OUT" | grep -q "started :$PORT serving $EM_ID" || fail "ref-ctl up did not report the served id: $OUT"
OUT=$(REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" 2>&1) || fail "ref-ctl status (ready) exited non-zero"
printf '%s' "$OUT" | grep -q "READY" || fail "ref-ctl status (ready) did not say READY: $OUT"
printf '%s' "$OUT" | grep -q "model  $EM_ID" || fail "ref-ctl status (ready) did not name the model: $OUT"
OUT=$(REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" stop "$PORT" 2>&1) || fail "ref-ctl stop exited non-zero"
printf '%s' "$OUT" | grep -q "stopped; port :$PORT is free" || fail "ref-ctl stop did not report free: $OUT"
OUT=$(REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" 2>&1) || fail "ref-ctl status (post-stop) exited non-zero"
printf '%s' "$OUT" | grep -q "not running" || fail "ref-ctl status (post-stop) did not say not running: $OUT"
# A directory at the state path makes `rm` fail: stop must not claim free.
mkdir "$REF_STATE/$PORT"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" stop "$PORT" >/dev/null 2>&1 && fail "ref-ctl stop with a directory state path exited 0"
rmdir "$REF_STATE/$PORT"
mkdir "$REF_STATE/$PORT"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" >/dev/null 2>&1 && fail "ref-ctl status on a directory state path exited 0"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" model "$PORT" >/dev/null 2>&1 && fail "ref-ctl model on a directory state path exited 0"
rmdir "$REF_STATE/$PORT"
# A `cat` that always fails, shadowing the real one: the readability guards
# pass (the file is readable), so only propagating cat's status can fail these.
mkdir -p "$D/fake-bin"
printf '#!/bin/sh\nexit 1\n' > "$D/fake-bin/cat"; chmod +x "$D/fake-bin/cat"
printf 'secret\n' > "$REF_STATE/$PORT"; chmod 644 "$REF_STATE/$PORT"
PATH="$D/fake-bin:$PATH" REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" >/dev/null 2>&1 && fail "ref-ctl status with a failing cat exited 0"
PATH="$D/fake-bin:$PATH" REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" model "$PORT" >/dev/null 2>&1 && fail "ref-ctl model with a failing cat exited 0"
PATH="$D/fake-bin:$PATH" REF_STATE="$REF_STATE" MODEL="$EM_ID" "$D/ctl/ref-ctl" up "$PORT" >/dev/null 2>&1 && fail "ref-ctl up with a failing cat exited 0"
chmod 000 "$REF_STATE/$PORT"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" >/dev/null 2>&1 && fail "ref-ctl status on an unreadable state file exited 0"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" model "$PORT" >/dev/null 2>&1 && fail "ref-ctl model on an unreadable state file exited 0"
# Write-only (mode 222): the read fails but the write would succeed, so only
# the read guard — not a failed write — can make up/restart exit nonzero.
chmod 222 "$REF_STATE/$PORT"
REF_STATE="$REF_STATE" MODEL="$EM_ID" "$D/ctl/ref-ctl" up "$PORT" >/dev/null 2>&1 && fail "ref-ctl up on an unreadable state file exited 0"
REF_STATE="$REF_STATE" MODEL="$EM_ID" "$D/ctl/ref-ctl" restart "$PORT" >/dev/null 2>&1 && fail "ref-ctl restart on an unreadable state file exited 0"
chmod 644 "$REF_STATE/$PORT"; rm -f "$REF_STATE/$PORT"
# A missing parent is genuinely down: the parent guards must reject an
# existing, unsearchable dir without turning an absent one into an error.
# Exact whole-output comparisons: a substring or any-line match would let
# a tel that prints READY (or a real model) alongside the down answer pass.
OUT=$(REF_STATE="$D/ref-state-absent" "$D/ctl/ref-ctl" status "$PORT" 2>&1) || fail "ref-ctl status with a missing state dir exited non-zero"
[ "$OUT" = "port :$PORT  not running (no listener, no live pid file)" ] || fail "ref-ctl status with a missing state dir did not print exactly the down line: $OUT"
OUT=$(REF_STATE="$D/ref-state-absent" "$D/ctl/ref-ctl" model "$PORT" 2>&1) || fail "ref-ctl model with a missing state dir exited non-zero"
[ "$OUT" = "model  " ] || fail "ref-ctl model with a missing state dir did not print exactly an empty model: $OUT"
# An inaccessible parent hides a served state file just as surely as an
# unreadable file: `[ -e ]` fails, so without a parent check status would
# claim "not running" and model an empty id about a live engine.
printf 'secret\n' > "$REF_STATE/$PORT"; chmod 644 "$REF_STATE/$PORT"
chmod 000 "$REF_STATE"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" status "$PORT" >/dev/null 2>&1 && fail "ref-ctl status with an inaccessible state dir exited 0"
REF_STATE="$REF_STATE" "$D/ctl/ref-ctl" model "$PORT" >/dev/null 2>&1 && fail "ref-ctl model with an inaccessible state dir exited 0"
chmod 755 "$REF_STATE"; rm -f "$REF_STATE/$PORT"
chmod 500 "$REF_STATE"
REF_STATE="$REF_STATE" MODEL="$EM_ID" "$D/ctl/ref-ctl" up "$PORT" >/dev/null 2>&1 && fail "ref-ctl up on a read-only state dir exited 0"
chmod 755 "$REF_STATE"
chmod 000 "$REF_KEYS_DIR/$PORT"
REF_KEYS_DIR="$REF_KEYS_DIR" "$D/ctl/ref-ctl" key --show "$PORT" >/dev/null 2>&1 && fail "ref-ctl key --show on an unreadable key file exited 0"
chmod 644 "$REF_KEYS_DIR/$PORT"
echo "fresh-box: ref-ctl contract ok"

pibar() {
  env -i HOME="$D/home" PATH="$PATH" PI_CODING_AGENT_DIR="$D/agent" \
    PIBAR_HOME="$D/state" PIBAR_CTL="$D/ctl" PIBAR_SUBMIT=none \
    PIBAR_PORT="$PORT" PI_PROVIDER="${1:-Ref}" PI_MODEL="$EM_ID" \
    PI_SESSION_ID=drill-parent \
    "$D/ctl/pibar" "${@:2}"
}

OUT=$(pibar Ref help 2>&1) || fail "help exited non-zero"
printf '%s' "$OUT" | grep -q 'pibar ask' || fail "help did not print the command list"
echo "fresh-box: help ok"

OUT=$(pibar Ref status 2>&1) || fail "status exited non-zero"
printf '%s' "$OUT" | grep -q 'no request yet' || fail "status did not report no request yet"
printf '%s' "$OUT" | grep -q 'command not found' && fail "status printed a shell error"
# The ctl must actually answer: an empty engines.json would still pass the
# two checks above (no request, no shell error) while status reported
# no-provider — so the reference tel's answer is what this case pins.
printf '%s' "$OUT" | grep -qE "port +:$PORT" || fail "status did not get an answer from ref-ctl"
printf '%s' "$OUT" | grep -q "not running" || fail "status did not report the reference tel's not-running state"
printf '%s' "$OUT" | grep -q 'no-provider' && fail "status reported an undeclared provider"
printf '%s' "$OUT" | grep -q 'no EM family' && fail "status could not resolve the EM family"
echo "fresh-box: status ok"

OUT=$(pibar Undeclared status 2>&1) || fail "status (undeclared provider) exited non-zero"
printf '%s' "$OUT" | grep -q 'command not found' && fail "status (undeclared) printed a shell error"
printf '%s' "$OUT" | grep -q 'no-provider' || fail "status (undeclared) did not name the missing declaration"
echo "fresh-box: status (undeclared provider) ok"

pibar Ref ask --dry-run >/dev/null 2>&1 || fail "bare ask --dry-run exited non-zero"
[ -z "$(ls -1 "$D/state/state"/*.json 2>/dev/null)" ] || fail "bare ask --dry-run wrote a state file"
echo "fresh-box: bare ask --dry-run ok"

pibar Ref ask --dry-run --task "$D/repo/BRIEF.md" --repo "$D/repo" --role reviewer >/dev/null 2>&1 \
  || fail "ask --dry-run --task exited non-zero"
ls -1 "$D/state/handoff"/dry-*.md >/dev/null 2>&1 || fail "task preview wrote no dry handoff"
echo "fresh-box: ask --dry-run --task ok"

echo "fresh-box: PASS ($D)"
