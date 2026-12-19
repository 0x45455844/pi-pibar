<!-- budget: ≤ 140 lines / 12 KB — the trial's rulings and its measured costs, read whole by
     anyone changing how a leg is asked or ended. At 140 / 11.0 KB → ok, AT CAP: the proved
     section evicted (its receipts live in results.tsv and the tests; the one behaviour fact is
     nominated in agent/doc-triage.md); a new ruling or a new number pays in the same edit.
     Check: ~/.pi/scripts/doc-budget -->

# What the same-box trial decided, and what it cost

`docs/results.tsv` is where this trial's numbers live — every row there carries the command
that produced it, so a number is a claim you can re-take rather than one you have to trust.
Re-run before quoting. A number in THIS file is a ruling's cost, not a measurement.

**The shape in one paragraph.** SM runs on EM in one tmux window. A review needs a second model,
so pibar closes SM, stops EM, starts the same server on the delegate weights (ED), runs the leg
(SD) in that same window, stops it, brings EM back, and reopens SM in it — typed and Entered:
`pibar main` on the RESULT (forward) or the parent session resumed (return). One engine is
resident, so there is no warm path and no overlap; the mode is chosen per call (ruling 18).

## Rulings

1. **Build D** (full switch), as a trial, deliberately un-over-engineered. One
   role (reviewer), one repo, one direction.
2. **No second engine, ever, resident** — co-residency measured out: `docs/schema-a-b.md`.
   Ordering: stop → RAM actually free → load. The settle answers a value, not a verdict, so its
   answer is checked: below `PIBAR_RAM_FLOOR_GB` (default 48 GB; `0` disables) the swap warns
   and proceeds (ruling 20); the exit rule restores EM on every path regardless.
3. **The mode is chosen per call, not by a dial.** Return resumes the parent,
   forward opens a fresh session from the handoff; dykzei pre-chooses, and
   **only the reviewer may go forward — every other role returns.** Detail and
   the cache numbers: `docs/return-vs-forward.md`.
4. **Go-forward is deliberate compaction.** The p4 kit's `SESSION_A…G.md` chain
   is already this system; the spike automates producing one.
5. **The model writes intent; the tool writes measurement** — a handoff typed by
   hand goes stale. Detail: `docs/handoff-protocol.md`.
6. **Supervisor: a detached one-shot** (a launchd plist, not `submit`), not a
   daemon, until the trial produces a failure a daemon would have caught. Never a
   child of pi, so a cancelled session cannot kill the swap mid-flight.
