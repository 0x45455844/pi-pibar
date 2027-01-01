<!-- budget: ≤ 225 lines / 17 KB — the vocabulary home: read whole by anyone naming, renaming,
     or defining a pibar term. Cap = content + ~12%. At 222 / 16.9 KB
     → ok. Check: ~/.pi/scripts/doc-budget -->

# Glossary — pibar's words, named once

One home per term. This file owns the NAME; the behaviour a name carries is owned by the ruling
or the doc it points to. Where a doc's prose gives a word a second sense, the sense here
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
- **role** — the SD's policy (tools, prompt, thinking, extensions, deadlineMs), read from
  this repo's `profiles/sd.json` — the conductor's own policy, never the box's config. The
  one role shipped is `reviewer`.
- **main leg** — what EM serves: the box's port answering the session's own provider.
  **delegate leg** — what ED serves. `port.py --for main-leg` asks the first question with no
  verb behind it.

## The cycle

- **ping-pong** — the whole cycle in one window: SM closed, leg run on ED, EM restored, SM
  reopened. **swap** — the engine half of it: EM out → settle → ED in → leg → ED out → EM back.
- **leg** — one delegate run: a provider/port pair plus the work SD does (ruling 16 — a leg is
  never "the word Splash"). **quiet leg** — ED already up at booking: zero verbs against ED.
  **cold-start leg** — ED dead at booking: the contract below. A **live leg** ran for real: it
  has a row in `results.tsv`. **standalone leg** — ruling 24's fourth call shape: ONE headless
  leg, no SM, no swap — the caller reads the RESULT.
- **request** — what `ask` books: the record (id `r-…`) with both legs' triples, the mode, the
  deadline, the measures. `run`/`guard`/`doctor`/`restore` act on one request by id.
- **phase machine** — `lib/state.py` PHASES: idle → requested → em_stopped → ed_loading →
  ed_ready → running → ed_stopped → em_starting → done/failed/abandoned. The terminal three are
  earned only by the exit rule (`PHASE_WRITER`).
- **recovery clause** — a leg without a RESULT that answered the contract is `failed` on the
  record, the engine stopped either way, and the remedy is re-asking: a fresh ask the failed
  request never blocks (ruling 25, `decisions.md`). The leg's job WAS the answer — a clean
  engine stop over no RESULT, or one `finish` refused, is a failure the caller retries.
