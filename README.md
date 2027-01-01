<!-- budget: ≤ 120 lines / 8 KB — read whole by anyone working on the conductor.
     At 118 / 7.8 KB → ok: a new fact here is an eviction,
     not a wrap, and the verb-doc ruling came in as a clause in § Commands, so a new verb
     costs a `bin/pibar` header line and no line here. Check: ~/.pi/scripts/doc-budget -->

# pibar — the same-box conductor

One box, one resident engine, ping-pong (schema B). The main session (SM) runs on
**EM**, the main leg; a review needs a different model, so pibar closes SM, stops EM,
starts the same server on the delegate weights (**ED**), runs the leg (**SD**) in SM's
window, brings EM back, and reopens SM in it — the parent resumed, the opening message
typed and Entered. pibar keeps one resident engine per box and disallows overlap.
Rulings and measured costs: `docs/decisions.md`; every number's command: `docs/results.tsv`.

**A leg is a provider/port pair, not the word `Splash`** (ruling 16; the family comes from `engines.json`). A model id cannot say which box served a round, so every round logs `provider / model id / port / pid`, and the profile's `model` field is read for NOTHING. **Boundary: scout discovers, pibar drives,
`models.json` is policy** — ext-scout probes and registers, pibar alone issues engine verbs;
`extensions/agent-dir.ts` is a copy-don't-share of ext-scout's same rule (code in step, comments local).

## Install

No `setup.sh` — three steps. **Requirements (macOS-only):** node ≥22.6 (`--experimental-strip-types`), python3 ≥3.11 (stdlib only), pi ≥1.0.0 (floor unprobed below 1.12.0), tmux, git.

1. `pi install git:github.com/0x45455844/pi-pibar` (HTTPS, public repo) or `pi install
   git:git@github.com:0x45455844/pi-pibar` (SSH key). Pi clones it under `~/.pi/agent/git/` (`pi update
   --extensions` reconciles it); fallback: clone the https URL (public repo) or
   `git@github.com:0x45455844/pi-pibar.git` (SSH key) to `~/.pi-pkgs/pibar` + a `settings.json` entry. `cd` into
   the install root for steps 2–3. `pi.skills` loads the `delegate-loop`
   review-loop skill; `pi.extensions` loads `pibar-stop`, `pibar-return` and `cache-headroom`
   globally; the SD leg loads everything by explicit path, never `settings.json`: `--no-extensions`,
   `profiles/sd.json`'s `extensions[]` via `--extension` (`lib/profile.py`), `pibar-finish` via
   `--extra-extension`, stop via `-e`, return via `-e` on chained resumes.
2. Symlink the install's `bin/pibar` → `~/.local/bin/pibar` (the one PATH
   step).
3. Bring a `*-ctl` implementing the `docs/engines.md` contract — a tel
   symlinks its `*-ctl` into `$PIBAR_CTL` (default `~/.local/bin`); a
   state-file reference tel lives at `tests/live/ref-tel/ref-ctl`. Seed
   pibar's config home (`$PIBAR_HOME/config/`, else
   `~/Library/Application Support/pibar/config/`) from
   `lib/engines.json.example` + `lib/ed-menu.json.example`, and the agent dir
   (`$PI_CODING_AGENT_DIR`, else `~/.pi/agent`) from `lib/models.json.example`
   — retargeting provider, family, ED default, `baseUrl`, model id and
   `apiKey` (its ctl and port) at your tel.

`tests/live/fresh-box.sh` proves the conductor + reference tel from a
clean clone; the `pi install` leg is pi's git source, undrilled here.

## The exit rule is the product

On **every** exit path — success, EM stop failed, ED never ready, ED served the wrong weights,
the leg never started, the leg's deadline, `kill -9` — EM is up again and SM is reopened. A box
left with no engine is the only unacceptable outcome.

Two processes make that true, because no trap catches `SIGKILL`:

| | |
|---|---|
| `pibar run <id>` | advances the phase machine under a lease it renews before every engine verb and every poll |
| `pibar guard <id>` | the exit rule if `run`'s pid is gone; on an expired lease with a **live** pid it waits the grace the conductor declared |

