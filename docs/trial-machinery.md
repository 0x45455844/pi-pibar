<!-- budget: ≤ 120 lines / 6 KB — read on demand by the P3 session whose task names it, never by every session
     At 40 / 3.3 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# What the trial changes in existing machinery

Checked, not assumed: `~/Library/LaunchAgents/`, `launchctl list`,
`strata-install-watch`, the three pi extensions, `*-ctl status`.

## Nothing on the system side needs disabling

- **No LaunchAgent starts an engine.** The only agent is `com.webuicat` (the one
  `KeepAlive`), and no plist mentions strata/splash/mlx. So nothing will
  restart EM mid-swap. `strata-install-watch` is a passive weight-shard report.
- **`local-provider-scout` is read-only** on `models.json` → leave it loaded. The
  first draft of this spike assumed it wrote the file; it does not.
- **`*-ctl status` already answers "is anyone home"**: readiness, busy, queued,
  pid, uptime, log, context check. Pair it with `pgrep -x pi` (a live session
  shows up as a bare `pi` in `ps`) and the swap has its precondition: no other
  session mid-request against EM.

## What must change (retarget, not disable)

| machinery | today | for the trial |
|---|---|---|
| `delegate-cache-guard.fallbackForeground` | `true` — an unreachable dedicated engine becomes a **foreground run on the session's own model** | **off.** During a swap EM is deliberately down, so the fallback either fails confusingly or lands on EM right after the swap-back and evicts the new SM's prefix |
| `delegate-cache-guard.dedicated` / `autoSync` | `["Splash2"]` | moot on the trial path — the trial never calls `delegate`. Keep the guard armed for the old door; open a new one beside it |
| the trial's entry point | `delegate` tool | `pibar ask` — the conductor spawns SD directly, so `singleEngine` still refuses a background delegate on a shared engine, which is the behaviour you want to keep |
| `pi-delegator` profiles | `background: true`, per-profile `deadlineMs`; the file is per-box | the conductor **interprets the profile JSON itself** (`tools[]`, `prompt`, `thinking`, `extensions[]`, `deadlineMs`) — one policy source, and the deadline is actually enforced on a run nobody is watching. SD's role is a **new file in the conductor's repo** (T5), not an edit to `pi-delegator.json` |
| SD's surface | inherited from the parent | `--no-extensions --extension session-runaway-guard --no-mcp --tools read,grep,find,ls,bash`. The runaway guard is the one thing that stops a reviewer holding a cold engine indefinitely |
| `adaptive-compaction` | compacts on the active model's `contextWindow` | **sequence around it, don't disable it**: the handoff is written before it fires, and its `session_before_compact` hook is the *cliff signal* the return/forward dial wants logged |
| `strata-ctl up` env | applies `TEMPERATURE`/`TOP_P`/`TOP_K`/`SEED` to the server's **shared settings**; `CTX` is a standing order that may restart a busy server | the conductor **scrubs** all of them before every `*-ctl up`, and passes `STRATA_MODEL`/`MODEL` explicitly so it never blocks on a menu it cannot answer |

## The one thing to keep watching

`Splash2` stays up and reachable on the tailnet. If anything in the chain still
*prefers* it — a profile naming it literally, or scout's discovery order — a
trial run silently executes on the remote box and the experiment measures
nothing. Pin the trial's provider resolution to local, and have the conductor
**print the resolved `provider / model id / port`** in its acceptance line so a
silent remote run is visible in the log rather than inferred afterwards.
