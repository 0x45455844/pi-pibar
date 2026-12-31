<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 95 / 6.0 KB → at cap. Check: ~/.pi/scripts/doc-budget -->

# models.json — who writes, and whether the swap needs a writer at all

## Corrected picture (read the code, not the docstrings)

| party | writes | what |
|---|---|---|
| `strata-up` | **yes** | the declared row (matched by **port**, never clobbering another port's entry), `apiKey`, and a `contextWindow` floor |
| `splash-up` | **yes** | the row, `apiKey`, and a `contextWindow` update after a verified up (no `samplingParams` — stopped writing them 6 Nov; hand-authored) |
| `local-provider-scout` | **no** | *"models.json is the POLICY file, and it is read, never written, from here"* — live registration from `/v1/models` + `/v1/status`; the file's value "stays in models.json … only a floor for runs where discovery cannot happen" |
| `engine-sync.py` | **yes, on demand** | `id`, `contextWindow`, modalities from the live engine; `--adopt` follows a weight swap |

**So scout is not a writer and does not need disabling for the trial.** The
"four writers" in the first draft of this note was wrong, and it came from
`splash-up`'s own header, which still calls scout "the only runtime writer of
the Splash provider" — stale prose in a script, i.e. exactly the failure mode the
handoff protocol is being designed against. Two docstrings disagreed; the code
settles it.

## Why the launchers write anything at all

pi reads the catalogue **once at startup**, so a launcher has to make a row and a
credential exist before scout can describe anything. The launcher's job is a
*floor*, nothing more.

## The move that makes the swap need no writer

`Splash`'s key is **already a command reference**:

```
Splash   apiKey = !$HOME/.local/bin/splash-ctl key --show 8100
Strata   apiKey = !$HOME/.local/bin/strata-ctl key --show 8080
```

`~/.local/bin` is the one key-command home: every tel installer's `setup.sh`
links its ctls there (`$PIBAR_CTL` when set), and no `apiKey` names a repo
path — pi-home's `tests/models-key-home.test.mjs` enforces it.

Give `Strata` (and any ED candidate) the same `!… key --show` form and declare
`baseUrl` + a conservative `contextWindow` floor once, and **the local rows
become pure declaration**: nothing has to be rewritten when the weights under a
port change, because identity is discovered live and the file never claimed to
know it.

Then:

- **no lease is needed for `models.json`** during a swap — there is no writer to
  race. The lease idea from the first draft is only worth keeping for
  `strata-ctl up`'s *shared-settings* and run-config writes, which are real
  cross-session state.
- `engine-sync --adopt` stops being a correctness requirement and stays what it
  is: a convenience for a stale literal id. **A price:** pi resolves `!command`
  at request time and nothing else does, so any tool that reads this file must
  resolve it itself — one that sends the declaration verbatim authenticates with
  the command string and reports a live engine as `unreachable (401)`.
- The conductor still reads `/v1/models` **once after ready** — but it writes the
  resolved id into its own `state.json`, not into pi's config. That is where "which
  model actually reviewed this diff" belongs, and it is the only place that
  question can be answered later.

## What still has to be true

- **EM and ED on distinct ports** (`8080` / `8100`), so the port discriminates:
  where two providers share a port the credential is the only discriminator, and
  a stale key makes the cache-guard read "reachable but unknown" and go inert.
- **A model id does not identify a box.** A local 27B on `:8100` carries the
  same id string as the other box's 27B, so a profile that names the *model*
  can run on either without saying so. **Each leg names its own provider** —
  `Splash` for EM on `:8100`, `OMLX` (or any other declared provider) for ED
  on its own socket — and the control is the conductor logging the resolved
  `provider / id / port` on every round.
- `samplingParams` stay hand-authored per session — `splash-up` stopped writing
  them; the conductor keeps that property (scrub list: `trial-machinery.md`).
- **Swaps happen between sessions only.** The scout registers live at
  `session_start`; nothing swaps mid-session, so no
  registration goes stale.

## The seam map (where a quirk attaches)

The four seams where a provider's quirk attaches — exactly four, never a branch in the
conductor. A new provider is a declaration; a quirk lands at one of these:

| seam | before | after |
|---|---|---|
| key | `splash-ctl key --show $PORT` — one ctl, one port | `lib/leg.py key --provider P` runs the provider's own `apiKey` command; `lib/port.py` calls it, so no caller can pass a key it resolved wrong |
| host/port | `$HOST`/`$PORT` globals, default `127.0.0.1` | the provider's `baseUrl`, literal preserved (`localhost` ≠ `127.0.0.1`) |
| identity | `sig()`/`same_weights()` in the shell — `flash-next\|27b\|other` × `q4\|q6\|q8\|?`, called from every gate | `lib/port.py identity()`: verbatim id first; the signature only for a side the declaration names no row for — two declared ids are two models, and on the leg side only (`single=yes`) a one-model provider confirms on the row the engine reports — the strict side takes the signature, never the provider's shape. It answers `match=`/`match_strict=`, so no call site restates the accept set |
| liveness | `engine.py busy` reads `/status` → `active_requests`/`admission`/`scheduler` | `idle \| busy \| refused \| unanswered`; only `busy` refuses, and only the verbs that drop the weights (`plan`/`restart`/`stop`) — a busy ED is a logged wait, since `waiting`/`queued` mean the request waits |

The declaration file is the door to every leg: `models.json` for the provider's triple
(pi's agent dir), `engines.json` for the capabilities (family, tier) in pibar's
config home (`$PIBAR_HOME/config/`). Each leg resolves its own
triple from that file; `ask` and every later verb read the record, never the air.
