<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 59 / 3.7 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# The mode ruling, and what the forward loop has to log

**Return** resumes the parent session (`pi --session <id>`); **forward** opens a
fresh session from the handoff. dykzei chooses and pre-chooses the mode per call.
**The reviewer is the only role where forward is on the table; every other
delegate role runs return mode, always** (`docs/decisions.md` ruling 3).

Return is cheap in a way it was not when the dial was dropped: with
`--persistent-cache` and a raised quota the SSD prefix cache survives
a restart, so a resumed parent takes back its own restore points and prefills
only what is new. What comes back is byte-identical prefix: a forward child
recovers the shared part (system prompt, tools, skills) and nothing of the
parent's conversation.

The warm return is a BARE return. A message riding the resume line
(`pi --session <id> 'msg'`) renders its history unlike the birth process's live
streaming — the cold class, measured: the cold resume matched only the shared
head. So pibar types the bare line, writes the message to
`state/return/msg.<sid>`, and `extensions/pibar-return.js` (loaded globally,
sid-keyed like the stop agent) injects it ~3 s after the resumed session starts;
the sid-less `--continue` form, which has no session id to key on, keeps the
message form. The gate reads the injected message as the return line: the first
request after it is the one `warm-return` answers for.

| | value | command |
|---|---|---|
| survives a restart | of **the same model** only: the namespace digests the weights manifest, the KV and state layouts, the YaRN factor and the cache format | splash `docs/server.md` § *persistent cache* |
| one root, one quota | one quota covers every model; under pressure the caches nobody holds go "least recently used first, before this one gives up a copy of its own" — and a raising the quota does NOT stop it: a 192 G root deleted a single 192.1 GiB namespace wholesale at the sibling's boot, because that one generation alone outgrew the root | splash `docs/server.md` § *persistent cache*; splash-tel `cache.md` § one quota |
| one conversation | ~1.3 GiB of KV per 100K tokens (12.9 KiB/token int8) plus ~70 MiB of state: both legs fit a 128 G root | `memory_plan.model.kv_page_bytes` |
| clean stop only | a clean stop writes the waiting points newest-first, up to 6 s; a kill loses them, so the conductor stops with SIGINT and never escalates | splash `docs/server.md` § *persistent cache* |

SM → SD → SM in **return** keeps SM's prefix on disk through the SD leg when the
quota holds both models; **forward** pays the shared prefix only. A cost choice,
dykzei's per call.

## What the forward loop has to log

A forward child is only as good as its handoff, and the only evidence that a
handoff was too thin lives in the child's own transcript.

| signal | why it earns a column |
|---|---|
| `rederivation_count` in the child | commands the child re-ran that the parent had already run = a handoff that was too thin |
| `tool_spam_fraction` = tool-result bytes ÷ transcript bytes, measured in the parent at handoff time | a session that is mostly gate logs and python tables is worth compressing hard; one that is mostly reasoning about rulings is not |
| `handoff_bytes` | the compression ratio actually achieved |
| `compaction_hit` in the child | the loop failed for the opposite reason — the phase was too big for one fresh session |

`tool_spam_fraction` is the axis that matters: the question is never "how full is
it" but **how much of it is worth re-reading**.

**The parent session file is an artifact, not a context.** `pi --session <id>`
stays available for archaeology and the handoff's front matter names the parent
id, so digging is one command.

Writing the handoff by hand is auto-compaction with an editor present — the same
operation, except someone knows which facts were load-bearing.
