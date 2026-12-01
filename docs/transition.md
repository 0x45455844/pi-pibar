<!-- budget: ≤ 170 lines / 11 KB — the PM1.c design: read whole before editing run_phase, the exit
     rule, or preflight. Caps are dykzei's, given for this file with its first commit.
     At 158 / 11.0 KB → ok, ~24 B of room: the next line evicts. Check: ~/.pi/scripts/doc-budget -->

# The transition: how EM gets out of ED's way, derived per pair

Design record for `PM1.c`, written before the code so the implementing session starts from the
findings and the rulings instead of re-deriving both. It lives here, not in pi-home's roadmap,
because §3 of that roadmap is deleted when PM1 closes and this mechanism is not.

**Three answers from dykzei settle the shape.** (1) No per-provider caps table — the menu is
`ED` × `MD` and the transition is *derived from the pair*. (2) Row 3, ED on another box, is
`none`: EM does not move, SM stays available, the delegate is fire-and-collect — which is how the
remote arm already works, so nothing there changes; it just sits at the bottom of the menu.
(3) `unload` lands as real code in PM1.c, its door *probed*, pinned by a fake engine; the wall
clock is measured by `PM2` and recorded in `docs/results.tsv` (release 0.12 s, restore 1.93 s). Plus the one new seam: `PIBAR_LOCAL_HOSTS`.

## The menu, and what each row does

| you ask | derived | what pibar does | engine verbs against ED |
|---|---|---|---|
| ED = EM's engine, `MD` = another model (27B, another MoE) | `restart` | today's path, **verb-for-verb identical** | pibar drives them all |
| ED = another engine on this box (OMLX, any future one) | `unload` | EM releases weights → ED answers (its owner starts it) → SD → ED ends → SM returns to the same `MD` | **zero** |
| ED = another box | `none` | nothing local; SD runs against the declared triple | **zero** |

`engine.em.transition=restart|unload|none` is written by `ask` into the base record and the exit
rule reads *that*, never the box. A guessed exit rule is how a remote leg ends up issuing local
engine verbs.

## The derivation (no pair enumeration)

```
same_engine = EM.host==ED.host and EM.port==ED.port      # verbatim; localhost != 127.0.0.1
local(h)    = h in $PIBAR_LOCAL_HOSTS                    # default: localhost 127.0.0.1 ::1
restart  if same_engine
none     if not local(ED.host)                           # another box: pibar owns no engine there
unload   if local(ED.host) and not same_engine           # needs the door below
refuse naming `unload`  if the door is not there         # invariant 3: name the missing door
```

EM is local by construction in PM1.c: `ask` still refuses `--em-provider` other than `$PROVIDER`
(`bin/pibar:1715`), because EM is the engine `$CTL/splash-ctl` stops and starts on `$HOST:$PORT`.
Row 4 and row 5 of the matrix (EM not Splash, EM on another box) are NOT PM1.c's: they need an EM
this conductor can drive, which is a different change.

`PIBAR_LOCAL_HOSTS` exists because a URL cannot say which machine it names: `localhost:8000` and
`100.90.65.49:8100` are the same shape and different obligations. It is a box seam like
`PIBAR_CTL`, and it is what makes the remote arm testable on one machine.

## Engine facts, verified — the ones the design stands on

