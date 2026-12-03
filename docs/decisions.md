<!-- budget: ≤ 140 lines / 12 KB — the trial's rulings and its measured costs, read whole by
     anyone changing how a leg is asked or ended. At 140 / 10.3 KB → ok: a new ruling or a new
     number pays in the same edit, and the number's home is `results.tsv`, not this file.
     Check: ~/.pi/scripts/doc-budget -->

# What the same-box trial decided, and what it cost

The trial ran as spike `P3` in pi-home (`agent/spikes/P3-same-box-d/`, deleted at its close);
this is where its rulings live now, and `docs/results.tsv` is where its numbers live — every row
there carries the command that produced it, so a number here is a claim you can re-take rather
than one you have to trust. Re-run before quoting.

**The shape in one paragraph.** SM runs on EM in one tmux window. A review needs a second model,
so pibar closes SM, stops EM, starts the same server on the delegate weights (ED), runs the leg
(SD) in that same window, stops it, brings EM back, and reopens SM in it — typed and Entered:
`pibar main` on the RESULT (forward) or the parent session resumed (return). One engine is
resident, so there is no warm path and no overlap; the mode is chosen per call (ruling 18).

## Rulings

1. **Build D** (full switch), as a trial, deliberately un-over-engineered. One
   role (reviewer), one repo, one direction.
2. **No second engine, ever, resident.** Ordering: stop → RAM actually free → load.
   The settle answers a value, not a verdict, so its answer is checked: below
   `PIBAR_RAM_FLOOR_GB` (default 48 GB; `0` disables) the swap aborts and EM is restored.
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
8. **The per-box home repos come before the trial.** The packages are out
   (`ext-delegation`, `ext-context`, `ext-scout`, `patchkit`, `skill-*`); `pi-home`
   is still one repo for two boxes, and branching it is a decision for both.
   See `docs/repo-split.md`.
9. **The one non-negotiable exit rule:** on *every* exit path — success, ED
   never ready, OOM, delegate death, deadline — EM is up again and a resume line
   is printed. A box left without an engine is the only unacceptable outcome.
10. **ED is the 27B, and both models are already on this box**: `models.local`
    maps QFN to strata's own shards (+mmproj), and the 27B Q6 with its DFlash2
    draft is in the HF cache. No download on either leg.
12. **Co-residency is out** — measured: `docs/schema-a-b.md`.
13. **The leg may name any declared provider.** Both legs share no name by default —
    `Splash` for EM on `:8100`, `OMLX` (or any other declared provider) for ED on its own
    socket — and the record carries each leg's triple (provider/host/port/model/transition).
    The control is the conductor logging the resolved `provider / id / port` every
    round — a model id cannot say which box served it.
14. **Panes are kept.** A leg's window is named for the leg (`pibar-<id>`), nothing kills one —
    not the deadline path — and the operator closes them; the RESULT landing ends the phase,
    which is the event #7 already names. The pane is where SD gets rewound and checked, and
    T10's best evidence came out of a pane killed mid-answer. How the SM window is driven is
    ruling 18.
15. **Don't stop the box for a diff you can read in the dark.** A leg costs the swap (32.7 s)
    plus the box dark for the whole leg (735 s), so under one screen — 50 changed lines — read
    it and stay up. It prices a SWAP, never a review: `AGENTS.md`'s threshold still decides
    whether a round happens, so a small diff that moves a secret is reviewed inline.

16. **A leg is a provider/port pair, not the word `Splash`.** EM and ED are each resolved
    from their declaration and the transition is derived from the pair — same socket →
    `restart` (verb-for-verb identical); another engine on this box → `stop` (EM stops, ED
    answers on its own triple, EM restarts on every exit path); another box → `none` (EM does
    not move). EM is taken from the session that asks — never a constant — pinned in the
    record, and every later verb reads the record, never the box. Three invariants keep the
    matrix from rotting: a provider declares capabilities (`key_cmd`, `host`/`port`,
    `can_restart`, `driven_by`, `identity`, `liveness`) — never an enumerated pair in code;
    the transition is recorded per request and the exit rule reads the record, never the box;
    a refusal names what is missing — the box or the verb pibar cannot drive — not the port.
    Two live legs, return and forward (r-2026-12-02-131129, r-2026-12-02-131812), both valid,
    with rows in `results.tsv`, are the proof.

