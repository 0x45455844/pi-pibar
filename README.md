<!-- budget: ≤ 120 lines / 8 KB — read whole by anyone working on the conductor.
     At 120 / 7.4 KB → ok, AT the line cap: the Gates coverage list went to the case names
     it described. Next eviction: the launchd facts move to notes/, proof to the commit.
     Check: ~/.pi/scripts/doc-budget -->

# pibar — the same-box conductor

One box, one resident engine, ping-pong (spike P3, schema B). The main session
(SM) runs on **EM**, the main leg; a review needs the 27B, so pibar stops EM,
starts the same server on the delegate weights (**ED**), runs the delegate leg,
stops it, brings EM back, and prints the line that resumes SM. Two engines do
not fit on 128 GB, so there is no warm path and no overlap.

**Both legs are provider `Splash` on `:8100`** — one server, weights swapped. A
model id cannot say which box served a round (a local 27B and the remote `Splash2`
27B share the string), so every round logs the resolved `provider / model id /
port / pid`: that line is the control that says a run was local.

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
poll**: a dead pid is taken over at once, a live one only after the grace declared in
`lease.unattended_max_s` (`PIBAR_WEDGE_S`, 180 s ~ 7x the slowest measured Ready of 7-25
s), and only if the launcher says the port is not `loading` — a load is not a wedge, and
the deadline bounds that. The invariant is
**no lease => terminal**: the exit rule commits its phase before releasing, and a lost
lease stops a conductor mid-swap rather than letting it fight the guard for the engine.

Four measured facts about launchd on this box (macOS 27.2) set the shape. A `submit` job
that **exits 0 is relaunched** on the ~10 s throttle (4 runs in 35 s) — and both one-shots
exit 0 on purpose, so `submit` respawned a finished `run`, whose first verb stops EM, and a
standing-down guard, forever: the first live test needed a **box reboot**. Jobs are
therefore bootstrapped plists, `RunAtLoad` with **no `KeepAlive`** (1 run in 35 s, then
`not running` until `bootout`). A *killed* one-shot is **not** respawned, which is why the
guard exists. `bootout` **kills** a running job, so no job removes its own label. And a job
gets `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, so `ask` records the shell PATH into the plist:
`splash-ctl` finds the engine with `command -v splash`, and the first swap stopped EM and
then could not start anything.

Nothing here may outlast its welcome, so the human keeps the switches: **`pibar hold
"why"`** makes every verb refuse (a dry run still works — it touches nothing), **`pibar
stop-jobs`** boots out every job without touching an engine, and the exit rule spends a
**bound declared on the request** (`request.attempts_max`, `PIBAR_ATTEMPTS` 3) before it
logs `GIVE UP` and stops touching the engine for good. An engine on neither leg is
`NOT MINE TO STOP`, reported rather than replaced.

## Commands

| | |
|---|---|
| `pibar ask [--dry-run] [--role R] [--repo DIR] [--task FILE] [--deadline S]` | pre-flight, then write state and bootstrap both one-shots. `--dry-run` prints the plan and the acceptance lines and touches no engine |
| `pibar run <id>` / `pibar guard <id>` | the one-shots launchd runs; also runnable by hand. Either refuses a request that already reads `done`/`failed`/`abandoned` |
| `pibar status` / `pibar doctor [--fix] [--clean]` | the latest request and what is resident now; find stalled state, reconcile it, prune dead labels, list live jobs |
| `pibar restore` / `pibar main [--print] [PI FLAGS]` | the exit rule by hand; or the session start, with provider and the resolved model named by pibar itself — never through an engine launcher |
| `pibar hold "why"` / `unhold` / `stop-jobs` | the operator's switches, above |

Pre-flight refuses **before** stopping anything: a swap already in flight or left stalled
(`ask` exits 7 and points at `doctor`; `state.py lease` also refuses to steal a live
lease), **no engine binary on the PATH the job gets**, no engine on the port, EM not on
the main leg, the engine not idle (`/status`: `active_requests`, `admission.waiting`,
`scheduler.queued`), not exactly one live `pi` session, or a second engine on
`:8080`/`:8000`. The session probe is `ps -axo pid=,args= | awk '$2=="pi"'` — `pgrep -x pi`
finds nothing here, the title carries a trailing space.

## Seams

`PIBAR_HOME` (state+log root), `PIBAR_CTL` (dir holding `*-ctl`, **prepended to PATH**
— how the suite shadows `ps`, `tmux`, `lsof`, `vm_stat`), `PIBAR_PROVIDER` `_PORT`
`_HOST` `_EM_MODEL` `_ED_MODEL` `_OTHER_PORTS` `_DEADLINE_S` `_LEASE_S` `_POLL_S`
`_SETTLE_MAX` `_READY_S` `_TURN_S` `_WEDGE_S` `_STARTUP_S` `_GRACE_S` `_ATTEMPTS`
`_PATH` `_LABEL_PREFIX` `_PI` (the client `main` execs), and `PIBAR_SUBMIT=launchctl|plist|none` (`plist` writes the job
spec and bootstraps nothing; `none` submits nothing — what `--dry-run` uses).

State and log live in `$PIBAR_HOME`, default `~/Library/Application Support/pibar`,
**outside the working tree**: `git clean -fdx` deletes ignored files, and a clean
during a swap would erase the only record that the box is standing with no engine.

## Gates

`npm test` — fake engines only; nothing opens a port but an in-process server the suite
owns, and **the case names are the list** of what it pins. Two carry a ruling worth
repeating here: the happy path walks every phase with both acceptance lines and the
timings; and **`kill -9` mid-swap** — the moment the box has no engine — ends with EM on
the main leg, `guard: takeover — conductor pid N is gone`, and the resume line.

The incident pins, each one a defect from the first live test: `ask` refuses when the
engine binary is not on the job's PATH, **before** anything stops; the job spec is
`RunAtLoad` with no `KeepAlive` and carries that PATH; a duplicate `run` on a terminal
request issues no verb; `hold` makes every verb refuse and touch nothing; past the bound
pibar logs `GIVE UP` and issues no further verb; and a third model on the port is
`NOT MINE TO STOP`.

The two live gates stop the engine a session is sitting on, so **dykzei runs them between
SM runs**, from a plain terminal, and the log path goes in the commit message:

```sh
pibar ask --repo ~/.tools/webuicat          # L1: the swap for real; SM dies, EM comes back
tail -f ~/Library/Application\ Support/pibar/log/r-*.log
# L2: same, then mid-swap from a second terminal:
pkill -9 -f 'pibar run r-'                  # the guard must finish the job
pibar doctor                                # what a lost conductor left behind
```

## Not here yet

SD's tmux window and the `RESULT` fork are T3, the handoff writer T4, the first real
review round T6. Nothing is declared in `agent/settings.json`: no extension ships here, and
the M2 box stays clean by never cloning the repo.
