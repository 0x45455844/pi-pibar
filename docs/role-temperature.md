<!-- budget: ≤ 90 lines / 6 KB — read whole by anyone touching a delegate's sampling. At 87 / 5.5 KB → ok (evict in the same edit: a number into a test that asserts it, a fact into the doc that uses it, proof into the commit message). Check: ~/.pi/scripts/doc-budget -->

# The delegate's temperature — the card is the default, the map is the delta

**The file you edit: `$PIBAR_HOME/config/delegate-temperature.json`** (else `~/Library/Application Support/pibar/config/delegate-temperature.json`). Flat
`{"<role>": <number>}` — one OPTIONAL line per role, a delta over the provider's
card number (`models.json` `samplingParams` is the authoritative per-model
number). A role with no line keeps its model's card number, silently. Change a
number, commit it, done — a delegate child reads the map at its own startup, so
no `/reload` and no restart is needed for a *value*. Adding a role's delta needs
the line here **and** the shim named in that profile (below), and
`tests/sd-profile-parity.test.mjs` in this repo refuses the pair when one half is
missing.

| | |
|---|---|
| the numbers | `delegate-temperature.json` in pibar's config home (`$PIBAR_HOME/config/`; override the path with `DELEGATE_ROLE_TEMPERATURE_CONFIG`, which `run` injects into every leg) |
| the mechanism | `extensions/role-temperature.ts` — reads the map, rewrites `temperature` on the outbound payload; an invocation number in the child's env (`DELEGATE_TEMPERATURE`, dies with the run) outranks any line |
| the role binding | `extensions/role-temperature-<role>.ts`, one per role, named by that profile's `extensions` — on this box, pibar's `profiles/sd.json` |
| the gate | `node --experimental-strip-types --no-warnings tests/role-temperature.test.mjs`, plus the map assertions in pibar's `sd-profile-parity.test.mjs` |

## Why the card owns the default

`models.json` declares `samplingParams` per **model**, and a model is shared by
everyone who points at it — this box's own human sessions, every profile, and
whatever the engine box loads next. So the card's number is the authoritative default for
every run, delegate included, and the map holds only DELTAS: a number for a role
that must be served differently from the card, winning over the card on every
model that role talks to. A role with no line is not a gap — it is the default.

A named role's delta still wins over the engine, which is the point and the cost:
a **foreground** delegate on this box's own engine (Strata 0.4) is served at the
role's number exactly as a **background** run on the dedicated box is — when the
role has one. Same drill, every shape — and a future delegate schema reads the
same map.

## Why a payload rewrite and not a config edit

A guard that rewrote `models.json` before each launch and restored it after was
measured and rejected: the file is tracked, so every launch dirties the tree; the lane is shared with
this box's own sessions; two background `start` runs race on one field with
nothing to lock them; and the restore is precisely the step a killed run never
executes, leaving the lane stuck at the role's number with no author to blame.

`before_provider_request` fires after the provider built the payload and replaces
it when a handler returns one (`runner.js:1074-1101`), so this changes the field
for THIS child only. Nothing on disk moves; there is no restore to fail. The wire
claim — the provider's number as default, the named role's delta over it, silence
when the map is gone or omits the role — is measured by
`probe/wire-proof-role-temperature.mjs` (opt-in, spawns `pi`).

## Why a shim per role

A leg is launched `pi --no-extensions --extension <path>` and the conductor
passes **no role name** in the environment, so the file the profile loaded is the
only thing that says which role this is — and that file's NAME is in the child's
argv, which is what a `ps` grep catches on a live child. Each shim is three
lines: bind the name, import the factory. The map stays one file.

## Why the map is data, in pibar's config home, not a constant here

The permanent form of this is a per-profile `sampling` field upstream; when that
lands, the reader moves and the numbers do not. Until then the map lives in
pibar's config home beside pibar's other declarations (`$PIBAR_HOME/config/`)
— a component ships the code, the box keeps the config.

## Two things that must stay true

- **Not in `package.json` `pi.extensions`.** Pibar is a declared package, so the
  manifest is what loads a file
  into every PARENT session, and a parent has no role — a human session must keep
  the provider's dial. An explicit manifest also switches off the conventional
  `extensions/` scan (`package-manager.js:2025-2032`), so these files are loaded
  by nobody except a leg whose profile names one. The suite asserts the manifest
  does not name them.
- **Fails open, and speaks only of a BROKEN delta.** A missing role — or a missing
  map — is the provider-first default: the card's number goes out and nothing is
  said. What still gets ONE line to stderr, each domain its own: an unparsable or non-object map, and a
  role the map names with a value that is not a number in `[0, 2]` (a quoted number
  is the likeliest typo). Never a throw: a broken dial must not kill a run that was
  going to answer. That line reaches the delegate outcome **only when the run
  fails** (a successful outcome carries no `stderr` field) — so on a run that
  finishes, nobody sees it. Pibar's `sd-profile-parity.test.mjs` is the DOOR for map shape (a
  stale or typo'd key, a quoted number) at the gate, not at a run that was going to
  succeed anyway.
