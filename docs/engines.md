<!-- budget: ≤ 120 lines / 12 KB — the engine ladder: this box's per-provider capability
     table, the tier verdicts, the dynamic rung, the declaration seam — read whole before
     touching the EM side of the loop. Caps are dykzei's, given with the first commit.
     At 120 / 8.5 KB → at the line cap; the next fact evicts one. Check: ~/.pi/scripts/doc-budget -->

# The engine ladder: what each engine offers

Design record for the EM side of the loop. The review loop's principles — SM runs on EM, the
leg runs on ED, the ping-pong — are engine-agnostic: they must not be splash-shaped. The
ladder is a capability table, not a tier chart: one line per provider whose engine runs on
this box, naming the verbs it ships, the verbs it has no shim for, what survives its switch,
and that switch's measured cost (pibar `docs/results.tsv`, phases `SU6a`/`SU11`/`SU12`). Scope is
this box only; a second box re-takes the census.

## The shape of the rule

- **EM is the SM session's engine, never a constant.** EM is taken from the session that launches
  the loop — provider/model from the session's own declaration, host/port from that declaration,
  the port's answer at ask time — pinned in the record (`engine.em.*`) and read by every later
  verb from the record, never from a hardcoded default. No `PIBAR_EM_MODEL` constant may ever
  answer an EM-side question.
- **The ping-pong is provisioned from capabilities** — which tiers the engine offers, never from
  an engine name or a hardcoded ctl path. An engine that lacks an ability is a refusal naming the
  missing verb, never a guessed verb.
