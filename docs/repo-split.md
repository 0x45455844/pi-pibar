<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 34 / 2.1 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# Split the home repo — where it stands, what is left

## Where it stands (re-run the command before quoting)

| item | state | command |
|---|---|---|
| packages extracted, loaded in place | `ext-scout`, `ext-context`, `patchkit`, `delegate-loop`, `skill-android`, `pibar` | `ls ~/.pi-pkgs; python3 -c "import json;print(json.load(open('$HOME/.pi/agent/settings.json'))['packages'])"` |
| `no-delegate` marker | gone | `ls ~/.pi/agent/no-delegate` |
| keys are command references | 0 literals, 6 `!…` references | `grep -c '"apiKey": "[^!]' ~/.pi/agent/models.json` |
| `models.json` tracked, not ignored | un-ignored | `git -C ~/.pi check-ignore -v agent/models.json` |

Per-box behaviour is now a **declaration** — a box that runs no SD route simply
never runs `pibar ask` — instead of a filename that happened to be
ignored — which was the complaint this note was written to raise. The SD
leg's guards live in this repo's `extensions/` and `profiles/sd.json` names
them by paths relative to the profile file, so cloning pibar is the whole
install for the SD route; no second package rides along.

## Still open: one home repo for two boxes

`git -C ~/.pi remote -v` says `pi-home`, one repo. **M2's answers (dykzei): it
does not use delegates and declares no delegation extensions** — so the guard
never runs there and no reviewer model resolves there. **Flow is one way:**
the M2 pulls `main` only to merge into its own `m2` branch; `m2` → `main`
never, unless explicitly needed. So `main` is the distribution channel TO the
M2 and nothing M2-local can leak back — but every trial edit on `main`
lands in the M2's tree, safe only while it sits inert behind a declaration
the M2 does not make.

**Accepted, not split** — dykzei's call. The trial's code lives in the conductor's
own repo, which the M2 never clones, so `main` carries none of it — the merge
is clean by absence, not by vigilance. SD's role is a new file there, not an
edit to per-box config here (`agent/pi-delegator.json`, `agent/settings.json`);
how the M2 resolves its own merges is `agent/BOX.md` on `m2`.
