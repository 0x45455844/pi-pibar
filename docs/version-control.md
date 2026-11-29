<!-- budget: ≤ 120 lines / 6 KB — read on demand by the P3 session whose task names it, never by every session
     At 78 / 3.8 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# Version control for the trial

## Pick the branch

| repo | branch on this box | command |
|---|---|---|
| `~/.pi` → `github:0x45455844/pi-home` | **`main`**, upstream `pi-home/main` | `git -C ~/.pi rev-parse --abbrev-ref @{u}` |
| `~/.pi-pkgs/pibar` → `github:0x45455844/pi-pibar` | `main`, tracking `origin/main` | `git -C ~/.pi-pkgs/pibar status -sb` |
| `~/.tools/strata-tel`, `~/.tools/splash-tel` | `main` | `git -C ~/.tools/splash-tel status -sb` |

**Work on `main`.** The other local branches are not bases:

- `m2` is the M2 box's home: it deletes the delegation install and carries its own
  `agent/models.json` (`git -C ~/.pi diff --stat main m2 -- agent/models.json`), so
  trial work branched off it starts without a reviewer. Flow is one way, `main` → `m2`;
  that box's `agent/BOX.md` (on `m2`) owns the merge rule, `docs/repo-split.md` the
  split.
- `pb1-close` is a closed spike's branch, an ancestor of `main`
  (`git -C ~/.pi merge-base --is-ancestor pb1-close main; echo $?` → `0`).

## Back to `main`

No branch spans repos and none stays open for the trial. Cut it in the repo you
change, off `main`, then run the pipeline in skill `review-loop`:

```sh
git -C ~/.pi switch -c p3-t4-handoff      # or -C ~/.pi-pkgs/pibar
```

commit → review the commit → commit the addressing → dykzei's approval → `git rebase
main` → `git merge --ff-only` → delete the branch. Before the push, `git range-diff
<old base>..<reviewed head> <new base>..<head after the merge>`: every line `=`, or the
tree that reaches `main` owes a round of its own.

Backing out, sorted by how far the change got:

- **branch only** — `git -C ~/.pi switch main`, delete the branch; `main` never saw it.
- **on `main`** — `git -C ~/.pi revert <sha>`; the M2's next merge takes the
  revert as readily as the change it undoes.
- **the resident engine** — not in git: a switch reverts files, not weights.
  `pibar status` → what is loaded; `pibar restore` → EM back; `pibar main` → a session.

## `models.json`: tracked, secret-free, per-box

`agent/models.json` is tracked and holds no secret: every `apiKey` is a command or
environment reference, 0 literals, on `main` and `m2` alike:

```sh
git -C ~/.pi check-ignore agent/models.json; echo $?   # 1 — not ignored
grep -c '"apiKey": "[^!$]' ~/.pi/agent/models.json     # 0
```

So a branch covers the catalogue and backing it out is
`git -C ~/.pi checkout agent/models.json`.

What is left is per-box: a `git switch` swaps the catalogue under a running server,
leaving it describing a provider whose weights are not resident. A branch switch is an
engine act — re-read `pibar status` after one. `docs/models-json.md` owns the writer.

## Don't fork pi's source

The trial changes no pi code: the conductor is an external script, SD is launched with
existing pi flags, the roles are existing JSON. `~/.pi/agent/bin/pi` is a launcher over
a release directory (`ls ~/.pi/agent/install/releases`), not a checkout, and a hand-kept
branch of an installed package dies on the next `pi update` / `pi install npm:` — which
is why `~/.pi/scripts/pi-patches` exists. Patch through that, never a fork.

## Where the conductor's code lives

`~/.pi-pkgs/pibar`, its own repo, symlinked from `~/.local/bin/pibar` — the pattern
`strata-up` and `splash-up` use. `~/.local/bin` is not a repo and does not become one.
Under schema B the swap is same-box, so the M2 never clones it — absence needs no gate,
and it is not in `main`, so it cannot dirty an M2 merge. A package is its own repo
(`package.json`, `npm test`); `~/.pi/.gitignore` is a config tree's — its unanchored
`bin/` would not track the entry point.
