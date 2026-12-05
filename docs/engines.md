<!-- budget: ≤ 120 lines / 12 KB — the EM1 design record: the tiers, the instrumentation,
     the declaration seam, the task order — read whole before touching the EM side of the loop.
     Caps are dykzei's, given with the first commit. At 119 / 7.3 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# The engine abstraction: what an engine offers, and the tiers

Design record for `EM1` (roadmap §2, beside `PM1`). The review loop's principles — SM runs on
EM, the leg runs on ED, the ping-pong — are engine-agnostic: they must not be splash-shaped.
Today's EM side hard-codes `splash-ctl`, `$PORT` and an identity matcher on a model this
box no longer serves; the SM session could run on strata, the delegate could be another family,
and the ping-pong between them needs the same verbs with *whatever* the engine offers.

## The shape of the rule

- **EM is the SM session's engine, never a constant.** EM is taken from the session that launches
  the loop — provider/model from the session's own declaration, host/port from that declaration,
  the port's answer at ask time — pinned in the record (`engine.em.*`) and read by every later
  verb from the record, never from a hardcoded default. No `PIBAR_EM_MODEL` constant may ever
  answer an EM-side question.
- **The ping-pong is provisioned from capabilities** — which tiers the engine offers, never from
  an engine name or a hardcoded ctl path. An engine that lacks an ability is a refusal naming
  the missing verb, never a guessed verb.
- **The menu is chosen per call** — same-box restart (the trial's way), same-box forward-only
  (SM loads a fresh session on EM at the end), and m2-box true parallel (no EM verbs — the SM
  session is untouched) are presentations of the same loop over the same record.

## The tiers

Each engine is declared at one tier; higher tiers contain lower ones.

| tier | what the loop can do | today |
|---|---|---|
| 0 readable | key resolution; the served id; `/status` liveness — each read answering **`id` / `refused` / `unanswered`**, and the decision table that reads them (`lib/port.py`); the leg gates + accept lines | the remote arm (`Splash2`), HTTP-only engines |
| 1 restart | tier 0 + the family ctl's `up`/`stop`/`restart` — the EM stop/RAM-wait/ED-load/EM-restore machinery | a strata engine; a local splash engine (this box), which is also tier 3 |
| 3 cache-aware | tier 1 + persistent-cache semantics: what survives a restart of the same model | splash on this box — the cache decides the arms (R3) |

**Tier 0 is where the verdicts live, and this is the one place the rule is written.** A read
of a port answers three verdicts, and the third is the one that kills: `id` (the engine spoke
and named a model), `refused` (something IS there and our credential is not its credential —
a 401/403, or no credential to ask with), `unanswered` (no connection, no model row, nothing
readable). **Only `unanswered` may resolve a START; `refused` resolves no switch verb at
all** — `stop` and `restart` drop the resident weights and every session on them, and a
refusal is the hand-started engine the operator took the harm of starting by hand. A busy
port refuses exactly the verbs that drop the weights (`plan`, `restart`, `stop`) and nowhere
else: on a leg, `waiting`/`queued` mean the
request waits, which is slower, not worse. The table, the credential, the matcher and the
liveness read are `lib/port.py`; `bin/pibar` asks it a verb and reads back a decision, and no
call site re-decides what an empty string means. `splash-ctl served_model` is the reference
implementation of the verdicts, and the codes here mirror it rather than inventing a second
vocabulary.

Tier 2 (the release door) is retired: no declaration declares a door, an engine cannot release
its weights through pibar, and no `weights`/`release` question exists. The stop transition
asks nothing of either leg — the derivation reads only the declarations and the seam.

Tier 3 decides the arms (R3): an EM that declares a cache that survives the swap offers
`return` — SM resumes on its cache. An EM that declares nothing offers forward-only — a
fresh SM at the end, no cache needed. The cache gate is the mode, not the transition: the
`none` leg is still offered to a cacheless EM, but `--mode return` is refused at the ask
naming the missing capability. The rest of the tier is advisory — it never blocks a leg. A
declared row that is not an integer in 0, 1 or 3 is refused by name at the ask, never
silently tiered.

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
    "OMLX":    {"family": "omlx",   "tier": 0},
    "Splash2": {"family": "splash", "tier": 0},
    "MlxVlm":  {"family": "mlx-vlm", "tier": 1}
  }
}
```

`MlxVlm` (:8300, the 120B VL, `mlx-vlm-ctl`'s up/stop/restart) is the candidate ED for strong
reviews — declared at the tier its ctl earns, chosen as leg ED by name at the ask.

- The file is read by the same rule as `models.json` (`PIBAR_ENGINES_JSON`, else
  `$PI_CODING_AGENT_DIR/engines.json`, else `~/.pi/agent/engines.json`).
- `family` decides which ctl the conductor shells for the EM-side verbs; `tier` decides what the
  loop may do with the provider's engine. The credential still discriminates OMLX from MTPLX as
  today (they are never up together — `agent/delegates/NOTES.md`).
- A provider absent from the file is refused by name at the ask — never silently tiered.

## The instrumentation — where the work starts

The cheap place to pin the abstraction is test scaffolding, before any conductor behavior
moves. Fake engines per tier, a fake ctl per family:

1. tier-0 fake (no ctl — an OMLX-like HTTP-only engine);
2. tier-1 fake (a sibling ctl — a `strata`-like twin with `up`/`stop`/`restart` verbs);
3. tier derivations pinned per the pairs the transitions need — same socket is restart,
   local second socket is stop, non-local host is none.

Nothing in the production code moves in this phase; the fixtures and the derivation tests are
the artifact, and an engine that lacks an ability is pinned as a refusal with the verb named.

## What this doc does not carry

Tasks, order and gates are not here. This file is the durable mechanism record — what the tiers
are, how the declaration is read, and why an unmodeable arm is a refusal and not a guess. The
plan — the tasks, in the order that pins the interface before the behavior moves — is the
roadmap's §5 (`EM1`), which dies with the row. The gate is the roadmap row's own sentence: a
round through the session-driven EM, the record pinning the served id, the EM-restore booting
that id, and no `PIBAR_EM_MODEL` constant anywhere on the pass.

It does not re-litigate PM1.c's derivation, PM1's matrix, or the menu's per-call semantics —
those are shipped and pinned. It names the tiers that make the EM side of the loop
engine-agnostic; every task is one level below this file.
