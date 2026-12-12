<!-- budget: ≤ 225 lines / 17 KB — the vocabulary home: read whole by anyone naming, renaming,
     or defining a pibar term. Cap = content + ~12% (dykzei's formula, C7). At 213 / 15.8 KB
     → ok. Check: ~/.pi/scripts/doc-budget -->

# Glossary — pibar's words, named once

One home per term. This file owns the NAME; the behaviour a name carries is owned by the ruling,
SU code, or doc it points to. Where a doc's prose gives a word a second sense, the sense here
wins and the doc is stale — fix the doc, do not fork the word.

## Roles — sessions and engines

- **SM** — the main session: the pi session dykzei is in. Runs on EM, in its own tmux window;
  pibar closes it before the leg and reopens it after (ruling 18). SM-before/SM-after are its two
  halves around a leg (`handoff-protocol.md`).
- **SD** — the delegate session: the role's pi session that runs the leg, in SM's own window
  (`watchable-sd.md`). Ends with the `finish` tool or by being closed; never a child of `run`.
- **EM** — the main engine: the engine (provider/host/port/model) serving SM. Never a constant —
  resolved from the launching session's own declaration (`PI_PROVIDER`/`PI_MODEL`), pinned in the
  record at ask, read from the record by every later verb (ruling 17, `engines.md`).
- **ED** — the delegate engine: the engine serving the leg, named per call (`--ed-provider`,
  `--ed-model`), recorded under `engine.ed.*`. It may be EM's own engine, another engine on this
  box, or another box — the pair derives the transition.
- **EM model / ED model** — a model is named only together with its engine role: the record's
  own fields (`engine.em.model`, `engine.ed.model`), the conductor's own refusals ("no EM
  model"). No standalone two-letter model term exists — the old `MD` is retired: it collided
  with the role terms (SM/SD/EM/ED).
- **role** — the delegate's policy (tools, prompt, thinking, extensions, deadlineMs), read from
  this repo's `profiles/sd.json` (T5), never the box's `pi-delegator.json`. The role names
  (scout/reviewer/worker) belong to pi-home's delegates registry.
- **main leg** — what EM serves: the box's port answering the session's own provider.
  **delegate leg** — what ED serves. `port.py --for main-leg` asks the first question with no
  verb behind it.

## The cycle

- **ping-pong** — the whole cycle in one window: SM closed, leg run on ED, EM restored, SM
  reopened. **swap** — the engine half of it: EM out → settle → ED in → leg → ED out → EM back.
- **schema A** — strata ↔ splash: two engines on two ports, the swap moves between them.
  **schema B** — splash ↔ splash: one server, weights swapped on one socket. B is the default
  shape of the trial (`schema-a-b.md`). **Build D** — the trial's chosen build: full switch, one
  role (reviewer), one repo, one direction (ruling 1).
- **leg** — one delegate run: a provider/port pair plus the work SD does (ruling 16 — a leg is
  never "the word Splash"). **quiet leg** — ED already up at booking: zero verbs against ED.
  **cold-start leg** — ED dead at booking: the contract below. A **live leg** ran for real: it
  has a row in `results.tsv`.
- **request** — what `ask` books: the record (id `r-…`) with both legs' triples, the mode, the
  deadline, the measures. `run`/`guard`/`doctor`/`restore` act on one request by id.
- **phase machine** — `lib/state.py` PHASES: idle → requested → em_stopped → ed_loading →
  ed_ready → running → ed_stopped → em_starting → done/failed/abandoned. The terminal three are
  earned only by the exit rule (`PHASE_WRITER`).
- **box** — this box (the one pibar conducts on) vs another box; `PIBAR_LOCAL_HOSTS` is the seam
  that says which host names are this box. **M2** — the remote box (branch `m2`, provider
  `Splash2`, tier 0 here): reads only, never serves a same-box leg.

## Transitions — how EM gets out of ED's way

Derived from the pair at ask and recorded as `engine.em.transition`; every later verb reads the
record, never the box (ruling 16, `transition.md`).

- **restart** — ED = EM's engine (same host:port): EM stops, ED's weights load on the same
  socket, the leg runs, EM restores. Verb-for-verb the original swap.
- **stop** — ED = another engine on this box: EM stops clean → settle → the leg runs on ED's own
  triple → EM restarts on every exit path. ED's owner drives a quiet leg; pibar drives a
  cold-start leg under the contract.
- **none** — ED = another box: no local engine verb at all; EM does not move; SD runs against
  the declared triple.
- **unload** — NAMED, NOT BUILT (C8): the different-local-engine row's alternative to `stop`.
  EM's weights are released over HTTP while the engine process lives — a **polite resident**
  beside the ED, holding no RAM. ST1 retired the release path because the held release died
  before SM's next request restored the weights (`transition.md`); C8 re-derives it on the
  measured 1.8.0 release→restore cycles. Survival under ED load is measured at C8's close, not
  argued here.
- **reload** — NAMED, NOT BUILT (C8): the row's alternative to `start`, with no verb to issue.
  The engine restores weights on the next request; `GET /status` shows **released**, then
  **restoring** — observation words for `pibar status` and the log, not gates anyone waits on
  blind. Pinned for C8: the exit rule PROBES — bounded read-only observation of `/status` —
  never waits passively: restore is request-triggered, the trigger pibar controls is the resume
  line it types itself (ruling 18), and the resume line goes first while the proof follows.
- **fallback ladder** — NAMED, NOT BUILT (C8): if the engine answers **409/pending** (cannot
  release now), the unload row falls back to `stop`, keeping the one-engine-loaded invariant.
- **cold-start contract (SU11)** — a `stop` leg whose record names `engine.ed.contract=cold-start`
  and whose ED reads `unanswered` at run: pibar stops EM, settles RAM, starts ED through its
  family's ctl, waits READY_S for the recorded id, runs the leg, stops ED before EM returns — on
  the happy path AND in the exit rule (`transition.md`, `engines.md`).
- **one-engine-loaded** — the invariant the contract serves: the box keeps exactly one engine's
  weights resident; two do not fit (ruling 2). C8's release path must keep it too — measured at
  its close.
- **drain wait** — the engine stands idle before EM's stop verb (C10, toned by C11): SM is dead,
  nothing has moved, and the engine's own background writer finishes the last turns' restore
  points before the stop's SIGINT has to write them. C10 built it as the cache fix; C11 measured
  the cold class and it was not this — the message-carrying resume renders history unlike the
  birth process's live streaming, and the BARE resume is warm. So it is what it now is: a token
  idle gap, default 3 s (0 off, malformed waits nothing), at both EM-stop seams; the doubling
  ladder is retired with the diagnosis it served. Mechanism: `drain_wait()` and the knob block.

## Modes and weight states

- **return** — resume the parent session on its cache; offered only to an EM declaring a cache
  that survives the swap (tier 3, R3); every role but the reviewer. The resume is BARE
  (`pi --session <id>`): a message riding the line renders history unlike the birth process's
  live streaming — the cold class (C11) — so the message rides `state/return/msg.<sid>` and
  `extensions/pibar-return.js` injects it ~3 s after the resumed session starts (busy →
  `followUp`); the sid-less `--continue` keeps the message form.
  **forward** — open a fresh session from the handoff (`pibar main`); deliberate compaction;
  reviewer-only (ruling 3).
- **warm** — the engine holds what the next request needs: weights resident (ED is warm while
  the leg runs) or prefix cache resident. **cold** — its verdicts: cold load (weights read from
  disk into RAM), a cold return (cached < threshold), the cold-start contract above, a cold
  reader (a session that cannot re-derive context — `handoff-protocol.md`).
- **warm-return gate** — `lib/session.py warm-return --min-cached N`: exit 0 when the first
  request after the last return came back with cached ≥ N (verdict warm/cold). A gate as a
  number, not a story.
- **restore** — three senses, each named where it appears: (1) unqualified, the EXIT RULE's EM
  restoration (`pibar restore`, `restore_em*`); (2) weights restore — C8's engine restoring
  weights on the next request after a release, always written "restore on request"; (3)
  **restore points** — pi session state a resumed parent takes back (`return-vs-forward.md`),
  never shortened.
- **release** — also three: (1) lease release — `state.py`'s holder gives up the lease
  (`released_by` is a liveness field); the bare word's home. (2) weights release — retired with
  tier 2 (ST1); C8's unload releases weights, always phrased so. (3) the RAM hand-back after a
  stop is a **settle**, never a release.
- **hold / unhold** — `pibar hold "why"`: every engine verb refuses (including `ask --dry-run`)
  until `pibar unhold`. Not to be confused with a **held tmux mode** — a key table that swallows
  Ctrl-D (PM3.b/c).
- **polite stop (PM3.e)** — SM's close as a request to pi, not a keystroke at it
  (`extensions/pibar-stop.js`): the agent writes `response.<sid>`; `busy` at the bound is a
  refusal named, not guessed; the keystroke path is the fallback where no agent is registered.
- **stop-jobs** — boots out every launchd job pibar submitted. **doctor** — reconciles stalled
  state; **prune** — a finished leg's transcript and resume-claim off disk, by hand only.

## The machinery

- **exit rule** — the one non-negotiable (ruling 9, cited in code as "Decided 9"): on EVERY exit
  path EM is up again and SM is reopened. Two processes make it true — `run` and `guard` —
  because no trap catches SIGKILL.
- **run** — the detached one-shot that advances the phase machine under a lease it renews before
  every engine verb. **guard** — the second one-shot: the exit rule when run's pid is gone; a
  DEAD pid is taken over at once, a LIVE one only after the grace (`PIBAR_WEDGE_S`) and only if
  the port shows no loading evidence — a load is not a **wedge**.
- **lease** — run's renewal token (`state.py`); no lease ⇒ terminal: the exit rule commits its
  phase before releasing. **one-shot** — launchd's run-once registration; never a child of pi
  (ruling 6), never keep-alive — `launchctl submit` resurrects an exit-0 job
  (`reuse-launchers.md`).
- **record** — the request's state file under `$PIBAR_HOME/state/`: what the machine knows,
  written by named writers only. **base record** — written once by `ask`, never passes
  `check_write`. **WRITERS / one writer per byte (PB5)** — `state.py`'s table of who writes
  what; a field needing a second owner is a design change made in the table, not at 2 a.m.
  Derived fields (pids, history, phase, lease) have no owner.
- **handoff** — the message bus between the sessions: one file, sections §0–§7, the only
  artifact that must survive the box being emptied (`handoff-protocol.md`). **brief** — the
  `--task` FILE (§1/§2/§3/§5/§6) that `ask` composes; **RESOLVED handoff** — the composed file
  the leg actually reads; **receipt** — the handoff's own metadata record (where, bytes, lint
  answer, newest stamp), a record of its own, never a field on the request.
