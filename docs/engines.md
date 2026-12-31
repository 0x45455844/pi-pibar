<!-- budget: ≤ 120 lines / 12 KB — the engine ladder: this box's per-provider capability
     table, the tier verdicts, the dynamic rung, the declaration seam — read whole before
     touching the EM side of the loop. Caps are dykzei's.
     At 120 / 9.0 KB → at the line cap; a new fact evicts one. Check: ~/.pi/scripts/doc-budget -->

# The engine ladder: what each engine offers

Design record for the EM side of the loop. The review loop's principles — SM runs on EM, the
leg runs on ED, the ping-pong — are engine-agnostic: they must not be splash-shaped. The
ladder is a capability table, not a tier chart: one line per provider whose engine runs on
this box, naming the verbs it ships, the verbs it has no shim for, what survives its switch,
and that switch's measured cost (pibar `docs/results.tsv`); this box only — a second box re-takes the census.

## The shape of the rule

- **EM is the SM session's engine, never a constant.** EM is taken from the session that launches
  the loop — provider/model from the session's own declaration, host/port from that declaration,
  the port's answer at ask time — pinned in the record (`engine.em.*`) and read by every later
  verb from the record, never from a hardcoded default. No `PIBAR_EM_MODEL` constant may ever
  answer an EM-side question.
- **The ping-pong is provisioned from capabilities** — which tiers the engine offers, never from
  an engine name or a hardcoded ctl path. An engine that lacks an ability is a refusal naming the
  missing verb, never a guessed verb.
