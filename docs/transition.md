<!-- budget: ≤ 170 lines / 11 KB — the transition design record: read whole before editing
     run_phase, the exit rule, or preflight. Caps are dykzei's, given for this file with its
     first commit. At 143 / 10.2 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# The transition: how EM gets out of ED's way, derived per pair

Design record for `PM1.c` + `ST1`, written before the code so the implementing session starts
from the findings and the rulings instead of re-deriving both. It lives here, not in pi-home's
roadmap, because §4/§3 of that roadmap die with their rows and this mechanism is not.

**Three answers from dykzei settle the shape.** (1) No per-provider caps table — the menu is
`ED` × `MD` and the transition is *derived from the pair*. (2) Row 3, ED on another box, is
`none`: EM does not move, SM stays available, the delegate is fire-and-collect — which is how the
remote arm already works, so nothing there changes; it just sits at the bottom of the menu.
(3) The release path is retired. `unload` released EM's weights over HTTP — the release held for
seconds before the SM session's next request restored the weights, so EM never stayed free —
and it was replaced by `stop`, the clean stop the restart path already drives: EM stops, ED's
owner starts ED, EM restarts on every exit path. The release measurement (PM2, in
`docs/results.tsv`) is history, kept as past evidence. Plus the one seam: `PIBAR_LOCAL_HOSTS`.

## The menu, and what each row does

