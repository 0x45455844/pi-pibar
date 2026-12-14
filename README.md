<!-- budget: ≤ 120 lines / 8 KB — read whole by anyone working on the conductor.
     At 119 / 7.1 KB → ok, one line of headroom: a new fact here is still an eviction,
     not a wrap, and the verb-doc ruling came in as a clause in § Commands, so a new verb
     costs a `bin/pibar` header line and no line here. Check: ~/.pi/scripts/doc-budget -->

# pibar — the same-box conductor

One box, one resident engine, ping-pong (schema B). The main session
(SM) runs on **EM**, the main leg; a review needs the 27B, so pibar closes SM,
stops EM, starts the same server on the delegate weights (**ED**), runs the leg
(**SD**) in SM's window, brings EM back, and reopens SM on the RESULT — a fresh
session (forward) or the parent resumed (return), the opening message typed and
Entered. Two engines do not fit on 128 GB: no warm path, no overlap. Rulings and
measured costs: `docs/decisions.md`; every number's command: `docs/results.tsv`.

**A leg is a provider/port pair, not the word `Splash`** (ruling 16; the family comes from
`engines.json`). A model id cannot say which box served a round, so every round logs
`provider / model id / port / pid`, and the profile's `model` field is read for NOTHING.

## The exit rule is the product

On **every** exit path — success, EM stop failed, ED never ready, ED served the wrong
weights, the leg never started, the leg's deadline, `kill -9` — EM is up again and SM is
reopened. A box left with no engine is the only unacceptable outcome.

Two processes make that true, because no trap catches `SIGKILL`:

| | |
|---|---|
| `pibar run <id>` | advances the phase machine under a lease it renews before every engine verb and every poll |
| `pibar guard <id>` | the exit rule if `run`'s pid is gone; on an expired lease with a **live** pid it waits the grace the conductor declared |

The lease arbitrates in both directions and the guard decides from **one snapshot per
poll**: a dead pid is taken over at once, a live one only after the grace in
`lease.unattended_max_s` (`PIBAR_WEDGE_S`), and only if the launcher says the port is not
`loading` — **a load is not a wedge**. The invariant is
**no lease => terminal**: the exit rule commits its phase before releasing, and a lost
lease stops a conductor mid-swap rather than letting it fight the guard.

**One writer per byte** and **a terminal phase is not an idle one** are the two
invariants of the record: `state.py`'s docstring and `job_prune` say what each forbids,
where it is enforced, and the defect class that put it there.

The human keeps the switches: **`pibar hold "why"`** makes every engine verb refuse (`ask
--dry-run` too: it runs the gate — and so does the pen's writer, which runs the repo's
gate; the linter, which runs none of yours, still answers), and **`pibar stop-jobs`** boots
out every job, and the
exit rule spends a **bound declared on the request** (`request.attempts_max`,
`PIBAR_ATTEMPTS` 3) before it logs `GIVE UP` for good. An engine on neither leg is
`NOT MINE TO STOP`, reported rather than replaced.

## The delegate leg

SD runs in **SM's own tmux window** — one window, SM closed first (ruling 18) — driven with
`send-keys`, not a child of `run`, not `pi -p`, not a `new-window`. The pane's process is the
shell with pi as its child, so the window survives pi exiting and the conductor still drives
it; `pipe-pane` logs it, and every call addresses it by **id**. Its argv is built from the role's
`profiles/sd.json`, in this repo — tools, extensions, thinking, prompt — plus
`--no-extensions --no-skills --no-mcp` and the `finish` tool, which `--tools` needs named
because it is an allowlist. `extensions/pibar-finish.js` loads by `--extension`, never by
`settings.json`.

`finish` ends the leg and is where the RESULT's **shape** is argued: it runs
`lib/result.py`, refuses a verdict-less RESULT in front of the delegate while ED is warm,
renames the file into place, and shuts the session down. `run` asks the **same** program at
the boundary — a file a hand typed never passed through the tool — and then forks:

| the leg ended | RESULT | SM comes back as |
|---|---|---|
| finished | valid, and the request asked `--mode forward` | a NEW session: `pibar main "Read the delegate RESULT …"` |
| finished | valid, mode `return` | the parent: `pi --session <id>` |
| exited / never started / no window | none or invalid | the parent, with the reason in the record |
| deadline | whatever | warned in-pane, the **window left standing** for the operator (ruling 14), then the exit rule |

Only the reviewer may ask `forward`; every other role returns to the parent, the session
that knows what it asked for. The leg's budget is `request.deadline_s` — the profile's
`deadlineMs` unless the call overrides it — and the guard's backstop is that number plus
its grace, so a guard cannot overtake a leg still inside its own deadline. SD writes the
FILE, `run` writes the RECORD: `result.*` is `run`'s, and a fourth writer stamping its own
verdict reopens the one-writer-per-byte invariant.

## Commands

**`pibar help` is the command list** — the verbs, the escape hatches, and the seam
defaults, printed from the header of `bin/pibar` so the two cannot disagree. **A new verb
costs a header line there, not a line here.** What it cannot say: `run` and `guard` both
refuse a request that already reads `done`/`failed`/`abandoned`, and `main [--print]`
names provider and resolved model itself rather than going through an engine launcher.

Pre-flight refuses **before** stopping anything: a stalled swap (exit 7, `doctor`
reconciles), a missing binary / profile / prompt / `finish` extension (exit 8), a busy or
foreign port, `--mode forward` on a role that may not go forward (exit 2). The full list
is `bin/pibar`'s header, which is where a new refusal gets written.

## Seams

The full list is the header of `bin/pibar`, and `pibar help` prints the defaults. The two
that change what a test can prove: `PIBAR_CTL` is **prepended to PATH**, which is how the
suite shadows `ps`, `tmux`, `lsof`, `vm_stat` and the engine launcher at once, and
`PIBAR_SUBMIT=none|plist` submits nothing (`none` is what the suites run with).

State and log live in `$PIBAR_HOME`, default `~/Library/Application Support/pibar`,
**outside the working tree**: `git clean -fdx` deletes ignored files, and a clean during a
swap would erase the only record that the box is standing with no engine. The box's own
tuning values live beside them — `$PIBAR_HOME/tune.local` (env > file > code default;
`pibar help` names the file and the knobs it may set).

## Gates

`npm test` — fake engines only, and **the case names are the list** of what it pins. Three
carry a ruling: the happy path walks every phase with both acceptance lines; **`kill -9`
mid-swap** — the moment the box has no engine — ends with EM on the main leg and SM
reopened; and the fork is pinned from both sides, a finished SD landing a new SM and a
killed one landing the parent.

The live gate stops the engine a session is sitting on, so **dykzei runs it between SM
runs**, log path in the commit message, `--help` the flag list: `tests/live/census.sh --go`,
the switch census — it refuses while any engine port answers, and prints the
`docs/engines.md` lines it measured.
