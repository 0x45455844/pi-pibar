---
name: delegate-loop
description: Multi-round reviews on a branch — commit, review the commit, commit the fixes, then re-review the delta between two pinned shas. A findings ledger holds round 1's actual words, so a fresh-context reviewer judges the fix, not the parent's paraphrase. Use when a review round is due — the launching session starts the loop itself and runs it autonomously, driving pibar's same-box swap — and when deciding whether a change needs review, who reviews it, or whether reintegration is approved.
---

<!-- budget: ≤ 400 lines / 32 KB — a skill: loaded whole into any session that reviews.
     At 399 / 23.9 KB → ok (last in: review/delegation policy moved in from AGENTS.md; before that: semantic pins are fences, not proofs;
     two fix-by-expansion rounds stop for an owner ruling. Before that:
     the pibar consolidation — one route only, chain-id decoupled from
     any install path, skill moved into pibar. Before that: the ceiling brief item, the over-broad
     contract, and the fix-by-expansion trip-wire — A3 R1–R10, ten rounds on
     one parser widening per fix. Before that: the chain step in the Same-box launch
     procedure and its `Do not` entry — the n>1 `--sd-session` flag was intro-only
     and seven rounds dropped it. Before that: the contract's fitness step — a gate-artifact delta
     owes the reviewer an inversion; ruled reviewer-run, not author-reported. Before that:
     the launching session starts the loop and runs it
     autonomously, one resume — the parent;
     a verbatim quote still goes in a FENCE — the handoff linter skips fence interiors). Over
     budget: evict in the same edit — a number into a test that asserts it, a fact into the doc
     that uses it, proof into the commit message — never compress prose.
     evidence: off — the `landed`/`ruled` lines are mechanics (a `landed` tree is the tree after
     reintegration; `ruled out` is an exclusion by ruling), not records of this doc's past.
     Check: ~/.pi/scripts/doc-budget
     Not line 1 on purpose: pi parses SKILL.md frontmatter from byte 0, so the `---` fence goes
     first and a banner above it silently unbinds the whole skill (no description, no skill). -->

# delegate-loop — scoping re-reviews for a fresh-context reviewer

## The problem, stated exactly

A fresh-context reviewer starts with no memory. **Chaining is the exception
to check, not to assume:** pibar can resume one delegate session across a loop
(`--sd-session`), and a resumed round-n reader then carries the earlier rounds' memory. The
chain is an above-tier-1 privilege: pibar refuses it for a pair at or below
tier 1, and the review stays fresh-and-cold per round.
The launching session carries the id: round 1's record stamps `sd.session_id`;
each n>1 ask passes `--sd-session <that id>` read with
`python3 <pibar-install>/lib/state.py get <record> sd.session_id` — the install
root is the path `pi list` resolves for pibar (the merged
view over `$PIBAR_HOME/state/<request-id>.json` and its `.facts`; `pibar status`
names the request id, not the chain id). The parent return is verdict-checked
with the warm-return gate on the first request after the RESULT.
Where a chain does run (a warm above-tier-1 pair), the
premise is no longer given by the engine; the two things below are then the *only* thing
separating round n from the parent's paraphrase. Round 2 therefore needs two things
the working tree cannot give it:

1. **the delta** — what changed since the tree round 1 saw, and
2. **the claim being answered** — what round 1 actually said.

`git diff` against `HEAD` gives the *whole feature* again, so round 2 re-reviews
code that was already reviewed and never sees the round-1 verdict. Filling both
gaps by hand from the parent's memory is the worst option available: the parent
wrote the fix, so its paraphrase of the finding is the blind spot the reviewer
was hired to escape.

The answer is a **committed scope** and a **written ledger**. Nothing else in
this skill is machinery.

## When a review is owed

**Always get changes reviewed.** Reintegration into `main` only on explicit approval
(§ The branch is the review unit). Skip the reviewer when the change cannot be wrong
in a way the author's own check would miss — any one clause:

- **prose only** — docs, comments, log rows, prompt text: no behaviour, no code path;
- **one file, no logic** — a rename, a pointer or path fix, formatting, a typo;
- **the proof already ran** — a named command says it (tests, build, `pi list`),
  or the change falsifies its own load-bearing claim (a spec whose first phase probes it).

