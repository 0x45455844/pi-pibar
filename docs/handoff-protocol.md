<!-- budget: ≤ 120 lines / 6 KB — read on demand by the session whose task names it, never by every session
     At 104 / 5.8 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# The handoff as a protocol

One file, two readers, append-only in the middle. SM-before writes into it, the
conductor appends into it, SM-after reads it. It is not a summary of a
conversation; it is **the message bus**, and it is the only artifact that has to
survive the box being emptied.

## Sections, with authors and mutability

| # | section | author | when | mutable after |
|---|---|---|---|---|
| 0 | front matter (machine-readable) | conductor | at creation | no |
| 1 | **TASK** — the original brief, verbatim | SM-before | before send | no |
| 2 | **REASONING** — the handful of strongest points behind the change | SM-before | before send | no |
| 3 | **JOB** — what the delegate must do, the gate already run, the scope | SM-before | before send | no |
| 4 | **STATE** — measured, each number stamped with its command | tool | at creation | no |
| 5 | **RULINGS** — what must not be re-litigated | SM-before | before send | no |
| 6 | **NEXT** — "resume, in order", and the decisions reserved to the owner | SM-before | before send | no |
| 7 | **RESULT** — the delegate's output, verbatim, in the role's shape | conductor | at completion | append only |

Sections 1–3 and 5–6 are what the delegate reads; 0, 4, 7 are what makes the
file trustworthy afterwards. The list is the user's, with two additions and one
split: **STATE is separated from REASONING because they have different authors**,
and **RULINGS is a section rather than a sentence**, because `SESSION_G.md`
carried it as a heading ("Do not…") and it worked exactly as intended — the next
session did not spend a single turn re-opening the two closed PARKED rows.

## The rules that make it survive

- **Numbers are commands, not values.** `CAP["tests/docstrings"] = measure()` —
  run it. A literal number is allowed only beside the command that produces it,
  which marks it as a claim rather than a fact. `SESSION_G.md` carried two dead
  numbers (`459` vs the measured `308`; `144 247` vs `144 244`) and both cost the
  next session real turns to discover by hand. This is the single highest-value
  rule in the protocol.
- **A reasoning point must be falsifiable by a command or a file.** "The ceiling
  is the deliverable" earns its place; "we felt this was cleaner" is a diary
  entry. Section 2 is the only part of the handoff a cold session genuinely
  cannot re-derive, so it is the only part worth its lines.
- **RESULT is verbatim, never summarized.** Round 2's one real finding arrived as
  a `noted:` line — a summarizer would have flattened precisely the thing that
  needed fixing.
- **Written from live context, never from a compaction summary.** Compaction
  discards what it cannot score; the parent can score.
- **Front matter names the parent session id.** The parent session file is an
  artifact, not a context: archaeology stays one command away.

## Front matter

```
id: r-…            role: reviewer        engine: ED/Splash
parent_session: a1b2c3d4-…               cwd: ~/.tools/webuicat
scope: [09200fb, 662d673]                gate: "… -q -> 1109 OK"
sent_at_fill: 0.488                      deadline_s: 3600
```

## Who declares the measurement

Per call, not per role: the gate belongs to the repo under review, and the front
matter already makes `gate` a per-call field. `ask --measure "label::command"`,
repeatable, is the source of truth. With none declared the conductor may fall
back to a gate file the repo declares, and then **§4 stamps `inherited:
<path>`** — a command run from the repo under review is named in the record,
never inferred afterwards.

## Per-role RESULT shape (so a bad run fails at the boundary)

| role | RESULT must contain |
|---|---|
| reviewer | **every** finding, one line each: tier + `file:line` + what breaks + the fix; one verdict line |
| worker | files touched, gate command + result, every finding at every tier |
| scout | claims with a source each, and what was not found |
| tester | scenarios exercised, each with its observed result; verdict one of pass / fail / blocked |
| oracle | a recommendation as the verdict, a reason for it, and the measurement that would flip it |

The four tiers (`blocker`, `major`, `minor`, `trivial`) and what each means are
`profiles/reviewer.md`'s — this table names the **shape**, not the definition. The
conductor's `finish` validator checks the ROLE's shape — each row's grammar lives in
that role's shape program, named by `profiles/sd.json` — and never a count: a count is
a cap, and a cap is what drops the finding that round 2 would have fixed.

The conductor **validates the shape** before it tears ED down. A run that
returns prose with no verdict is a failed run, and catching that at the protocol
boundary — while ED is still up and one retry costs nothing — is far cheaper than
discovering it after the box has already switched back.

## The part that is really a linter

The reflex has a working precedent in another repo: webuicat's
`tests/test_doc_truth.py` tests its own prose — budgets, pointers that must
resolve, no long-cell essays. The same reflex applies here: a handoff is valid
when every section is present, every number carries a command, no diary markers
appear, and every pointer resolves. A protocol nobody validates is a convention
that rots.

A fenced heading is still a heading — the parse is fence-blind on purpose,
because compose must read exactly what the linter reads. The trap it costs: a
`#` shell comment inside a fence is a heading to the parser, and its words can
name a section (`# flash-NEXT …` reads as §6). So the duplicate refusal names
the fence when either of the two headings sits inside one — the parse stays
fence-blind; the unexplained refusal does not.