7. **SD is interactive, in tmux, watched** — not `pi -p`. The window is the UI,
   and closing it (or SD's own `finish` tool) is what ends the phase.
9. **The one non-negotiable exit rule:** on *every* exit path — success, ED
   never ready, OOM, delegate death, deadline — EM is up again and a resume line
   is printed. A box left without an engine is the only unacceptable outcome.
13. **The leg may name any declared provider.** Both legs share no name by default —
    `Splash` for EM on `:8100`, `OMLX` (or any other declared provider) for ED on its own
    socket — and the record carries each leg's triple (provider/host/port/model/transition).
    The control is the conductor logging the resolved `provider / id / port` every
    round — a model id cannot say which box served it.
14. **Panes are kept.** A leg's window is named for the leg (`pibar-<id>`), nothing kills one —
    not the deadline path — and the operator closes them; the RESULT landing ends the phase,
    which is the event #7 already names. The pane is where SD gets rewound and checked, and
    The best evidence came out of a pane killed mid-answer. How the SM window is driven is
    ruling 18.
15. **Don't stop the box for a diff you can read in the dark.** A leg costs the swap plus the
    box dark for the whole leg, so a diff you can hold on one screen: read it and stay up. It
    prices a SWAP, never a review: `AGENTS.md`'s threshold still decides whether a round
    happens, so a small diff that moves a secret is reviewed inline.

16. **A leg is a provider/port pair, not the word `Splash`.** EM and ED are each resolved from
    their declaration and the transition is derived from the pair — same socket → `restart`
    (verb-for-verb identical); another engine on this box → `stop`; another box → `none` (EM
    does not move). Three invariants keep the matrix from rotting: a provider DECLARES its
    capabilities (`docs/models-json.md`) — never an enumerated pair in code; the transition is
    recorded per request and every later verb reads the record, never the box; a refusal names
    what is missing — the box or the verb pibar cannot drive — not the port. Both transitions
    have live legs with rows in `results.tsv`.

17. **EM is the SM session's engine, never a constant, and the loop provisions from what the
    engine OFFERS, never from an engine name.** EM is provider/model from the launching session's
    own declaration, resolved like any leg triple and pinned in the record, so nothing anywhere
    names a weight. An engine offers a tier and the loop provisions from it, shelling the
    engine's own ctl — never a hardcoded verb, never an engine name. The three delegate ways are
    presentations of this one loop over this one record, chosen per call. Design: `docs/engines.md`.

18. **One window — the comeback is automatic.** SM runs in one window; pibar closes it before
    SD starts (the polite stop — pibar asks pi to exit itself, keystroke as fallback —
    pibar cannot see pi's editor state, and guessing is the one move it must not make) and reopens it after EM is restored, typed AND Entered: the opening message
    is the session's to triage, and a line typed without Enter is a decision left to a human.
    `return` types `pi --session <id> <msg>`, `forward` types `pibar main <msg>`. Multi-window
    was rejected: the return message can only land where SM is dead, and one window is where
    the deadness is verifiable. An unclosable SM is a refusal — no engine verb runs.
    **The window is addressed by id, never by name.** A window name is a label the window
    outgrows: automatic-rename names it after the command its pane runs, so it is `node` while
    pi is up and the shell's name once SM exits, and the name recorded at ask time then names
    nothing — `select-window` answers `can't find window` and the leg dies `no_window` without
    launching. The record keeps three handles: `parent.tmux` the name, for a human reading a
    log; `parent.tmux_id` the target of every keystroke; `parent.tmux_boot` the session epoch.

19. **`busy` refuses only the verbs that DROP the resident weights.** `plan`, `restart`, `stop`
    stand down while a session is mid-turn, because they drop it; on a leg `busy` is a logged
    wait and the leg proceeds, because `admission.waiting` and `scheduler.queued` count requests
    that WAIT — slower, not worse. The table lives with the answer in
    `lib/port.py`; tier 0 of `docs/engines.md` states the verdict contract; the cells are pinned
    by `tests/port.test.mjs` and the busy rows of `quirks` and `transition`.
20. **A gate on a measured limit warns; it does not stop.** Ruling 2's abort clause is replaced.
    The settle is still checked against the RAM floor — but a below-floor answer warns, is
    logged, and the swap proceeds. If the engine cannot load, `ED start failed` / `ED never
    ready` fires and ruling 9's exit rule restores EM: the engine's own wrapped error is the
    verdict, not a pre-flight number frozen from one measurement. Repeated runs are the
    measurement — each leg's settle and its warning land in the log, and the box's real limit
    is known by accumulation, never by a single gated number. *No second engine resident* and
    the exit rule stand untouched; what falls is the protection. The principle generalizes past
    the floor: a gate that guards a number the box can answer for itself is insecurity — let the
    engine speak, observe repeatedly, pin what the observation teaches. (dykzei.)
21. **Box facts are the box's, not the code's.** Code defaults are what every box shares; a
    box's own values — RAM floor, label prefix, socket, timeouts — live in
    `$PIBAR_HOME/tune.local`, optional, read at run time by every verb. Precedence is
    env > file > code default; the seam invites values and never refuses — a malformed line is
    reported and skipped, a missing file is silent. This box's floor is tuned to 64 (healthy
    settles ~105 GB reclaimable, `docs/results.tsv`), and a username is a box fact:
    `LABEL_PREFIX`'s default is generic, the box tunes its own. (dykzei.)
22. **The exit rule is rude by contract: `start` reads the liveness column and never waits on
    it.** The read happens — the log names who was mid-turn — but the decision stands down or
    waits nowhere: pibar does not cater for the concurrency ED gets into while SD runs, and the
    exit rule restores EM on EVERY exit path (ruling 9). A session mid-turn on the delegate
    weights at restore time is out of contract or an aim pibar was not asked to protect — the
    turn is dropped, and the line that says why names this ruling. A stranger still stands
    down, busy or not: the ruling is about the weights pibar loaded. (dykzei.)

23. **The ladder is warm-prefill survival; the chain is loop-scoped.** Tiers 3 / 2 / 1.3 / 1:
    warm prefill survives a process restart / weights unload-reload / unload-by-idle with
    smart timing / nothing — cold prefill. Above tier 1 the loop reuses ONE SD session (round 1
    cold, rounds n>1 resumed onto the accumulated context); a finished loop releases the chain
    and the next loop mints a fresh session. Ladder and gate: `engines.md`; words: `glossary.md`. (dykzei.)

24. **`--standalone`: a headless leg with no SM.** ONE leg answers the RESULT contract (the
    profile declares its shape): the box must be IDLE — a resident engine on the leg's
    socket or the box's is a refusal, not a swap partner (the global RAM rule) — so pibar
    loads the engine the call names and stops it on every exit path (exit rule, lease and
    guard carry it); the caller reads the RESULT file. The leg runs WITHOUT an SM tmux
    window — an explicit exception to ruling 18 (the review leg's window) and, for the
    one-shot, to ruling 7 ("SD is interactive, in tmux, watched — not `pi -p`"); its log
    (`result/<id>.sd.log`) is ruling 14's watchable pane, headless. `finish` stays (delivery
    + shape-check, `--extension` + the `--tools` allowlist); role shims are role-declared in
    `sd.json`; `--no-extensions --no-skills --no-mcp` stays. (dykzei.)
25. **The standalone leg is a `pi -p` one-shot; a failed run is remediable.** The conductor
    spawns `pi -p` as a child, bounded by the request's deadline — the deadline kills the
    child (TERM then KILL): headless, no window stands for an operator. `done` is earned by
    a box that ends idle AND a RESULT that answered the contract; a leg without one is
    `failed`, the engine stopped either way, and RE-ASKING is the remedy — the failed request
    is terminal and never blocks the next ask (dykzei: a caller like webuicat retries).
