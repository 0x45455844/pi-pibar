<!-- budget: ≤ 120 lines / 6 KB — read on demand by the P3 session whose task names it, never by every session
     At 57 / 3.2 KB → ok. Check: ~/.pi/scripts/doc-budget -->

# SD is watched, not headless

`tmux` is already how the main session runs (`tmux ls` → `pi: 1 windows
(attached)`). SD is a **window in that same session**, not a new session: SM's
window becomes a shell when EM dies, and that session is where you already are.

```sh
tmux new-window -d -t pi -n pibar -c <repo>        # no command: see below
tmux send-keys   -t pi:pibar "$LAUNCH" Enter       # drive it once ED is ready
tmux pipe-pane   -t pi:pibar -O 'cat >> <log>/sd.log'
tmux select-window -t pi:pibar                     # yours, any time
```

**Which window survives its process depends on how it was made** — the probe is
`tmux list-panes -F '#{pane_current_command} #{pane_start_command}'`. Here it
reads `node` with an *empty* start command: the pane's process is zsh and pi is
its child, so exiting pi returns the window to a prompt and the session lives
(`destroy-unattached off` too). `new-window '<cmd>'` is the opposite case — the
command *is* the pane process, and the window closes when it does.

So the conductor uses the **`send-keys` form on purpose**, not just for
survival but because it has to drive the window later. And SM's window surviving
is a feature: after EM is killed it is a live shell to print the resume line in.

## How the conductor knows SD is done

|  | how | cost |
|---|---|---|
| **A. you close it** | conductor waits for pi to exit *in* that window (the shell does not exit — watch `pane_current_command`, or have the launcher echo a sentinel) | zero new code; the human stays the one who ends GPU time |
| **B. SD says done** | a `finish({result})` tool in SD's tool list writes `RESULT`, validates it, exits pi | one small extension, and the trial gets auto-advance |
| C. poll for idle | pane unchanged for N seconds + last message is assistant text | guesses; a thinking model looks idle |

**A for the trial, B as the first upgrade** — and B is better than it looks,
because it *moves the shape check into the tool*: `finish` refuses a result with
no verdict line, in front of the delegate, which then fixes it in one turn while
ED is warm and the cost is nothing. An external regex can only fail the run
afterwards; a tool can argue with it while there is still something to argue
with. Deadline stays the conductor's job either way: warn in-pane
(`tmux display-message`) before it kills anything.

**SM's return is driven by RESULT, not by how SD ended**: valid RESULT → new
forward SM; none/invalid → relaunch the *parent* (`pi --session <id>`, id from
the handoff front matter) — it wrote the task, it triages.

## The one rule about interacting

Watching is free. **Typing is not** — the whole value of the delegate is that its
context is disjoint from the parent's, and that is what caught the `HANDOFF §2`
pointer the parent's own brief got wrong. Facts from the parent mid-run re-couple
the two contexts and quietly cancel the purchase. So:

- ✅ redirect *process*: "out of scope", "stop, re-read the scope", "you are out of turns"
- ❌ supply *facts*: "actually the cap is 144 244" — if the delegate cannot find
  it, that is a finding about the brief, and it should come back as one
