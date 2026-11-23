<!-- budget: ≤ 120 lines / 8 KB — read whole by anyone working on the conductor.
     At 120 / 7.2 KB → ok, AT the line cap: the next line evicts in the same edit — a number
     into a test that asserts it, a fact into the doc that uses it, proof into the commit message.
     Check: ~/.pi/scripts/doc-budget -->

# pibar — the same-box conductor

One box, one resident engine, ping-pong (spike P3, schema B). The main session
(SM) runs on **EM**, the main leg; a review needs the 27B, so pibar stops EM,
starts the same server on the delegate weights (**ED**), runs the delegate leg,
stops it, brings EM back, and prints the line that resumes SM. Two engines do
not fit on 128 GB, so there is no warm path and no overlap.

**Both legs are provider `Splash` on `:8100`** — one server, weights swapped, one
provider name. A model id cannot say which box served a round (a local 27B and
the remote `Splash2` 27B share the string), so the conductor logs the resolved
`provider / model id / port / pid` on every round: that line is the control that
says a run was local.

## The exit rule is the product

On **every** exit path — success, EM stop failed, ED never ready, ED served the wrong
weights, the dummy turn failed, the deadline, `kill -9` — EM is up again and a resume
line is printed. A box left with no engine is the only unacceptable outcome, and the
one you would otherwise discover as a locked-out terminal.

Two processes make that true, because no trap catches `SIGKILL`:

| | |
|---|---|
| `pibar run <id>` | advances the phase machine under a lease it renews before every engine verb and every poll |
| `pibar guard <id>` | the exit rule if `run`'s pid is gone; on an expired lease with a **live** pid it waits the grace the conductor declared |

The lease arbitrates in both directions, and the guard decides from **one snapshot per
poll**: a dead pid is taken over at once, a live one only after the grace the conductor
declares in `lease.unattended_max_s` (`PIBAR_WEDGE_S`, 180 s ~ 7x the slowest measured
Ready of 7-25 s) — and only if the launcher says the port is not `loading`, because a
load in progress is not a wedge and the deadline bounds that instead. The invariant is
**no lease => terminal**: the exit rule commits its phase before releasing, and a lost
lease stops a conductor mid-swap rather than letting it fight the guard for the engine.

Three measured facts about `launchctl submit` on this box (macOS 27.2) set the shape:
a killed one-shot is **not** respawned (the label lingered at status `-9`, no new pid);
`launchctl remove` **kills** a running job, so no job removes its own label (`run`
takes the guard's, `guard` takes run's, `doctor --clean` prunes the rest); and a
submitted job starts with `PATH=/usr/bin:/bin:/usr/sbin:/sbin` and **none** of the
submitting session's environment — so paths are absolute and the state file, not the
air, carries the request.

## Commands

| | |
|---|---|
| `pibar ask [--dry-run] [--role R] [--repo DIR] [--task FILE] [--deadline S]` | pre-flight, then write state and submit both one-shots. `--dry-run` prints the plan and the acceptance lines and touches no engine |
| `pibar run <id>` / `pibar guard <id>` | the one-shots launchd runs; also runnable by hand |
| `pibar status` | latest request, its phase and lease, and what is resident now |
| `pibar doctor [--fix] [--clean]` | find stalled state (phase non-terminal), reconcile it, prune dead labels |
| `pibar restore` | the exit rule, by hand, now |
| `pibar main [--session ID]` | the escape hatch: `splash-up`, the command you would type yourself |

Pre-flight refuses **before** stopping anything: a swap already in flight or left
stalled (`ask` exits 7 and points at `doctor`; `state.py lease` also refuses to steal a
live lease), no engine on the port, EM not on the main leg, the engine not idle
(`/status`: `active_requests`, `admission.waiting`, `scheduler.queued`), not exactly one
live `pi` session, or a second engine on `:8080`/`:8000`. The session probe is `ps -axo
pid=,args= | awk '$2=="pi"'` — `pgrep -x pi` finds nothing here, the title carries a
trailing space, so the gate the spike notes documented would pass with ten running.

## Seams

`PIBAR_HOME` (state+log root), `PIBAR_CTL` (dir holding `*-ctl`, **prepended to PATH**
— how the suite shadows `ps`, `tmux`, `lsof`, `vm_stat`), `PIBAR_PROVIDER` `_PORT`
`_HOST` `_EM_MODEL` `_ED_MODEL` `_OTHER_PORTS` `_DEADLINE_S` `_LEASE_S` `_POLL_S`
`_SETTLE_MAX` `_READY_S` `_TURN_S` `_WEDGE_S` `_STARTUP_S` `_GRACE_S` `_LABEL_PREFIX`,
and `PIBAR_SUBMIT=launchctl|none` (`none` prints the job command and submits nothing —
what `--dry-run` and the suite use).

State and log live in `$PIBAR_HOME`, default `~/Library/Application Support/pibar`,
**outside the working tree**: `git clean -fdx` deletes ignored files, and a clean
during a swap would erase the only record that the box is standing with no engine.

## Gates

`npm test` — 11 cases, fake engines only, nothing opens a port except an
in-process server the suite owns. It pins: the dry run touches no engine verb and
leaves no state; the happy path walks `em_stopped → ed_loading → ed_ready →
running → ed_stopped → em_starting → done` with both acceptance lines and the
timings; **`kill -9` on the conductor mid-swap** (frozen inside `splash-ctl up`,
the moment the box has no engine) ends with EM on the main leg, `guard: takeover
— conductor pid N is gone`, and the resume line; a leg that never starts says
`EM IS DOWN` out loud and still prints the resume line; ED coming up on the main
leg weights aborts instead of reviewing on EM; restoring a box left on the
delegate weights uses `restart`, because `up` no-ops on a ready server; the
sampling knobs a stray shell left behind (`TEMPERATURE TOP_P TOP_K MIN_P SEED CTX
MAX_CONTEXT …`) never reach the server, while `MODEL` always does; the resume line is
*typed* into a window that is a shell again and only *shown* to one that still holds a
running session, and falls back to `pi --continue` rather than an empty id; a second
`ask` is refused while one is in flight; a conductor whose lease is taken mid-swap
stops without touching the engine and does not get to record itself as `done`; a live
conductor with an expired lease gets the grace before the takeover; and the dummy turn
waits out a 2 s page-in (`slow_turn`) instead of aborting a healthy swap on a 10 s
HTTP default.

The two live gates stop the engine a session is sitting on, so **dykzei runs them
between SM runs**, from a plain terminal, and the log path goes in the commit message:

```sh
pibar ask --repo ~/.tools/webuicat          # L1: the swap for real; SM dies, EM comes back
tail -f ~/Library/Application\ Support/pibar/log/r-*.log
# L2: same, then mid-swap from a second terminal:
pkill -9 -f 'pibar run r-'                  # the guard must finish the job
pibar doctor                                # what a lost conductor left behind
```

## Not here yet

SD's tmux window and the `RESULT` fork (`finish` tool) are T3, the handoff writer T4,
so `run` ends the delegate leg with the dummy turn and a real review round is T6.
Nothing here is declared in `agent/settings.json`: it ships no extension, and the M2
box stays clean by never cloning the repo rather than by a declaration it does not make.