Name the clause in one line when committing — secret, permission, deletion:
always reviewed at any size. Verify the gate before the first commit.

## Who reviews

**Nothing ranks the roles — they do not compete.** Each role's purpose sits in
its own `profiles/sd.json` description.

**Who authors decides who reviews.** Independence requires a fresh model, via
the **pibar restart path** (same-box `pibar ask` — a fresh SD session, not a
child of this session). Authored by the launching session → that route;
authored by a delegate or received from outside → inline review, no delegate
review. Each change follows its author, not the round.

Never delegate onto the engine serving this session — a background run queues
the session's own turns. Dedicated engine down/unauthenticated → foreground or
hand the owner the command; never name your own model to dodge a refused
selector. One review per change, not per fix; a fix round gets a *delta*
review (§ The delta is two shas).

## The branch is the review unit

A review needs its change committed: a review of the working tree and a review
of a commit are different turns, and only the second can be re-run after a fix.

**One unit, one gate — split it before it lands.** A gate is the single command
whose pass closes the thing it belongs to. A change that answers two gates is two
units, and they split into two branches before either lands — not one commit that
closes two things, and not a split after the review: a delta review is
`git diff sha..sha` over one unit, and a close is binary, so a two-gate unit can
neither land clean nor be deleted half-done.

1. make branch → 2. make changes → 3. **commit** (no approval needed: it is a temp branch) →
4. get it reviewed → 5. if feedback needs addressing, make changes → 6. commit again
   (same rule — this is the process, not a loophole) → 7. get it re-reviewed →
8. rinse and repeat until safe → 9. **get approval from the owner** → 10. reintegrate
   into `main`, delete the branch, **delete its ledger**.

The branch and its ledger die at the same moment — **except where the merge does
not close the loop** — for the same reason: each is a scope for a round that can
still happen. A ledger left behind has no reader — and it is worse than absent,
because the trip-wire below reads that file as evidence a round ran and the
reviewer brief quotes it verbatim: findings from a FINISHED review, sitting at the
fixed path the next session writes to, brief a fresh reviewer with another
change's defects. **The exception:** a `!` in the `range-diff` below owes the
landed tree a round of its own, and there the ledger dies with THAT round rather
than with the branch — see § The ledger for the trigger.

Approval gates the **reintegration**, never the temp-branch commit — and never a round:
steps 1–8 are the launching session's own work, run autonomously until a round returns no findings
(§ The brief, and the route to launch it) — except the fix-by-expansion stop in § Trip-wires,
which ends autonomy until the owner rules.

Explicit reintegration triggers: "commit", "commit it", "push", "save this", "make a commit".
Implementing a task ("add tests", "implement X") is not approval to reintegrate.

Reintegrate with `git rebase` then `git merge --ff-only`: no squash, so what lands is
the work the round read. Say the guarantee precisely, though — a rebase rewrites **both**
the shas and the trees, because the landed tree carries main's new content and not only yours.

**What a clean rebase preserves is the branch's own diff.** Check that, after the rebase
and before the push:

```sh
git range-diff <old base>..<reviewed head> <new base>..<landed head>
```

Every line must read `=`. A `!` means that commit's patch changed — a conflict resolution,
an edit, anything the round never read — and the landed tree is a new scope that gets a
round of its own. Do **not** substitute `git diff <reviewed head> <landed head>`: on a
clean rebase where main has moved that is non-empty **by design** (it shows main's
changes), so it cries wolf every time and teaches you to skip the check. Measured: clean
rebase → trees differ, branch diff byte-identical, `range-diff` prints `=`; one commit
added across the rebase → `range-diff` grows a `>` line.

**Test the premise first, or the check is a tautology.** If `main` never moved, the two
ranges are the same shas and every `=` holds by construction — `git merge-base main
<reviewed head>` equal to `main`'s tip means the rebase replayed nothing. Say
`nothing to rebase: main had not moved` and skip the command, because a check that cannot
fail still *claims* the property when it prints, and a later session reading the transcript
cannot tell that line from a verified one. Same reason a passing test count is not coverage:
the signal is worth what its premise cost.

## The delta is two shas

Round 1 reviews `base..head`, where `base` is the commit the branch started at.
Round 2 reviews `head1..head2` — the commit round 1 reviewed, and the fix commit.
Both are pinned, both are immutable, so the reviewer's "the tree moved, I stopped"
rule cannot fire in a delta round, and the diff holds the fix and nothing else.

