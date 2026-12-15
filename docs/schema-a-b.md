<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 73 / 4.2 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# Schema A and Schema B — which engine serves which leg

**Forward-only is the shape.** SM1 implements, writes the handoff, ends. ED
starts; SD reads the task, reviews, writes RESULT, ends. ED stops; SM2 starts
fresh from the handoff. No session returns, so there is no parent re-prefill and
no return/forward dial — see `return-vs-forward.md`.

| leg | **A: strata ↔ splash** | **B: splash ↔ splash** |
|---|---|---|
| main (QFN) | `strata-ctl up 8080` | `MODEL=…Flash-Next… splash-ctl up 8100` |
| delegate (27B) | `MODEL=…27B… splash-ctl up 8100` | same, via `splash-ctl restart` |
| main leg to Ready | 21.7 s | 15–25 s |
| delegate leg to Ready | 7 s | 7 s |
| weights | mmap in place, `arena_mib: 0` | read: 2.0–12.0 s |
| RAM hand-back | 76 GB clean file cache, lazy | `--idle-release` (default 10m), `POST /v1/memory/release` |
| long-session KV | RAM park 6 400 MiB + SSD tier off | SSD KV + 585 MiB hot cache, by default |
| cold-engine probe | `strata-ctl warm`, needed | not needed for the dense leg |
| machinery touched | where the delegate runs | the engine **and** where it runs |

Sources: `grep 'ready in' ~/.tools/strata/strata-unsloth-ud-q4_k_xl.log`,
`grep -E 'Loading ·|Ready ·|Weights loaded' ~/Library/Logs/splash/serve-8100.log`,
`curl -H "Authorization: Bearer $(strata-ctl key --show 8080)" 127.0.0.1:8080/metrics`.

## Why a swap and not co-residency — measured, so it is not an opinion

- Strata's own footprint is **23 GB dirty**; the other **76 GB is clean file
  cache** of the mmap'd pack — `footprint -p $(pgrep -x strata)`.
- It is held by the GPU keep-alive, not by choice: a commit every 250 ms for
  **120 s** after the last request, pausing under memory pressure
  (`engine/metal/src/mtl_rt.mm`, #6078; the line prints in the serve log).
- Under a 24 GiB touched hog the compressor grew 8.3 GB while strata gave back
  5.6 GB and swap stayed flat: macOS compresses anon before it drops file cache.
- When the pack does leave the cache the engine never recovers —
  `strata-ctl warm`, and strata-tel's cold watchdog.

So: one engine resident, swapped.

## Parking is not the swap

`conversation_cache` parked and restored twice with 0 evictions in 40–280 ms per
switch, **21.6 KiB/token** at 120 115 tokens (`/metrics` + `grep 'conversation
cache:' strata-<model>.log`) — it validates the guard's `PARK_KIB_PER_TOKEN`.
Parking *holds* RAM; it is not what frees it. Its SSD tier is per-process and
empty until RAM refuses the park (`engine/src/program/generate.cpp:14400`), so
nothing survives a stop without `--conversation-spill-persist`.

## Measure before choosing (starts engines — dykzei runs it)

| # | `measure.sh` step | the number it replaces |
|---|---|---|
| M1 | ED leg: stop EM → settle → 27B ready → prefill 8k/32k **new** tokens | 413 tok/s median (p10 336), older build: `serve-8100.log` |
| M2 | EM leg: QFN ready → same probe — **the A-vs-B question** | 1 408–1 525 logged vs 1 357 measured: `grep 'prompt .* read in' strata-<model>.log` |
| M3 | does the row name the weights the leg actually served (read-only) | `engine-sync --adopt`, per schema |
| M4 | `--go --long`: a 150k-token walk, 10 turns, reuse read back from the log | decides whether B can be daily-driven |

`SCHEMA=A|B tests/live/measure.sh` prints everything and touches nothing; `--go`
runs it and appends to `docs/results.tsv`. It reads the served id back from `/v1/models`
rather than trusting the id it asked for. M0 stops any engine on a port the
schema does not own and does not restore it (`KEEP_PORTS=<port>` exempts one).

## Two traps

- A local 27B carries the **same model id string** as the other box's 27B → `models-json.md`.
- `MODEL` unset is not "what this port usually serves": `splash-ctl` falls back
  to the first `models.list` entry, and on this box that is the abliterated 27B —
  a forgotten `MODEL=` on B's main leg makes the daily driver a 27B, slowly.
  `sed -n '/resolve_model/,+8p' ~/.tools/splash-tel/splash-ctl`.
- The main leg wants `--idle-release off`; and a `Ready` line reads `text only`
  when the mmproj was not passed — the `+mmproj=` suffix in `models.local` is
  what makes a served model see pictures.