- **box** — this box (the one pibar conducts on) vs another box; `PIBAR_LOCAL_HOSTS` is the seam
  that says which host names are this box. **M2** — the other box (pi-home's `m2` branch);
  this box declares no provider for it.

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
- **unload** — NAMED, NOT BUILT: the different-local-engine row's alternative to `stop`.
  EM's weights are released over HTTP while the engine process lives — a **polite resident**
  beside the ED, holding no RAM. The release path was retired once before: the held release
  died before SM's next request restored the weights (`transition.md`); survival under ED
  load is unmeasured — the build owes the measurement, not this page an argument.
- **reload** — NAMED, NOT BUILT: the row's alternative to `start`, with no verb to issue.
  The engine restores weights on the next request; `GET /status` shows **released**, then
  **restoring** — observation words for `pibar status` and the log, not gates anyone waits on
  blind. The exit rule PROBES — bounded read-only observation of `/status` —
  never waits passively: restore is request-triggered, the trigger pibar controls is the resume
  line it types itself (ruling 18), and the resume line goes first while the proof follows.
- **fallback ladder** — NAMED, NOT BUILT: if the engine answers **409/pending** (cannot
  release now), the unload row falls back to `stop`, keeping the one-engine-loaded invariant.
- **cold-start contract** — a `stop` leg whose record names `engine.ed.contract=cold-start`
  and whose ED reads `unanswered` at run: pibar stops EM, settles RAM, starts ED through its
  family's ctl, waits READY_S for the recorded id, runs the leg, stops ED before EM returns — on
  the happy path AND in the exit rule (`transition.md`, `engines.md`).
- **one-engine-loaded** — the invariant the contract serves: the box keeps exactly one engine's
  weights resident; two do not fit (ruling 2).
- **drain wait** — the engine stands idle before EM's stop verb: SM is dead,
  nothing has moved, and the engine's own background writer finishes the last turns' restore
  points before the stop's SIGINT has to write them. It is a token idle gap, default 3 s
  (0 off, malformed waits nothing), at both EM-stop seams; an earlier doubling ladder is
  retired — the cold class it chased was the resume's message form, not the engine's cache
  (`return` below). Mechanism: `drain_wait()` and the knob block.

## The resume and weight states

- **return** — the ONE resume: the parent session resumed on its cache. The resume is BARE
  (`pi --session <id>`): a message riding the line renders history unlike the birth process's
  live streaming — the cold class — so the message rides `state/return/msg.<sid>` and
  `extensions/pibar-return.js` injects it ~3 s after the resumed session starts (busy →
  `followUp`); the sid-less `--continue` keeps the message form. An EM declaring no cache
  that survives the swap (not tier 3) makes the return COLD — named at the ask (a name, not
  a gate, ruling 20), verdicted by the warm-return gate below.
- **warm** — the engine holds what the next request needs: weights resident (ED is warm while
  the leg runs) or prefix cache resident. **cold** — its verdicts: cold load (weights read from
  disk into RAM), a cold return (cached < threshold), the cold-start contract above, a cold
  reader (a session that cannot re-derive context — `handoff-protocol.md`).
- **warm-return gate** — `lib/session.py warm-return --min-cached N`: exit 0 when the first
  request after the last return came back with cached ≥ N (verdict warm/cold). A gate as a
  number, not a story. The chain's sibling is **chain-warm**: the same verdict on the first
  request after the injected brief — the round boundary's warmth, as a number.
- **chaining** — a leg that RESUMES the SD session a prior leg stamped (`--sd-session ID`)
  instead of launching a fresh one, so the ED warm-prefills across the round boundary. A
  **chained leg**'s line is the **return** entry's bare resume — the brief rides
  `state/return/msg.<sid>` for pibar-return.js to inject. An above-tier-1 privilege,
  loop-scoped: one session per loop — round 1 mints it cold, rounds n>1 resume it onto the
  accumulated context, a finished loop releases the chain — and the **chain guard** answers at
  the keyboard — record, role, engine pair, session file, declared surface — refusing a chain
  whose facts disagree with the call. A chained ask never degrades to a fresh leg; the chain's
  warmth verdict is **chain-warm**, the warm-return gate's sibling.
- **restore** — three senses, each named where it appears: (1) unqualified, the EXIT RULE's EM
  restoration (`pibar restore`, `restore_em*`); (2) weights restore — the engine restoring
  weights on the next request after a release, always written "restore on request"; (3)
  **restore points** — pi session state a resumed parent takes back (`return.md`),
  never shortened.
- **release** — also three: (1) lease release — `state.py`'s holder gives up the lease
  (`released_by` is a liveness field); the bare word's home. (2) weights release — the old
  release door, retired; releasing weights now means the `unload` row above, always phrased so.
  (3) the RAM hand-back after a stop is a **settle**, never a release.
- **hold / unhold** — `pibar hold "why"`: every engine verb refuses (including `ask --dry-run`)
  until `pibar unhold`. The pen refuses too: its gate runs the repo's own commands, and
  held means pibar runs nothing of yours. Not to be confused with a **held tmux mode** —
  a key table that swallows Ctrl-D.
- **polite stop** — SM's close as a request to pi, not a keystroke at it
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
  (`tests/conductor-prune--label-keeps.test.mjs`).
- **record** — the request's state file under `$PIBAR_HOME/state/`: what the machine knows,
  written by named writers only. **base record** — written once by `ask`, never passes
  `check_write`. **WRITERS / one writer per byte** — `state.py`'s table of who writes
  what; a field needing a second owner is a design change made in the table, not at 2 a.m.
  Derived fields (pids, history, phase, lease) have no owner.
- **handoff** — the message bus between the sessions: one file, sections §0–§7, the only
  artifact that must survive the box being emptied (`handoff-protocol.md`). **brief** — the
  `--task` FILE (§1/§2/§3/§5/§6) that `ask` composes; **RESOLVED handoff** — the composed file
  the leg actually reads; **receipt** — the handoff's own metadata record (where, bytes, lint
  answer, newest stamp), a record of its own, never a field on the request. **pen** —
  `handoff_write`: the one writer of the handoff — it composes, runs the repo's gate,
  stamps the receipt; `ask --dry-run` is the pen at a dry name.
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
  (ruling 20) — a gate on a measured limit never stops the swap.