Write both shas into the ledger as you go — the pair inside a fenced `git diff`
command, never bare in the prose: a fenced pair is the command the next round
runs, and a ledger may sit in a tracked file (the repo's own `review.md`), where
doc-budget reads a bare pair as a citation. They are the scope; the ledger is the
claim. A round with no recorded sha pair cannot be re-reviewed, which is the whole
reason the pair is written before the fixes rather than after.

**Commit nothing while a round runs.** The pair is a contract with a reader that is
working right now; a rebase or an amend of a commit a round reviewed breaks the only
thing that made the round re-runnable.

## The ledger

One file per repo, **outside the worktree** — `$TMPDIR/delegate-loop/<repo>.md`, or the
repo's own `review.md` / `PARKED.md` when it keeps one. Outside on purpose: a ledger
in the worktree gets `git add -A`ed into the next commit and reviewed as code.

Its life is one change unit: **written at round 1, deleted when that unit's last
owed round closes.** For a branch that is step 10, where the branch dies. For the
one case where the merge does NOT close the loop — a `!` in `range-diff`, which
owes the landed tree a round of its own — it is the close of THAT round: the unit
is still open there, and a ledger with no branch left to retire it is exactly the
leftover this rule exists to prevent. Never archived, never carried into the next
branch. A fixed path per repo is exactly why that has to be a rule and not an
accident: a leftover is not merely stale there, it is the brief the next round
reads. So retire it, and do not **graduate** it either — a finding that outlives
the branch already has a real home (`PARKED.md`, a code comment, the plan's
queue), and a copy in a ledger is a fact with two owners.

The entry opens with the scope as the command the next round runs — the pair
lives in the fence:

```sh
git diff a1b2c3d..d4e5f6a
```

then the findings and the verdict:

```md
## Round 1
- R1-F1 [blocker] application/jobs.py:120 — meta.json written without the lock;
  two writers corrupt. Fix: take flock before rename.
- R1-F2 [major]   static/jobs.js:44 — empty job list renders nothing.
  Fix: one assertion on the empty return.
verdict: not safe to merge; R1-F1 first
```

**A chain does not retire the ledger.** A resumed reviewer remembers its own rounds, and
memory is not a record. The ledger keeps both of its jobs under chaining: it is the
**artifact** the brief quotes verbatim — round 1's actual words, the pinned sha pair, the id
list, none of which a session's recollection fixes in place — and the **trip-wire** a later
session reads as evidence a round ran. Context serves neither.

Ids are never reused and never renumbered — round 2 refers to them, and the ledger
is what a stranger reads while the change unit is still open (it is gone once the
unit closes, and that absence is the rule, not a lost record).

**Every item the reviewer returns gets an id**, including the ones it decided were
not defects: `- R1-F3 [noted — rejected] …`. The bracket's first token is the
severity and `noted` is not one, so counting defects still means counting defects
while the next round gets to read a rejection — and disagree with it. It also means
a round that found nothing has lines to brief, which is the one case a fresh
reviewer cannot otherwise tell apart from a round nobody recorded.

**Resolve the ledger inside the repo you mean.** A round written from a different
working directory lands in another project's ledger (measured: a round-3 verdict
landed in weboicat's file while the session was reviewing a clone). `cd` first.

A disposition per id closes a round: `fixed` / `not fixed` / `rejected — <reason,
owner>` / `follow-up → PARKED.md`.

## The brief, and the route to launch it

`brief` used to emit this; now you write it, and it carries the same six things:

1. the scope as two shas — a fenced `git diff` command block, never a pasted
   diff, never bare shas in the prose;
2. the gate that already ran, command **and** result — otherwise the reviewer
   re-runs everything;
3. the fictions already documented, and the intended behaviour change, so it
   reports what you chose rather than what you forgot;
4. the previous round's findings, quoted **verbatim** from the ledger;
5. the contract: answer per id, and **every** defect the delta introduced, at every
   tier. **Discriminate shape, not only claims:** half the pass checks statements
   against their source; the other asks why each piece sits where it sits — a section
   grown past its name, content edited inside a wrong home instead of re-homed.
   Inherited structure is damage until examined; redrawing boundaries is part of the review, not a separate task. — and where the delta changes a gate artifact (a script or probe whose job is
   to judge state, not to ship a feature), prove its case still bites: invert the
   change in the review tree, run the guarding case, demand red, and restore. A case
   that survives the inversion is a mute gate; the mute gate is a finding. The
   reviewer runs this, never the author's receipt — a self-reported fitness is the
   story the fresh context was hired not to trust. A fix that answers a finding
   by widening the surface it judges — a new parser, a broader grammar, more
   cases than the finding named — is itself a finding: **over-broad**. The
   reviewer flags it; the author narrows the fix or escalates the spec to the
   owner, never expands silently and calls it a fix.
6. the ceiling — what this change explicitly does **not** have to handle,
   stated as rulings that accept a risk (an unsupported construct → report /
   don't judge, never "judge it approximately"). An omitted boundary reads
   as missing functionality; a stated one is a ruling the reviewer respects.
   Mandatory where the standard is open-ended (a gate artifact, a parser,
   "validate the actual X") — that is where rounds multiply. A non-goal is
   not a wish: it must name the risk accepted, or it is not a ceiling.

**A semantic pin is a fence, not a proof.** A gate artifact that judges
natural-language prose (route policy, count caps, tone) with regex or a
heuristic fences the residue classes named in §6 — it does not decide
meaning. The brief must name those classes and accept the risk that a
new phrasing passes; a hypothetical variant is not a defect. If
completeness is wanted, escalate the spec to the owner before round 1 —
never discover it in round 2.

A verbatim quote goes **inside a fenced block**. The handoff linter skips fence interiors
(verbatim output is not the writer's prose) and refuses a number with no command beside it,
so an unfenced quote of a round that measured anything cannot compose: the compose is
refused before the swap, and the fix is the fence, never a reworded quote. An unclosed
fence is itself a refusal. The scope pair rides the same rule: the fence is what
makes a sha a command rather than a citation.

Ask for "every finding at every tier" — the tier list is `reviewer`'s profile's and no
count caps a round: a scout's list and
a worker's report are not the artifact, and only a review is.

**The route is pibar's CLI.** The same-box swap is the only route this skill
drives; pibar resolves the ED from the declarations, and no other route is
in scope.

**The launching session starts the loop; it does not wait to be started.** Starting a
round, committing the fix, and launching the delta re-review are the session's own
actions until a round returns no findings — except the fix-by-expansion stop in
§ Trip-wires: no further review ask until the owner rules. Not the owner's keystroke, and not handed to
him when the resident engine serves the launching session either: the restart path
exists for exactly that case. SM closes before the leg, the leg runs in SM's window,
the exit rule restores EM on every exit path, and the return reopens the session on its
cache. What the session does NOT own is the landing — the owner's approval still gates
the reintegration, step 9.

- **The `pibar` CLI.** `pibar ask --task <brief> --role reviewer
  --repo <repo>` — one live call that runs the whole swap. **Round n>1 on a pair
  above tier 1 carries the chain:** read the prior request's chain id with
  `python3 <pibar-install>/lib/state.py get <record> sd.session_id` and pass
  `--sd-session <that id>` on the ask. Round 1 mints the id cold; skipping the
  flag on a later round is not a fresh-context choice, it is a dropped chain —
  the leg re-prefills from scratch and re-discovers what the loop is about. An
  unchained ask on a tier-3 pair warns loudly on stderr naming the id; a warning
  seen and ignored is the drop, not a ruling. pibar composes
  the resolved handoff from the brief, closes SM before the leg, stops EM, loads ED,
  runs the leg in SM's window — one window, SM → SD → SM — and restores EM on every
  exit path. **The one comeback is the parent**: every leg ends with the session that
  wrote the task resumed on its cache — pibar types the bare resume line and injects
  the RESULT message about three seconds in; the fresh-session arm that once opened a
  second reading of the RESULT is retired. pibar resolves the ED from the
  declarations, so a review call needs no provider/model flags — `--ed-provider` /
  `--ed-model` override per call; any tier whose family ships a ctl is a valid ED.
  The cache NAMES the return, it does not gate: an EM at tier 3 is named warm, a
  lower tier named cold — the ask proceeds either way, and the warm-return gate
  verdicts the resumed session after the fact. pibar delivers the
  return: after EM is restored it reopens SM with the opening message naming the RESULT,
  typed and Entered. The RESULT lands at `result.path` in the record — read it from
  `pibar status`, or the state file's `result.path` key. SM triages the RESULT and
  decides the next round or completion; pibar delivers the return, never the loop's
  decision.
The same brief is read by a reviewer who shares no memory with this
session, and the RESULT is read by this session — the RESULT is the boundary, never
a pane's stdout.

This skill drives review routes only.

## Trip-wires

* **the delta is wider than the findings it answers** (> 8 files / 200 lines, or it
  clearly added work) → a delta review of it would be a lie: review the whole
  branch.
* **Round 3 still has a blocker** → the disagreement is about the spec, not the
  code. Stop reviewing and go restate the spec; a fourth reviewer will re-derive
  the same blind spot.
* **two consecutive delta rounds whose majors are all regressions of the
  previous fix** ("resolved but broke X" / delta-introduced, no net-new
  category) → fix-by-expansion is suspected, not convergence: each fix widened
  the surface and the next round found the new edge. This stop overrides the
  autonomy clauses above. Stop. Do not launch a
  third delta round and do not self-ratify a new ceiling in the brief:
  record the stop in the ledger and resume only on the owner's ruling,
  quoted in §6. A third round re-derives the same edge one layer deeper.
* **the ledger has no `R1-F*` lines** → the ledger was skipped. Under the
  id-every-item convention a clean round writes `[noted …]` lines instead, so this
  really does mean "nothing was written" — provided no round is owed: a landed
  branch has NO ledger by rule, so check the ROUND is closed before concluding a
  round was skipped — a `!` in `range-diff` means the landed tree still owes one,
  branch or no branch. That check belongs AT the merge: once the unit has closed
  there is nothing to consult, because the file is deleted by rule, so a session
  that did not run the rebase cannot re-derive the verdict and must ask, not
  assume. Either way, never restore a ledger. Write the next one from the round-1
  transcript before the next round launches; do not summarise it.
* **a re-review that agrees with the parent on everything** is the failure mode,
  not a success. A delta round that
  returns only "resolved" for every id and no new defect is worth one spot-check
  that the fix is *in* the diff, not merely near it.

## Do not

* Rebase, amend, or reset a commit a round reviewed. The sha pair must resolve until
  reintegration.
* `git commit -am` to scope a review. `-a` **silently excludes untracked files**, so
  a new file goes unreviewed — and in branch form the commit *is* the scope, so this
  bites harder than ever. `git add -A`, then read `git status`
  back, then commit.
* `git stash` for scoping: it mutates the worktree an agent is mid-edit in.
* Pasting the diff into the task instead of handing over the two shas. The reviewer
  has `bash` and the same repo: let it fetch the diff and read the enclosing code. A
  pasted diff truncates, and a truncated diff reviewed as the whole truth is worse
  than no scope.
* Reviewing *only* the diff with no exception. A fix that moved a guard is a
  behaviour change: allow the enclosing code and report every defect *introduced by
  the delta*, at every tier, and nothing else.
* Letting a round's commit reach a pushed branch before the owner's approval.
* **Launching a delta round (n>1) without `--sd-session`.** On a pair above tier 1
  the chain id is read from the prior record first (above); an ask that mints a
  fresh SD session re-pays the whole prefill the chain exists to skip.
* **After `pibar ask`, stop.** The call submits the job and returns; the box stops
  serving the moment the run starts. The session is reopened on the RESULT — that
  return is the trigger to continue. Do nothing between the ask and the return.

## Cost (measured 6 Nov on 128k ctx)

| round | shape | wall | turns |
|---|---|---|---|
| R1 | full review of a 5-file change | 9m40s | 6 |
| R2 | delta, 35 changed lines | 5m42s | 5 |
| R3 | delta, 25 changed lines | 1m30s | 4 |

A delta round costs what the **diff** costs, not what the change costs: two pinned
shas mean the reviewer never re-derives the change to answer a question about a
fix. A delta round that costs what the full review cost means the scope leaked — the
task was re-described instead of scoped, or the round was not a fix round.

The per-run rows behind this table left pi-home's `agent/delegates/NOTES.md`
(deleted there in ffe44ca) when that file became a rulebook; the planning rule
survived there as one bullet: **a review costs *sites* judged, not diff lines.**
