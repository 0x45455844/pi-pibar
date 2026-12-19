<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 35 / 2.7 KB → ok. Check: ~/.pi/scripts/doc-budget -->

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