- **RESULT** — the delegate's output file, verbatim, §7. **finish** — the tool SD loads
  (`extensions/pibar-finish.js`): validates RESULT's SHAPE (a tier and `file:line` per finding,
  one verdict line) in front of the delegate while ED is warm, then exits pi. `run` asks the
  same validator (`lib/result.py`) at the boundary — a hand-typed file never passed through the
  tool.
- **gate** — three senses: (1) pre-flight gate — a check before an engine verb; **box-gates**
  (EM live and serving the main leg, one live session, EM idle) run for `restart` and `stop`,
  **leg-gates** (ED answers, id matches) run for every non-`restart` leg (`transition.md`).
  (2) §4 gate — the repo's own measuring command stamped in the handoff (`.gate`, else
  `package.json scripts.test` stamped `inherited: <path>`, else nothing — `--no-measure` waives
  the SEND, never the write). (3) test gate — the suite a change must pass (`npm test`).
- **settle** — the wait for freed RAM after EM stops, against the **RAM floor**
  (`PIBAR_RAM_FLOOR_GB`, default 48 GB, this box tuned to 64): below floor WARNS and proceeds
  (ruling 20, SU17) — a gate on a measured limit never stops the swap.
- **seam** — the env/file boundary where a box or a test suite injects values: `PIBAR_*` env
  (the header of `bin/pibar`), `$PIBAR_HOME/tune.local` (SU8: env > file > code default; the
  seam invites, never refuses), `PIBAR_CTL` (prepended to PATH — how the suite shadows
  ps/tmux/lsof at once), `PIBAR_LOCAL_HOSTS`.
