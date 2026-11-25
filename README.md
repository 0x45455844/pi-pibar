<!-- budget: ≤ 120 lines / 8 KB — read whole by anyone working on the conductor.
     At 117 / 7.5 KB → ok: PB5's one-writer-per-byte paragraph went in; the hand-typed L1/L2
     sequence and the T-number ids went out (the runner names itself, the roadmap holds the
     ids). Check: ~/.pi/scripts/doc-budget -->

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

A **terminal phase is not an idle one**, and the phase is not the whole truth: every process
under a label stamps its pid and `pids` reads them back off the append-only fact logs — a
second guard overwrites the scalar, and a prune reading only scalars boots out the surviving
observer with the engine it just restored.

**One writer per byte** (PB5), so nothing locks: the record is a base written once, facts as
per-writer append-only logs, and a lease claimed by atomic create and handed over by a voted
rename. `set` names its writer and a field it does not own is refused — a shared mutable
field cannot be added quietly, which is the bug class PB3 was.

Four measured facts about launchd (macOS 27.2) set the shape, and Gates names the case for
each: a `submit` job that **exits 0 is relaunched** — both one-shots exit 0 on purpose, so
the first live test respawned a finished `run` until a **box reboot**; a *killed* one-shot
is **not** respawned, which is why the guard exists; `bootout` **kills** a running job, so
no job removes its own label; and a job gets a stub PATH, so `ask` records the shell PATH
into the plist for `command -v splash`.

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

The incident pins are case names, one per defect from a live test: `ask` refuses on a
missing engine binary **before** anything stops; a duplicate `run` issues no verb; `hold`
refuses everything; past the bound, `GIVE UP`; a third model on the port is `NOT MINE TO STOP`.

The two live gates stop the engine a session is sitting on, so **dykzei runs them between SM
runs**, from a terminal that is not SM's pane, and the log path goes in the commit message:
`tests/live/pibar-l1l2.sh` (`--check` read-only, `--dry` the plan, `--only L1|L2`; L2 fires
the `kill -9` itself, `--selftest` rehearses that trigger with no engine, `--try-main` opens
a real session on EM to prove the resume line).

## Not here yet

Nothing is declared in `agent/settings.json`: no extension ships here, and the M2 box stays
clean by never cloning the repo. The rest of the queue is ids in the pi-home roadmap.
