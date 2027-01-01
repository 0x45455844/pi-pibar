/**
 * the return keeps the SM's thinking level.
 *
 * A SM started at a non-default level (qwen4 at `low` against a `high` default)
 * cold-prefills on the return when the bare resume lands on the default: the
 * request identity drifts and the SSD cache chunk does not match. So `ask`
 * records the level pi reports for the command (`$PI_REASONING_LEVEL`) as
 * `parent.thinking`, and the reopen re-applies it as `--thinking` — every
 * round, re-recorded, never carried over from a previous leg.
 *
 * A shard of the conductor suite — see conductor-harness.mjs for the setup and the seams.
 */

import { test } from "node:test";
import {
  assert, existsSync, readFileSync, join,
  EM, home, serve, callsText,
  pibar, requestId, readState, writeState, readLog, resetHome,
} from "./conductor-harness.mjs";

test("the return re-applies the SM's thinking level from the ask, every round", async () => {
  const id = requestId((await pibar(["ask"], { env: { PI_REASONING_LEVEL: "low" } })).stdout);
  assert.equal(readState(id).parent.thinking, "low",
    "the level pi reported for the ask is what the record carries");
  // The preview is the line the record will carry: it names the level too.
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1 --thinking low   # the parent resumed on the main leg — the message rides state\/return\/msg\.sess-parent-1   # cwd=/,
    "the ask preview shows the return with its thinking level");

  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(callsText(), /^tmux send-keys -t pi:@1 -l pi --session sess-parent-1 --thinking low$/m,
    "the typed return carries --thinking low — still bare of a message");
  assert.match(readLog(id), /RESUME  pi --session sess-parent-1 --thinking low   # cwd=/);
  const msgFile = join(home, "state", "return", "msg.sess-parent-1");
  assert.ok(existsSync(msgFile), "the message still rides the file, not the line");
  assert.match(readFileSync(msgFile, "utf8"), /^The delegate leg left no RESULT/);

  // Next round, the SM switched level: the return follows the NEW ask, not
  // the previous leg's record.
  resetHome();
  serve(EM);
  const id2 = requestId((await pibar(["ask"], { env: { PI_REASONING_LEVEL: "high" } })).stdout);
  assert.equal(readState(id2).parent.thinking, "high");
  assert.equal((await pibar(["run", id2])).status, 0);
  assert.match(callsText(), /^tmux send-keys -t pi:@1 -l pi --session sess-parent-1 --thinking high$/m,
    "a level changed between rounds returns as changed");
});

test("no level reported at the ask leaves the return bare, as before", async () => {
  // The harness env names no PI_REASONING_LEVEL: an ask outside pi, or with
  // session env exposure off, has nothing to record — and pibar invents none.
  const id = requestId((await pibar(["ask"])).stdout);
  assert.ok(!readState(id).parent.thinking, "an unreported level records nothing");
  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(callsText(), /^tmux send-keys -t pi:@1 -l pi --session sess-parent-1$/m,
    "no recorded level, no --thinking: pi's own restore decides");
});

test("a level pi does not accept records nothing and types no flag", async () => {
  const id = requestId((await pibar(["ask"], { env: { PI_REASONING_LEVEL: "banana" } })).stdout);
  assert.ok(!readState(id).parent.thinking, "a foreign value is not a level");
  assert.equal((await pibar(["run", id])).status, 0);
  assert.doesNotMatch(callsText(), /--thinking/,
    "a bogus recorded value never lands on the resume line");
  assert.match(callsText(), /^tmux send-keys -t pi:@1 -l pi --session sess-parent-1$/m);
});

test("the sid-less --continue return carries the recorded level ahead of its message", async () => {
  const id = requestId((await pibar(["ask"], { env: { PI_REASONING_LEVEL: "low" } })).stdout);
  // A record with no parent session (older or hand-edited): the return falls
  // to --continue, and the level still rides the line.
  const rec = readState(id);
  rec.parent.session_id = "";
  writeState(id, rec);
  assert.equal((await pibar(["run", id])).status, 0);
  assert.match(callsText(), /tmux send-keys -t pi:@1 -l pi --continue --thinking low .*delegate.*RESULT/,
    "the flag precedes the message the --continue form keeps on the line");
  assert.equal(existsSync(join(home, "state", "return")), false,
    "no session id, no msg file — the level is the only thing the line gains");
});