- **The menu is chosen per call** — same-box restart (the trial's way) and m2-box true parallel
  (no EM verbs — the SM
  session is untouched) are presentations of the same loop over the same record.

## The capability table

The tier is what warm prefill SURVIVES — declared in `engines.json`, never silently tiered:
**0** readable (key resolution, the served id, `/status` liveness); **1** cold prefill (the
family ctl's `up`/`stop`/`restart`; nothing warm survives); **1.3** survives unload-by-idle
with smart timing; **2** survives weights unload/reload while the process lives; **3** survives
a process restart (the cache makes the return warm). Higher tiers contain lower ones.
Tier is a fact about the PAIR: a row may declare `model_tiers` (exact model id ->
tier), and `resolve --model` answers that pair's tier; a model nobody moved answers the provider's.

| provider | tier | verbs shipped | no shim for | survives the switch | measured cost |
|---|---|---|---|---|---|
| `Splash` :8100 — this box's EM; the ED menu's default pair (`ed-menu.json`) | 3 | `splash-ctl` `up`/`stop`/`restart`, `served_model`, `key` | nothing pibar needs | resume + cache, both (cached=4736–5024 on re-hit) | switch 20.9 s (stop 1.5 + settle 4.5 + up 14.9) |
| `Strata` :8080 | 1 | `strata-ctl` `up`/`stop`/`restart`, `key` | nothing pibar needs | nothing — the settle destroys both caches (cached=0) | switch 28.3 s (stop 11.3 + settle 8.4 + up 8.6) |
| `OMLX` :8000 | 1 · Hy4 pair: 3 | `omlx-ctl` `up`/`stop`/`restart`, `status`, `key` | nothing pibar needs | Hy4 pair resumes + cache across a full stop→start: 71 files / 3.70 GiB indexed, `incompatible_files=0`, first resumed request 102400/104530 reused (98.0%); the 27B census was a different box menu; switch timings are historical SU6a Bolt/Super-VL evidence | switch 9.6 s (stop 1.6 + settle 4.6 + up 3.4) |
| `MlxVlm` :8300 — the 120B VL, **parked as an ED** (reviews run on Splash) | 1 | `mlx-vlm-ctl` `up`/`stop`/`restart` | nothing pibar needs | APC disk cache carries the cold load (13 s of the 17.1) | cold load 17.1 s; the leg locks the box for its whole duration |
| `Kapitsa` :8013 | 1 | `kapi-ctl` `up`/`stop`/`restart` | nothing pibar needs | resume + cache across a full stop→start — Qwen3.5-family measured (unsloth-27b: 8773/8778 tokens read back, 803 MB in 68 ms, resumed answer correct); the 27B pair warm-prefilled 46832/48053 after a cold reload, but `engines.json` declares no `model_tiers` — the pair reads tier 1 until declared; nemotron not covered — runs COLD | resume from SSD 0.15 s TTFT @ 8.8K vs 10.7 s cold; decode ~57 tok/s (DFlash2); gate leg `r-2026-12-07-162725`: ED_rss 73.8 GB under the 107.5 GB Metal ceiling; the pibar-leg switch cycle still owed |

## The dynamic rung

A place in the ladder for **switch without restart** — an engine holding several models where
switching between them is not a process restart. Placement must beat the restart, not merely
differ from it: a family sits on the rung only on a measured line.

- **Sitters: none today.** The rung is a place in the ladder until a `switch` verb exists that
  could read a declaration of it; no unread field is declared meanwhile.
- **`OMLX` refused** by its two measured lines: the in-process switch (16.3 s) loses to the
  restart (9.6 s).
- **`Splash` refused**: the `IDLE_RELEASE` knob differs from the restart and earns nothing by
  it — it sits when a measured line says the release beats the restart.
- **`Strata` refused**: a raise to 3 would buy the only tier-3 payer there is, a warm return
  on a cache that is not there — the measurement that could have reopened it is dropped.
- **Forbidden where the switch is in-process: `stop`** — it evicts the residency the switch
  rides on, and every other model resident with it.

## The verdicts live at tier 0, and this is the one place the rule is written

A read of a port answers three verdicts, and the third is the one that kills: `id` (the engine
spoke and named a model), `refused` (something IS there and our credential is not its
credential — a 401/403, or no credential to ask with), `unanswered` (no connection, no model
row, nothing readable). **Only `unanswered` may resolve a START; `refused` resolves no switch
verb at all** — `stop` and `restart` drop the resident weights and every session on them, and a
refusal is the hand-started engine the operator took the harm of starting by hand. A busy port refuses exactly the verbs that drop the weights (`plan`, `restart`, `stop`) and
nowhere else: on a leg, `waiting`/`queued` only slow the request. `start` — the exit rule —
reads the column and never acts on it (ruling 22): it restores EM on every exit path, logging
and dropping a mid-turn delegate session, not waiting on it. The table, the
credential, the matcher and the liveness read are `lib/port.py`; `bin/pibar` asks it a verb and
reads back a decision, and no call site re-decides what an empty string means. The ctl verdict contract, written here once for every family: a `*-ctl` answers `served-id`
0 id | 1 `refused` (401/403 or no credential) | 2 `unanswered`, and `busy` 0 idle | 1 busy |
2 refused | 3 unanswered — `lib/engine.py` reads those codes and words, and a family that
answers them is interchangeable with any other.

Tier 3 decides the warmth: an EM that declares a cache that survives the
swap returns WARM — SM resumes on its cache. An EM that declares none is NAMED, not refused:
its return is COLD (a name at the ask, not a gate — ruling 20), and the warm-return gate
verdicts it after the fact. And the chain (`--sd-session`) is an above-tier-1 privilege, loop-scoped: a pair
above tier 1 reuses ONE SD session across the loop — round 1 mints it cold, rounds n>1 resume
it and ride the accumulated context; when the loop finishes the chain is released and the next
loop mints a fresh one. A tier-1 pair is refused the chain by name (a cold ED pays the cold
prefill every round for a chain that buys nothing). Validation accepts the whole ladder
(0, 1, 1.3, 2, 3); a declared tier or model_tiers value outside it is refused by name, never silently tiered.

An engine that lacks a tier is not refused for its own existence; the transition is *derived
from the pair* (`same_engine`, `same_box`) exactly as shipped, and a pair whose EM pibar
cannot stop is refused naming `stop`, before any engine verb.

## The declaration seam

`models.json` keeps its clean role — the provider's triple, editable by pi, read by everyone.
Capabilities live in pibar's own file, `engines.json`, in pibar's config home
(`$PIBAR_HOME/config/`, else `~/Library/Application Support/pibar/config/`) — never in pi's agent dir:

```json
{
  "engines": {
    "Splash":  {"family": "splash", "tier": 3},
    "Strata":  {"family": "strata", "tier": 1},
    "OMLX":    {"family": "omlx",   "tier": 1,
                "model_tiers": {"Hy4-flash-oQ4h-mtp": 3}},
    "Kapitsa": {"family": "kapi",   "tier": 1},
    "MlxVlm":  {"family": "mlx-vlm", "tier": 1}
  }
}
```

- The file is read by its own rule: `PIBAR_ENGINES_JSON` when set, else
  `$PIBAR_HOME/config/engines.json`. No `$PI_CODING_AGENT_DIR` fallback — only `models.json` keeps that rule.
- `family` decides which ctl the conductor shells for the EM-side verbs; `tier` decides what the
  loop may do with the provider's engine.
- **Flat ctl layout:** `$PIBAR_CTL/<family>-ctl` (default `~/.local/bin`); every `*-tel`
  symlinks its ctl in, and no per-family path is declared in `engines.json`.
- `model_tiers` refines `tier` to the pair — exact model id, never a guess.
- A provider absent from the file is refused by name at the ask — never silently tiered.