All from `~/.tools/splash/1.7.2/server/` (this box's build; `splash` → `current` → `1.7.2`).

1. **The unload verb is real.** `POST /v1/memory/release` (`server.py:1002` →
   `_post_memory_release` `server.py:725` → `backend.release_weights` `backend.py:951` →
   `runtime.release_weights` `runtime.py:747`). It releases **only while idle**: 409
   `engine_busy` when a request is in service or a restore is under way, 503 when the engine does
   not answer within 5 s, 200 `{"released": true, "weights": {…}}` otherwise — and a repeat call
   on an already-released engine answers 200, so the verb is idempotent.
2. **The next request restores the weights** (`backend.py:957`, `runtime.py:751`). So SM's return
   reloads `MD` by itself: the exit rule for `unload` has **no reload verb to issue**, only a
   state to prove — and the state is *the door speaks*, not *the weights are back*. SM is idle
   until a human presses Enter on the resume line, so at exit time the honest answer is still
   `released`, and a gate that demanded `resident` would fail every unload leg on a healthy box.
   `--idle-release` (default 10m) does the same thing on a timer.
3. **The door is readable without releasing anything.** `GET /status` carries `weights`:
   measured live on `:8100` — `{"idle_release_seconds": 600, "released": false, "restoring":
   false, "restores": 1, "restore_failures": 0}`. Re-take:
   `curl -s -H "Authorization: Bearer $(splash-ctl key --show 8100)" 127.0.0.1:8100/status`.
   So `can_unload` is **probed, never declared**, and a provider that cannot unload is refused
   naming `unload` with nothing to maintain in `models.json`.
4. **`/v1/models` is served by the frontend from app config, not by the engine**
   (`server.py:598` `_models()`). It answers **with the weights released**. So "the port answers"
   and "the weights are resident" are two different questions and only #3 answers the second.
   Any exit rule that proves EM with `/v1/models` alone will report a released engine as
   restored. This is the trap in this file.

## Why not a caps block in models.json

It would have worked — pi's validator accepts an extra provider-level key and preserves it
(checked against the real `ModelConfig.load` with a `pibar:{…}` block), and both writers mutate
the provider entry in place, so it survives every launch (`splash-up:321-360`) and every sync
(`scripts/engine-sync.py:260-296`). It is rejected because a declared `can_unload` is a second,
stale-able copy of a fact the engine will answer directly (#3), and the menu is meant to stay
flexible.

## What to change, seam by seam

| seam | today | after |
|---|---|---|
| derive | — | `lib/leg.py transition --em-provider P --ed-provider Q` reads both declarations + `PIBAR_LOCAL_HOSTS`, prints `transition=…` and the reason; refusals name the missing door. Read-only, like the rest of `leg.py` |
| door | — | `lib/engine.py weights` → `resident\|released\|restoring\|unknown`; `lib/engine.py release` → `released\|busy\|unreachable\|refused`. Both take `--host --port --key`, both ask the engine, neither guesses |
| record | `ask` writes both triples | `ask` also writes `engine.em.transition`. It rides in on `state.py new` (the base), so `WRITERS` needs no entry — the base is written once by `ask` and never passes `check_write` |
| preflight | one `preflight` `bin/pibar:508` | split: **box-gates** (engine binary, bystanders, one live session, EM idle) run **only when `restart`**; **leg-gates** (ED answers `/v1/models`, id matches, idle *if it can say so*) run for every leg |
| run | refuses a record whose legs are not both `$PROVIDER` `bin/pibar:1046-1058` | branches on `engine.em.transition`. `restart` keeps the existing sequence untouched; `unload` = `release` → wait for ED on **its own** triple → leg → exit; `none` = leg-gates → leg → exit |
| exit rule | `restore_em` `bin/pibar:925` hardcodes "EM is a splash engine on `$PORT` that I stopped" | reads `engine.em.transition`: `restart` → the existing path; `unload` → prove the engine answers AND the door speaks (`resident|released|restoring`), issue nothing, and `unknown` is a failure; `none` → prove nothing was touched and issue nothing |

## Hazards the implementing session must not walk into

- **`$HOST`/`$PORT` are the box's, not the leg's.** `served_id`, `wait_ready`, `em_standing`,
  `accept_line` and `serve_pid` all read the globals. An `unload` or `none` leg must probe **ED's
  recorded triple**; a leg keyed from provider X and probed on `$HOST:$PORT` is the split-brain
  `bin/pibar:135` names. This is the actual fix, not the branch.
- **The guard must not call a healthy leg wedged.** `engine_state`/`em_standing` (`bin/pibar:250`,
  `:410`) read `$PORT` through `splash-ctl`. On a `none` leg the box's engine is idle and correct
  and ED is a remote box; a takeover there stops EM for nobody. Keep the terminal-phase verify
  (`guard: post-run verify`) — for `none`, "EM still standing" is exactly the proof.
- **The release is attempted against an idle engine, once — not polled past one window.**
  409 means someone is mid-turn, and the SM is the engine's request-bearer, so a release timed
  at a random moment catches whatever turn is in flight. The unload path waits for the engine
  to go idle — bounded by the same word the leg gates refuse on (`busy`), one probe at a time
  — and then releases. The wait is bounded: a session that never idles is refused after the
  window, the release is issued at most once, and `refused` and `nobody home` stay two answers (SU3).
- **PD1 is open**: the deadline path still `kill-pane`s (`bin/pibar:1310`, pinned by
  `tests/conductor.test.mjs:539`) while ruling 14 says panes are kept. Do not fold that flip in
  here — it is a verdict-semantics change on the deadline contract and its own row.

## Gate that ends PM1.c

`tests/transition.test.mjs`, all three clauses, in the commit that lands the branch:

1. a `none` or `unload` leg logs **zero** engine verbs against ED and leaves EM untouched —
   assert on the fake ctl's call log (`cmd=` lines), not on the prose;
2. **the row-1 swap is pinned verb-for-verb identical to today** — capture the sequence from the
   existing conductor cases and pin it, so a regression there is a test failure, not a dead engine;
3. a pair whose EM cannot unload is refused naming `unload`, before any engine verb.

The fake engine carries `POST /v1/memory/release` (200 / 409 behind a knob, and it flips the
`weights` state `/status` reports) and `weights` in `/status`, in `tests/fake-engine.mjs`, under
the invariant that the ctl verb and the served id cannot disagree.

`npm test` is the whole-suite gate. Row 1's live behavior is proved by pibar `docs/results.tsv`
rows; PM1.e owes the first live leg on a non-`Splash` provider, and `EP1` lands before it, or the
record cannot tell `OMLX` from `MTPLX` on `:8000`.

## As built (PM1.c)

The `unload` exit rule ACCEPTS `released` and says so: prove the engine answers and the door
speaks, issue no verb: SM's return is the restore. The three paths are
`restore_em_restart` / `restore_em_unload` / `restore_em_none`, chosen by
`engine.em.transition`; a record that names none takes `restart`, because an exit rule that
refuses to act is the one that leaves the box with no engine.

- `ask` REFUSES a quiet leg whose ED does not answer `/v1/models`: pibar does not start ED, so a
  recorded-but-unrunnable leg is a request that dies in the pane, and a leg cannot be booked
  against an engine the operator has not started.
- The leg gate compares ids VERBATIM first, then by `sig()`, which knows two families. A
  SINGLE-MODEL provider confirms on the served row instead — the served row is the only model
  it can serve — and a side that sigs to `other/…` is a WARNING, not a refusal: refusing there
  is the leg refused for its own existence.

## As built (PM1.d)

`sig()` is unchanged; a single-model provider confirms on the served row (`leg.py models` answers
the count), a multi-model leg still refuses on a signature mismatch, and `busy` refuses only on
`busy` — an engine that will not answer /status is `unknown`, logged, never refused. `bystanders`
skips the ports the legs declare, so a leg is never refused for its own existence.

## Not PM1.d's

`PM1.e` owns the live leg. `PM2` measured the wall clock — PM1.c ships
the path with no timing claim of its own. `EP1` owns the `:8000` split.
