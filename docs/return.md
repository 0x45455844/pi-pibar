<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 65 / 4.5 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# The return — the one comeback, and what keeps it warm

**There is ONE resume: the parent.** Every leg ends with the session that wrote the
task resumed on its cache — `pi --session <id>`, typed and Entered. The
fresh-session arm that once opened a second reading of the RESULT is retired
(`docs/decisions.md` ruling 3).

The warm return is a BARE return. A message riding the resume line
(`pi --session <id> 'msg'`) renders its history unlike the birth process's live
streaming — the cold class, measured: the cold resume matched only the shared
head. So pibar types the bare line, writes the message to
`state/return/msg.<sid>`, and `extensions/pibar-return.js` (loaded globally,
sid-keyed like the stop agent) injects it ~3 s after the resumed session starts;
the sid-less `--continue` form, which has no session id to key on, keeps the
message form. The gate reads the injected message as the return line: the first
request after it is the one `warm-return` answers for.

**The return also re-applies the SM's thinking level.** `ask` records the level
pi reports for the command (`$PI_REASONING_LEVEL`, re-recorded every round) as
`parent.thinking`, and the reopen types it back as `--thinking <level>`
(`pi --session <id> --thinking low`). A resume left to the default lands on a
different request identity than the session's own turns — the SSD cache chunk
drifts and the return cold-prefills — so the level the SM was asked from is
the level it comes back at, whatever `defaultThinkingLevel` says. An ask that
reports no (or an invalid) level records nothing and the return stays bare,
leaving the level to pi's own restore.

| | value | command |
|---|---|---|
| survives a restart | of **the same model** only: the namespace digests the weights manifest, the KV and state layouts, the YaRN factor and the cache format | splash `docs/server.md` § *persistent cache* |
| one root, one quota | one quota covers every model; under pressure the caches nobody holds go "least recently used first, before this one gives up a copy of its own" — and a raising the quota does NOT stop it: a 192 G root deleted a single 192.1 GiB namespace wholesale at the sibling's boot, because that one generation alone outgrew the root | splash `docs/server.md` § *persistent cache*; splash-tel `cache.md` § one quota |
| one conversation | ~1.3 GiB of KV per 100K tokens (12.9 KiB/token int8) plus ~70 MiB of state: both legs fit a 128 G root | `memory_plan.model.kv_page_bytes` |
| clean stop only | a clean stop writes the waiting points newest-first, up to 6 s; a kill loses them, so the conductor stops with SIGINT and never escalates | splash `docs/server.md` § *persistent cache* |

SM → SD → SM in **return** keeps SM's prefix on disk through the SD leg when the
quota holds both models. An EM that declares no cache that survives the swap (not
tier 3, `docs/engines.md`) makes the return COLD — the ask names it at the
keyboard (a name, not a gate), and the warm-return gate verdicts it after the fact.

**The parent session file is an artifact, not a context.** `pi --session <id>`
stays available for archaeology and the handoff's front matter names the parent
id, so digging is one command.

## What each ending means

`finish` ends the leg and is where the RESULT's **shape** is argued: it runs
`lib/result.py`, refuses a verdict-less RESULT in front of the delegate while ED is warm,
renames the file into place, and shuts the session down. `run` asks the **same** program at
the boundary — a file a hand typed never passed through the tool — and then:

| the leg ended | RESULT | SM comes back as |
|---|---|---|
| finished | valid | the parent: `pi --session <id>` — the message names the RESULT |
| exited / never started / no window | none or invalid | the parent, with the reason in the record |
| deadline | whatever | warned in-pane, the **window left standing** for the operator (ruling 14), then the exit rule |

The parent is the comeback for every role — the session that knows what it asked for.
The leg's budget is `request.deadline_s` — the profile's
`deadlineMs` unless the call overrides it — and the guard's backstop is that number plus
its grace, so a guard cannot overtake a leg still inside its own deadline. SD writes the
FILE, `run` writes the RECORD: `result.*` is `run`'s, and a fourth writer stamping its own
verdict reopens the one-writer-per-byte invariant (`lib/state.py`).