- **declaration** — `models.json` (the provider's triple, editable by pi) + `engines.json`
  (family + tier) beside it, read by the same rule. A provider absent from the file is refused
  by name at ask — never silently tiered.
- **triple** — provider/host/port/model, one per leg, recorded at ask; `engine.em.transition`
  rides beside it. provider/host/port are what the declaration SAID at ask; the two fields that
  come off the engine are `engine.ed.model` (+ `resolved_from`) and `engine.em.model`
  (`state.py`'s rule).
- **family / ctl / tier** — family decides which ctl (`$CTL/<family>-ctl`) the conductor shells
  for the engine verbs; tier is the ceiling the engine earns: **0** readable (key, served id,
  liveness), **1** restart-capable (`up`/`stop`/`restart`), **3** cache-aware (the cache decides
  the arms, R3). Tier 2 — the release door — is RETIRED (ST1): no declaration declares a door
  (`engines.md`).
- **verdicts (SU3)** — a port read answers `id` (spoke and named a model), `refused` (something
  IS there and our credential is not its credential), `unanswered` (nothing readable). Only
  `unanswered` may resolve a START; `refused` resolves no switch verb. The SU3 failure: folding
  refused + unanswered into one empty string. The one authority is `lib/port.py` — a call site
  says which verb it resolves and reads back a decision (the table lives in port.py's docstring).
- **identity / match** — is the served id the asked id: verbatim first, then the declared-row
  rule, then the family/quant signature (`port.py identity()`, answering `match=`/
  `match_strict=` — no call site restates the accept set; `models-json.md`).
- **busy / waiting / queued** — liveness: busy refuses ONLY the verbs that drop resident weights
  (`plan`/`restart`/`stop`) — on a leg, waiting/queued are a logged wait, slower not worse
  (ruling 19). `start` reads liveness and never waits on it (ruling 22, SU10): the exit rule is
  rude by contract.
- **GIVE UP / attempts_max** — the exit rule spends the bound declared on the request
  (`request.attempts_max`, `PIBAR_ATTEMPTS` 3) before it logs `GIVE UP` for good.
- **NOT MINE TO STOP** — an engine on neither leg: reported, never replaced — a refused key, or
  a hand-started engine the operator took the harm of starting.
- **READY_S** — `PIBAR_READY_S` (default 120 s): how long a leg may take to answer
  `/v1/models` with the recorded id.

## The codes, and where the live plan lives

- Work-item codes (**SU, PM, PB, ST, SC, R, T, M, K, C, P, L, HP, LM, RG, SL** …) name the
  session task that introduced a term or ruling; their full text lives in the commit that
  carries them and in the `results.tsv` rows legs stamp — git answers *when*, the commit answers
  *what*. The ones the docs lean on are defined at their entry or their doc: SU3, SU8, SU10,
  SU11, SU17, PM1.b, PM1.c, PM3.e, PB1, PB2, PB5, ST1, SC1, R3, R8, T5.
- **C8** — a row of pi-home's live plan (`~/.pi/agent/spikes/plan.md`, a row leaves when it
  closes — `why.md`) designing the unload return path; the words above marked NAMED, NOT BUILT
  are pinned for it.