- **cache headroom** — the splash cache root's used/quota, read from `<family>-ctl
  hygiene` at ask-time and at the run seam before the first verb. The danger is the
  **mid-leg boot**: SM's namespace is unheld while ED runs, and quota enforcement deletes
  only unheld directories (splash-tel `cache.md` § one quota). At or over
  `PIBAR_CACHE_WARN_PCT` (default 90; `0` disables) the log names the likely eviction and
  the reclaim command (`hygiene --delete <hash>`; free DEAD/CANDIDATE siblings first, keep
  SM's own namespace warm) — a NAME, not a gate, like the RAM floor. Fires on `restart`
  and on `stop` with a splash-family ED (the root is per-install, not per-port); silent on
  `none` and on non-splash EDs, because no splash boot runs mid-leg to enforce the quota.
- **seam** — the env/file boundary where a box or a test suite injects values: `PIBAR_*` env
  (the header of `bin/pibar`), `$PIBAR_HOME/tune.local` (env > file > code default; the
  seam invites, never refuses), `PIBAR_CTL` (prepended to PATH — how the suite shadows
  ps/tmux/lsof at once), `PIBAR_LOCAL_HOSTS`.
- **declaration** — `models.json` (the provider's triple, editable by pi) + `engines.json`
  (family + tier — the capabilities file) beside it, read by the same rule. A provider
  absent from the file is refused by name at ask — never silently tiered.
- **triple** — provider/host/port/model, one per leg, recorded at ask; `engine.em.transition`
  rides beside it. provider/host/port are what the declaration SAID at ask; the two fields that
  come off the engine are `engine.ed.model` (+ `resolved_from`) and `engine.em.model`
  (`state.py`'s rule).
- **family / ctl / tier** — family decides which ctl (`$CTL/<family>-ctl`) the conductor shells
  for the engine verbs; tier is what warm prefill survives: **0** readable (key, served id,
  liveness), **1** cold prefill (`up`/`stop`/`restart`), **1.3** survives unload-by-idle with
  smart timing, **2** survives weights unload/reload, **3** survives a process restart (the
  cache makes the return warm). Validation accepts the whole ladder (`engines.md`).
- **verdicts** — a port read answers `id` (spoke and named a model), `refused` (something
  IS there and our credential is not its credential), `unanswered` (nothing readable). Only
  `unanswered` may resolve a START; `refused` resolves no switch verb. The failure it guards
  against: folding refused + unanswered into one empty string. The one authority is `lib/port.py`
  — a call site
  says which verb it resolves and reads back a decision (the table lives in port.py's docstring).
- **identity / match** — is the served id the asked id: verbatim first, then the declared-row
  rule, then the family/quant signature (`port.py identity()`, answering `match=`/
  `match_strict=` — no call site restates the accept set; `models-json.md`).
- **busy / waiting / queued** — liveness: busy refuses ONLY the verbs that drop resident weights
  (`plan`/`restart`/`stop`) — on a leg, waiting/queued are a logged wait, slower not worse
  (ruling 19). `start` reads liveness and never waits on it (ruling 22): the exit rule is
  rude by contract.
- **GIVE UP / attempts_max** — the exit rule spends the bound declared on the request
  (`request.attempts_max`, `PIBAR_ATTEMPTS` 3) before it logs `GIVE UP` for good.
- **NOT MINE TO STOP** — an engine on neither leg: reported, never replaced — a refused key, or
  a hand-started engine the operator took the harm of starting.
- **READY_S** — `PIBAR_READY_S` (default 120 s): how long a leg may take to answer
  `/v1/models` with the recorded id.
