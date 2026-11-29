<!-- budget: ≤ 120 lines / 6 KB — read on demand by the P3 session whose task names it, never by every session
     At 71 / 4.7 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# Reuse the launchers — the ping-pong is mostly already written

Checked `~/.local/bin/{strata-up,splash-up,strata-ctl,splash-ctl}`, `pi --help`.

## What already exists

| need | already there |
|---|---|
| engine ready, then a session | both `*-up` end in `exec pi --provider … --model … "$@"` **only when they are given arguments** — **positional args pass straight through to pi**. A bare `splash-up` now stops at the engine and prints the `pi` line instead (SU4), so a launch line that wants a session keeps passing the flags; `--thinking` is one of those flags now, not something the launcher adds |
| *return* path | `strata-up --session <parent-id>` → that becomes `pi --session …` |
| *forward* path | `splash-up -p "$(cat TASK.md)"` → headless, one shot |
| SD's whole policy as flags | `--tools read,grep,find,ls,bash`, `--append-system-prompt <reviewer.md>`, `--extension <session-runaway-guard>`, `--no-mcp`, `-p` |
| catalogue repair | `engine-sync.py --provider X --adopt --write` |
| engine identity + liveness | `*-ctl status` (readiness, busy/queued, pid, uptime, log, shared settings, context check) |
| **is the engine actually fast** | `strata-ctl warm` — exit 0 when the mmap'd expert pack has left the page cache |
| key per port | `*-ctl key --show <port>`, resolved by `models.json` as `!…` |
| non-tty safe | both up-scripts already refuse to block: no tty → adopt the live server's model / the list default |

Live proof the instrument works: `strata-ctl warm` right now answers
`the Mac woke 12838s after the server started, but the pack is resident (probe: 87.9 tok/s, disk 2.8 MB/s)`.

## So the conductor is small — and it is built

The sequence lives in the code, not here: `~/.pi-pkgs/pibar` `bin/pibar` walks the phases
(`em_stopped → ed_loading → ed_ready → running → ed_stopped → em_starting`) and its
`README.md` is the flow diagram. What this note keeps is what the code does not say: the
three traps below, and the one policy source.

No new launcher, no new session machinery, no new engine protocol. **One policy
source stays:** the conductor *interprets* a profile JSON (`tools[]`, `prompt`,
`thinking`, `extensions[]`, `deadlineMs`) into those flags, so the launch line is
derived and never typed. Since T5 the file it reads is its own `profiles/sd.json`, not
the box's `pi-delegator.json`, which stays the `delegate` tool's source.

The engine verbs stay the launchers' verbs; the session start is pibar's own act. `pibar
main` builds `pi --provider <p> --model <id>` out of its record and the port and execs it,
calling no launcher (PB2, dykzei), and `bin/pibar` `cmd_main` carries the reason.

## Three traps in reusing them

1. **`strata-ctl up` writes shared state.** The sampling env vars are applied to
   the server's *shared-settings* file, and `CTX` is documented as "a standing
   order" that may restart the server. A conductor that inherits a stray
   `TEMPERATURE` or `CTX` from someone's shell silently re-aims the *next* main
   session. The conductor scrubs those before every `*-ctl up`.
2. **`/ready` is a lie on an mmap'd engine.** Weights are mapped, not read, so
   the server answers before the pack is resident and the first request pays the
   SSD. `warm` exists precisely because of this. So the swap tax is
   `stop + settle + ready + first-request probe`, and `warm` doubles as ED's
   pre-flight: do not hand a review to an engine that fails it.
3. **A launchd job is not your shell, and `submit` will not die.** `splash-ctl`
   resolves the engine with `command -v splash`, while a job's `PATH` is
   `/usr/bin:/bin:/usr/sbin:/sbin` — no `/opt/homebrew/bin`, so the swap stops EM
   and *then* cannot start anything: record the submitting shell's PATH, resolve
   the binary, and refuse before the first `stop`. And `launchctl submit` is
   implicitly keep-alive — a job that **exits 0 is relaunched** (measured: 4 runs
   in 35 s), so a one-shot whose first verb is `stop` returns forever. A
   bootstrapped `RunAtLoad` plist with no `KeepAlive` runs once (1 in 35 s) and
   stays dead. The first live swap cost a box reboot to learn both.

## What is genuinely missing (the whole new code)

- **A lease check inside `*-ctl up|stop`** — `grep` finds no lock, lease, or
  flock in any of the four scripts, and `models.json` has four writers. The rule
  has to live in the verb everyone already calls, not in a gate nobody calls.
- `*-ctl status --json`, so the state file gets machine-readable identity.
- **The handoff generator** — intent prose from the model, every number from the
  command that measures it.