17. **EM is the SM session's engine, never a constant — and the loop is provisioned from what the
    engine offers, never from an engine name.** The review loop takes EM from the session that
    launches it — provider/model from the session's own declaration, resolved like any leg
    triple, the port's answer at ask time, pinned in the record — so EM is EM per session and
    nothing anywhere names a weight. The ping-pong between sessions and models is engine-agnostic
    by the same ruling: an engine offers a tier — readable (0), restart-capable (1),
    cache-aware (3 — persistent-cache semantics; the cache decides the arms — return is refused without it, R3) — and the loop
    provisions from the tier, shelling
    the engine's own ctl (`splash-ctl`, `strata-ctl`, …), never a hardcoded verb. The three
    delegate ways — same-box restart, same-box forward-only (fresh SM on EM at the end), and
    m2-box true parallel (no EM verbs) — are presentations of this one loop over this one record,
    chosen per call. The full design: `docs/engines.md`; the task breakdown: `EM1` in pi-home's
    roadmap.

18. **One window — the comeback is automatic.** SM runs in one window; pibar closes it before
    SD starts (Ctrl-D — pibar cannot see pi's editor state, and guessing is the one move it
    must not make) and reopens it after EM is restored, typed AND Entered: the opening message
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

## What the trial proved, and what it did not

Proved, with rows in `docs/results.tsv`: the swap lands the box back on every exit path — success,
ED never ready, deadline, and a `kill -9` on the conductor with the guard finishing the job; a real
review round came back in 735 s with two findings that survived a second review; forward mode holds
on a 48.6:1 handoff (2 re-derivations, no compaction) and the cold child caught a defect in its own
brief; the leg's identity is the conductor's to name, not the probe's; and the resume bill is a
race whose one winnable behaviour is asking the engine for nothing during the lockout.

Not proved: that a **second model family** earns its keep — one arm ran on one diff, and the
comparison against the remote arm was never made on the same object. Also unproved by omission:
the live `run_phase` path is exercised by no test, only by the legs themselves.

## Measured (re-run the command before quoting any of these)

| | value | command |
|---|---|---|
| this box | 128 GB | `sysctl -n hw.memsize` |
| strata: dirty / clean-file | 23 GB / 76 GB | `footprint -p $(pgrep -x strata)` |
| strata QFN prefill | 1 263–1 347 tok/s | `grep 'read in' ~/.tools/strata/strata-<model>.log \| tail` |
| strata decode, now | 35.1 tok/s mean | `curl -H "Authorization: Bearer $(strata-ctl key --show 8080)" 127.0.0.1:8080/metrics` |
| strata start → serving | 21.7 s | same log: `engine started` vs `/metrics` `totals.since` |
| current build, both schemas: swap tax, prefill, reuse | A 40–49 s, B 48–65 s; 27B 985 tok/s @8k, 700 @32k | `results.tsv` (4 runs) |
| decode, both boxes | ~35–42 tok/s | same |
| prefix-cache reuse | a race across the swap, not a property of the box: SM came back `cached 0` at 184,087 tok (TTFT **108.6 s**) but 99.1% cached at 69,872 (0.6 s) and at 163,763 (1.1 s); the 24.5k probe hit disk at 0.1 s every time | `results.tsv` M4 rows; `--sc1-report` |
| full review, 8 files +51/−39, remote | ~1800 s | `NOTES.md`, webuicat row |
| full review, 2 files +192/−16, same box, 27B forward | leg 735 s + swap 32.7 s | `results.tsv` T6 rows |
| delta review, remote | ~2400 s | `delegates/NOTES.md` run-1 row |

**A return is not the 33 s the timing row shows.** The row is the engine's tax;
the session's own bill is whether the index still holds its states: 184k
re-prefilled, 69.9k came back in 0.6 s, 163.8k in 1.1 s. Fullness is not the
discriminator — the largest warm return beat the cold one — and the one
behaviour that measurably helped is asking the engine for nothing during the
lockout: block through it, do not poll.