- **The menu is chosen per call** — same-box restart (the trial's way), same-box forward-only
  (SM loads a fresh session on EM at the end), and m2-box true parallel (no EM verbs — the SM
  session is untouched) are presentations of the same loop over the same record.

## The capability table

The tier is the ceiling the loop may work at — declared in `engines.json`, an integer in 0/1/3,
never silently tiered: **0** readable (key resolution, the served id, `/status` liveness);
**1** restart (the family ctl's `up`/`stop`/`restart`); **3** cache-aware (tier 1 plus
persistent-cache semantics — the cache decides the arms, R3). Higher tiers contain lower ones.
Tier is a fact about the PAIR (C14 T2): a row may declare `model_tiers` (exact model id ->
tier), and `resolve --model` answers that pair's tier; a model nobody moved answers the provider's.

| provider | tier | verbs shipped | no shim for | survives the switch | measured cost |
|---|---|---|---|---|---|
| `Splash` :8100 — this box's EM | 3 | `splash-ctl` `up`/`stop`/`restart`, `served_model`, `key` | nothing pibar needs | resume + cache, both (cached=4736–5024 on re-hit) | switch 20.9 s (stop 1.5 + settle 4.5 + up 14.9) |
| `Strata` :8080 | 1 | `strata-ctl` `up`/`stop`/`restart`, `key` | nothing pibar needs | nothing — the settle destroys both caches (cached=0) | switch 28.3 s (stop 11.3 + settle 8.4 + up 8.6) |
| `OMLX` :8000 | 1 | `omlx-ctl` `up`/`stop`/`restart`, `status`, `key` | nothing pibar needs | resume + cache, both | switch 9.6 s (stop 1.6 + settle 4.6 + up 3.4) |
| `MlxVlm` :8300 — the 120B VL, **parked as an ED** (dykzei; nemotron reviews run on Kapitsa) | 1 | `mlx-vlm-ctl` `up`/`stop`/`restart` | nothing pibar needs | APC disk cache carries the cold load (13 s of the 17.1) | cold load 17.1 s; the leg locks the box for its whole duration |
| `Kapitsa` :8013 — the go-to reviewer (nemotron 120B, dykzei's designation) | 1 | `kapi-ctl` `up`/`stop`/`restart` | nothing pibar needs | resume + cache across a full stop→start — Qwen3.5-family measured (unsloth-27b: 8773/8778 tokens read back, 803 MB in 68 ms, resumed answer correct); nemotron not covered — runs COLD | resume from SSD 0.15 s TTFT @ 8.8K vs 10.7 s cold; decode ~57 tok/s (DFlash2); SU12 gate leg `r-2026-12-07-162725`: ED_rss 73.8 GB under the 107.5 GB Metal ceiling; the pibar-leg switch cycle still owed |
| `Splash2` remote | 0 | reads only — key resolution, served id, `/status` liveness | `up`/`stop`/`restart` — refused by name at the ask, never guessed | n/a — no switch exists here | n/a — the refusal is the answer; tier 0 there states reach, not capability |

The tier is the ceiling the shim earns: `omlx-ctl` ships the tier-1 verbs (SU6c), so `OMLX` is
declared 1 — its surviving caches are the fact in the row, not a tier claim, and `--mode
return` on a family stays a dykzei ruling (R3).

## The dynamic rung (R8)

A place in the ladder for **switch without restart** — an engine holding several models where
switching between them is not a process restart. Placement must beat the restart, not merely
differ from it: a family sits on the rung only on a measured line.

- **Sitters: none today.** The rung is a place in the ladder until a `switch` verb exists that
  could read a declaration of it; no unread field is declared meanwhile.
- **`OMLX` refused** by its two measured lines: the in-process switch (16.3 s) loses to the
  restart (9.6 s).
- **`Splash` refused**: the `IDLE_RELEASE` knob differs from the restart and earns nothing by
  it — it sits when a measured line says the release beats the restart.
- **`Strata` refused**: a raise to 3 would buy the only tier-3 payer there is, `--mode return`,
  and resume SM on a cache that is not there — the measurement that could have reopened it
  (SC1) is dropped by dykzei's ruling.
- **Forbidden where the switch is in-process: `stop`** — it evicts the residency the switch
  rides on, and every other model resident with it.

## The verdicts live at tier 0, and this is the one place the rule is written

A read of a port answers three verdicts, and the third is the one that kills: `id` (the engine
spoke and named a model), `refused` (something IS there and our credential is not its
credential — a 401/403, or no credential to ask with), `unanswered` (no connection, no model
row, nothing readable). **Only `unanswered` may resolve a START; `refused` resolves no switch
verb at all** — `stop` and `restart` drop the resident weights and every session on them, and a
refusal is the hand-started engine the operator took the harm of starting by hand. A busy port
refuses exactly the verbs that drop the weights (`plan`, `restart`, `stop`) and nowhere else:
on a leg, `waiting`/`queued` mean the request waits, which is slower, not worse. `start` — the
exit rule — reads the column and never acts on it (ruling 22): it restores EM on every exit
path, so a mid-turn session on the delegate weights is logged and dropped, not waited on. The table, the
credential, the matcher and the liveness read are `lib/port.py`; `bin/pibar` asks it a verb and
reads back a decision, and no call site re-decides what an empty string means. `splash-ctl
served_model` is the reference implementation of the verdicts, and the codes here mirror it
rather than inventing a second vocabulary.

Tier 3 decides the arms twice over (R3, C14 T2): an EM that declares a cache that survives the
swap offers `return` — SM resumes on its cache. An EM that declares nothing offers forward-only —
a fresh SM at the end. The cache gate is the mode, not the transition: the `none` leg is still
offered to a cacheless EM, but `--mode return` is refused at the ask naming the missing
capability. And `--sd-session` is a tier-3 privilege: the resolved ED PAIR must be tier 3,
refused by name below it (a cold ED pays the cold prefill every round for a chain that buys
nothing). A declared tier or model_tiers value outside 0/1/3 is refused by name, never silently tiered.

An engine that lacks a tier is not refused for its own existence; the transition is *derived
from the pair* (`same_engine`, `same_box`) exactly as PM1.c shipped, and a pair whose EM pibar
cannot stop is refused naming `stop`, before any engine verb.

## The declaration seam

`models.json` keeps its clean role — the provider's triple, editable by pi, read by everyone.
Capabilities live in a sibling file, `engines.json`, beside it in `$PI_CODING_AGENT_DIR`:

```json
{
  "engines": {
    "Splash":  {"family": "splash", "tier": 3},
    "Strata":  {"family": "strata", "tier": 1},
    "OMLX":    {"family": "omlx",   "tier": 1},
    "Kapitsa": {"family": "kapi",   "tier": 1},
    "MlxVlm":  {"family": "mlx-vlm", "tier": 1}
  }
}
```

- The file is read by the same rule as `models.json` (`PIBAR_ENGINES_JSON`, else
  `$PI_CODING_AGENT_DIR/engines.json`, else `~/.pi/agent/engines.json`).
- `family` decides which ctl the conductor shells for the EM-side verbs; `tier` decides what the
  loop may do with the provider's engine.
- `model_tiers` refines `tier` to the pair — exact model id, never a guess (C14 T2).
- A provider absent from the file is refused by name at the ask — never silently tiered.
