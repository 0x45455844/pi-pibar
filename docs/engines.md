<!-- budget: ≤ 120 lines / 12 KB — the EM1 design record: the tiers, the instrumentation,
     the declaration seam, the task order — read whole before touching the EM side of the loop.
     Caps are dykzei's, given with the first commit. At 95 / 5.5 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# The engine abstraction: what an engine offers, and the tiers

Design record for `EM1` (roadmap §2, beside `PM1`). The review loop's principles — SM runs on
EM, the leg runs on ED, the ping-pong — are engine-agnostic: they must not be splash-shaped.
Today's EM side hard-codes `splash-ctl`, `$PORT` and a `same_weights` matcher on a model this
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
  the missing door, never a guessed verb.
- **The menu is chosen per call** — same-box restart (the trial's way), same-box forward-only
  (SM loads a fresh session on EM at the end), and m2-box true parallel (no EM verbs — the SM
  session is untouched) are presentations of the same loop over the same record.

## The tiers

Each engine is declared at one tier; higher tiers contain lower ones.

| tier | what the loop can do | today |
|---|---|---|
| 0 readable | key resolution; `/v1/models` (the served id); `/status` — busy or absent; the leg gates + accept lines | the remote arm (`Splash2`), HTTP-only engines |
| 1 restart | tier 0 + the family ctl's `up`/`stop`/`restart` — the EM stop/RAM-wait/ED-load/EM-restore machinery | a local splash engine (this box), a strata engine |
| 2 unload | tier 1 + the release door (`weights` in `/status` + `POST /v1/memory/release`) | splash on this box — the door is **probed, never declared** |
| 3 cache-aware | tier 2 + persistent-cache semantics: what survives a restart of the same model | splash on this box (advisory — never a gate) |

Tier 2's door is deliberately not in the declaration: a declared door is a stale-able copy of a
fact the engine will answer. Tier 3 is advisory — the SM return benefits from it, it never
blocks a leg, and nothing checks it today.

An engine that lacks a tier is not refused for its own existence; the transition is *derived
from the pair* (`same_engine`, `same_box`, the door) exactly as PM1.c shipped, and a pair that
needs an ability the engine does not offer is refused naming it.

## The declaration seam

`models.json` keeps its clean role — the provider's triple, editable by pi, read by everyone.
Capabilities live in a sibling file, `engines.json`, beside it in `$PI_CODING_AGENT_DIR`:

```json
{
  "engines": {
    "Splash":  {"family": "splash", "tier": 2},
    "Strata":  {"family": "strata", "tier": 1},
    "OMLX":    {"family": "omlx",   "tier": 0},
    "MTPLX":   {"family": "mtplx",  "tier": 0},
    "Splash2": {"family": "splash", "tier": 0}
  }
}
```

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
3. tier-2 fake (the release door — splash-like) and the doorless tier-1 (an unload-less one);
4. tier derivations pinned per the pairs the transitions need — same socket is restart, local
   second socket is unload-or-none, non-local host is none.

Nothing in the production code moves in this phase; the fixtures and the derivation tests are
the artifact, and an engine that lacks an ability is pinned as a refusal with the verb named.

## What this doc does not carry

Tasks, order and gates are not here. This file is the durable mechanism record — what the tiers
are, how the declaration is read, and why an unmodeable arm is a refusal and not a guess. The
plan — the five tasks, in the order that pins the interface before the behavior moves — is the
roadmap's §4 (`EM1`), which dies with the row. The gate is the roadmap row's own sentence: a
round through the session-driven EM, the record pinning the served id, the EM-restore booting
that id, and no `PIBAR_EM_MODEL` constant anywhere on the pass.

It does not re-litigate PM1.c's derivation, PM1's matrix, or the menu's per-call semantics —
those are shipped and pinned. It names the tiers that make the EM side of the loop
engine-agnostic; every task is one level below this file.