The lease arbitrates in both directions and the guard decides from **one snapshot per poll**: a
dead pid is taken over at once, a live one only after the grace in `lease.unattended_max_s`
(`PIBAR_WEDGE_S`), and only if the launcher says the port is not `loading` — **a load is not a
wedge**. **No lease => terminal**: the exit rule commits its phase before releasing, and a lost
lease stops a conductor mid-swap rather than letting it fight the guard.

**One writer per byte** and **a terminal phase is not an idle one** are the two invariants of the record:
`state.py`'s docstring and `job_prune` say what each forbids, where it is enforced, and the defect class that
put it there.

The human keeps the switches: **`pibar hold "why"`** makes every engine verb refuse (`ask --dry-run` too: it runs
the gate — and so does the pen's writer, which runs the repo's gate; the linter, which runs none of yours, still
answers), and **`pibar stop-jobs`** boots out every job, and the exit rule spends a **bound declared on the
request** (`request.attempts_max`, `PIBAR_ATTEMPTS` 3) before it logs `GIVE UP` for good. An engine on neither leg
is `NOT MINE TO STOP`, reported rather than replaced.

## The delegate leg

SD runs in **SM's own tmux window** — one window, SM closed first (ruling 18) — driven with `send-keys`, not a
child of `run`, not `pi -p`, not a `new-window`. The pane's process is the shell with pi as its child, so the
window survives pi exiting and the conductor still drives it; `pipe-pane` logs it, and every call addresses it
by **id**. Its argv is built from the role's `profiles/sd.json`, in this repo — tools, extensions, thinking,
prompt — plus `--no-extensions --no-skills --no-mcp` and the `finish` tool, which `--tools` needs named
because it is an allowlist. `extensions/pibar-finish.js` loads by `--extension`, never by `settings.json`.

`finish` ends the leg and is where the RESULT's **shape** is argued: it runs `lib/result.py`, refuses a
verdict-less RESULT in front of the delegate while ED is warm, renames the file into place, and shuts the
session down. `run` asks the **same** program at the boundary — a file a hand typed never passed through the
tool. What each ending means for the comeback: `docs/return.md`.

## Commands

**`pibar help` is the command list** — verbs, escape hatches, seam defaults — printed from
`bin/pibar`'s header so the two cannot disagree. **A new verb costs a header line there, not
a line here.** What it cannot say: `run`/`guard` refuse a `done`/`failed`/`abandoned` request,
and `main [--print]` names provider/model itself, not via an engine launcher.

Pre-flight refuses **before** stopping anything: stalled swap (exit 7), missing
engine binary (exit 2), missing profile/prompt/`finish` (exit 8), busy/foreign port.
The full list is `bin/pibar`'s header, where a new refusal gets written.

## Seams

The full list is the header of `bin/pibar`; `pibar help` prints the defaults. Two change what
a test can prove: `PIBAR_CTL` is **prepended to PATH** (the suite shadows `ps`, `tmux`,
`lsof`, `vm_stat` and the launcher at once), and `PIBAR_SUBMIT=none` submits nothing while
`plist` writes the job spec and bootstraps nothing. State and log live in `$PIBAR_HOME`
(default `~/Library/Application Support/pibar`), **outside the working tree** — a
`git clean -fdx` during a swap would erase the only record that the box is standing with
no engine — beside `$PIBAR_HOME/tune.local` (env > file > code default; `pibar help` names
the knobs).

## Gates

`npm test` — fake engines only; **the case names are the list** of what it pins. Three carry a ruling: the
happy path walks every phase with both acceptance lines; **`kill -9` mid-swap** ends with EM on the main leg
and SM reopened; and the comeback is pinned from both sides — a finished SD and a killed one both landing the
parent. The live gate stops the engine a session is sitting on, so run it between SM runs (log path in the
commit message, `--help` for flags): `tests/live/census.sh --go`, the switch census — refuses while any engine
port answers, prints the measured `docs/engines.md` lines.