| you ask | derived | what pibar does | engine verbs against ED |
|---|---|---|---|
| ED = EM's engine, `MD` = another model (27B, another MoE) | `restart` | today's path, **verb-for-verb identical** | pibar drives them all |
| ED = another engine on this box (OMLX, any future one) | `stop` | EM stops clean → ED answers (its owner starts it; a dead ED at booking takes the owner-starts contract, TS1) → SD → ED ends → EM restarts | **zero** (ED is never pibar's) |
| ED = another box | `none` | nothing local; SD runs against the declared triple | **zero** |

`engine.em.transition=restart|stop|none` is written by `ask` into the base record and the exit
rule reads *that*, never the box. A guessed exit rule is how a remote leg ends up issuing local
engine verbs.

## The derivation (no pair enumeration)

```
same_engine = EM.host==ED.host and EM.port==ED.port      # verbatim; localhost != 127.0.0.1
local(h)    = h in $PIBAR_LOCAL_HOSTS                    # default: localhost 127.0.0.1 ::1
restart  if same_engine
none     if not local(ED.host)                           # another box: pibar owns no engine there
stop     if local(ED.host) and not same_engine           # EM stops clean, ED's owner starts ED
refuse naming `stop`   if EM is not local                # invariant 3: name what is missing
```

EM is local by construction: `ask` still refuses `--em-provider` other than `$PROVIDER`,
because EM is the engine `$CTL/splash-ctl` stops and starts on `$HOST:$PORT`. Row 4 and row 5 of
the matrix (EM not Splash, EM on another box) are NOT this file's: they need an EM this
conductor can drive, which is a different change.

`PIBAR_LOCAL_HOSTS` exists because a URL cannot say which machine it names: `localhost:8000`
and `100.90.65.49:8100` are the same shape and different obligations. It is a box seam like
`PIBAR_CTL`, and it is what makes the remote arm testable on one machine.

## Engine facts, verified — the ones the design stands on

All from `~/.tools/splash/1.7.2/server/` (this box's build; `splash` → `current` → `1.7.2`).

1. **EM stops clean, cache survives, EM restarts through the same verbs.** The restart path's
   four verbs (`stop`, `up`, `stop`, `up`) are the honest interface: a clean stop frees the
   weights and leaves the persistent cache, `up` re-reads them on the way back, and the exit
   rule proves EM with `port_check` (`lib/port.py`), not with a probe of a route that lies.
   EM is the box's own engine end to end — no release, no `weights` block in `/status`, no
   probed door. The stop verb is the whole answer to "how does EM get out of ED's way".
2. **ED answers on its own recorded triple, and pibar starts nothing there.** The leg is gated
   and probed on ED's own `host:port` (leg gates, re-checked at run before the first verb); a
   probe of `$HOST:$PORT` would ask the box's engine about a leg the box is not serving. ED's
   owner starts and stops it — pibar starts nothing.
3. **`/v1/models` is served by the frontend from app config, not by the engine**
   (`server.py:598` `_models()`). It answers with the app's config echo — a row that may not
   reflect what is resident. So "the port answers" and "the weights are resident" are two
   different questions, and the exit rule proves EM with `port_check` (`lib/port.py`), which
   is what the exit rule does today. `/api/status` and `/status` answer the resident set; the
   models route is the floor, not the proof.

## What to change, seam by seam

| seam | today | after |
|---|---|---|
| derive | — | `lib/leg.py transition --em-provider P --ed-provider Q` reads both declarations + `PIBAR_LOCAL_HOSTS`, prints `transition=…` and the reason; refusals name the missing box (`no-stop`, exit 10). Read-only, like the rest of `leg.py` |
| record | `ask` writes both triples | `ask` also writes `engine.em.transition`. It rides in on `state.py new` (the base), so `WRITERS` needs no entry — the base is written once by `ask` and never passes `check_write` |
| preflight | one `preflight` `bin/pibar:508` | split: **box-gates** (engine binary, EM live and serving the main leg, one live session, EM idle) run for `restart` **and `stop`** — a leg that stops EM stops the engine under every one of those gates; **leg-gates** (ED answers, id matches, idle *if it can say so*) run for every leg that is not `restart` |
| run | refuses a record whose legs are not both `$PROVIDER` `bin/pibar:1046-1058` | branches on `engine.em.transition`. `restart` keeps the existing sequence untouched; `stop` = EM stop → ED gates re-checked → leg → exit; `none` = ED gates → leg → exit |
| exit rule | `restore_em` `bin/pibar:925` hardcodes "EM is a splash engine on `$PORT` that I stopped" | reads `engine.em.transition`: `restart` → the existing path; `stop` → the same restore verb, proven with `port_check start`; `none` → prove nothing was touched and issue nothing |

## Hazards the implementing session must not walk into

- **`$HOST`/`$PORT` are the box's, not the leg's.** `port_check`, `wait_ready`, `em_standing`,
  `accept_line` and `serve_pid` all read the globals (a caller passes ED's recorded triple to
  `port_check` explicitly, which is the seam PM1.c opened). A `stop` or `none` leg must probe **ED's
  recorded triple**; a leg keyed from provider X and probed on `$HOST:$PORT` is the split-brain
  `bin/pibar:135` names. This is the actual fix, not the branch.
- **The port may have changed hands between `ask` and `run`.** `run` re-checks EM at the start,
  before the first verb, and stands down rather than stop the wrong server — the same rule
  `run_restart_leg` applies.
- **The ED gates must run before the first verb — except the contract.** `stop` stops EM;
  stopping EM for a leg against a dead ED is the harm the leg gates exist to prevent. The
  re-check at run (before `stop EM`) is the backstop, not just ask-time. The one exception
  (TS1) is the owner-starts contract: a `stop` leg whose RECORD names
  `engine.ed.contract=owner-starts` and whose ED reads `unanswered` at run — the gate failure
  that is a dead exclusive engine, never a refused key (SU3), never a foreign id, never a
  `none` leg — stops EM first and then waits for ED on its recorded triple, bounded by the
  request deadline.
- **No RAM settle, no ED start, no `stop ED`.** `stop` frees the EM weights but the leg's
  ED is a different socket; the box's port is free the moment `stop` returns, and ED's owner
  owns the ED lifecycle entirely. Settling RAM for a same-port reload (the restart path's
  wait) is not the stop path's problem.
- **PD1 is open**: the deadline path still `kill-pane`s (`bin/pibar:1310`, pinned by
  `tests/conductor.test.mjs:539`) while ruling 14 says panes are kept. Do not fold that flip in
  here — it is a verdict-semantics change on the deadline contract and its own row.

## Gate that ends ST1

`tests/transition.test.mjs`, all three clauses, in the commit that lands the branch:

1. a `none` leg logs **zero** engine verbs against ED and leaves EM untouched — assert on the
   fake ctl's call log (`cmd=` lines), not on the prose;
2. a `stop` leg issues exactly the EM verbs the restart path drives — `stop` EM, `up` on the
   exit rule — never against ED's port; the row-1 swap is pinned **verb-for-verb identical to
   today** — a regression there is a test failure, not a dead engine;
3. a pair whose EM pibar cannot stop is refused naming `stop`, before any engine verb.

`npm test` is the whole-suite gate. Row 1's live behavior is proved by pibar `docs/results.tsv`
rows; `PM1.e` owes the first live leg on a non-`Splash` provider, and `EP1` lands before it, or
the record cannot tell `OMLX` from `MTPLX` on `:8000`.

## As built

`ask` refuses a leg whose ED answers the WRONG thing — a refused key (SU3), a foreign id — and
refuses a `none` leg against an ED that does not answer at all (another box's engine: its owner
starts it before the leg is booked). A `stop` leg whose ED does not ANSWER is the one exception
(TS1): it books under the owner-starts contract — `engine.ed.contract=owner-starts` on the
record — because an exclusive engine cannot load until EM has stopped and freed the box, and a
gate that precedes the verb would deadlock the very leg it protects. The contract leg's run:
stop EM, then wait for ED on its recorded triple, bounded by the request deadline (the lease
renewed by every poll, an unattended window declared for the wait's length); identity is
re-checked by the leg gates after the wait, and the exit rule restores EM on every exit path,
expiry included. pibar still starts nothing on ED — the contract names whose keystroke opens
the window, not a new verb.

A pair that derives `stop` and whose EM pibar cannot stop is refused at `ask`, naming `stop`,
before the record exists.

The exit rule for `stop` is the restart path's `restore_em_restart` — the same verbs, proven
the same way — so the restart and stop transitions cannot drift apart.
