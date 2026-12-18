/**
 * Run: node --experimental-strip-types --no-warnings tests/runaway-guard.test.mjs
 *
 * Unit tests for the runaway guard (extensions/session-runaway-guard.ts): the
 * failure is a thinking-only length stop ending the agent loop with no answer
 * (measured 9 and 10 Nov; pi-home history — the two `agent/spikes/` runaway spikes, since deleted); the guard turns it into one bounded
 * continuation with a nudge.
 */
import assert from "node:assert/strict";
import test from "node:test";

import sessionRunawayGuard from "../extensions/session-runaway-guard.ts";

function load() {
  const handlers = new Map();
  // The stub has to carry every API the guard touches. Since e48579d the guard also calls
  // `setThinkingLevel("off")` before it buys a continuation (reasoning is what ate the budget), and
  // a stub without that method made the whole suite die on `TypeError` — red for a reason that was
  // the stub's, not the guard's. Recorded, so the switch is asserted rather than assumed.
  const levels = [];
  const pi = {
    on(name, handler) {
      handlers.set(name, handler);
    },
    setThinkingLevel(level) {
      levels.push(level);
    },
  };
  sessionRunawayGuard(pi);
  const turnEnd = handlers.get("turn_end");
  assert.ok(turnEnd, "extension registers a turn_end handler");
  return { turnEnd, levels };
}

function turnEvent(message, overrides = {}) {
  return {
    type: "turn_end",
    turnIndex: 3,
    message,
    toolResults: [],
    messageEntryId: "m1",
    toolResultEntryIds: [],
    outcome: "completed",
    entries: [],
    ...overrides,
  };
}

const runaway = {
  role: "assistant",
  stopReason: "length",
  content: [{ type: "thinking", thinking: "…16k tokens of planning…" }],
};

test("thinking-only length stop requests one bounded continuation with a nudge", async () => {
  const { turnEnd, levels } = load();
  const result = await turnEnd(turnEvent(runaway), {});
  assert.equal(result.continue, true);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].type, "custom_message");
  assert.equal(result.entries[0].customType, "session-runaway-guard");
  assert.equal(result.entries[0].display, false);
  assert.match(result.entries[0].content, /no work happened/);
  // The nudge is worthless if the next turn thinks again: the second pass burns the same budget.
  assert.deepEqual(levels, ["off"], "the continuation is bought with reasoning switched off");
});

test("the nudge chains entries already proposed by earlier handlers", async () => {
  const { turnEnd } = load();
  const prior = { type: "custom", customType: "other", data: 1 };
  const result = await turnEnd(turnEvent(runaway, { entries: [prior] }), {});
  assert.deepEqual(result.entries.map((entry) => entry.customType), ["other", "session-runaway-guard"]);
});

test("continuations are bounded, then the child settles and fails with a named cause", async () => {
  const { turnEnd, levels } = load();
  assert.ok(await turnEnd(turnEvent(runaway), {}));
  assert.ok(await turnEnd(turnEvent(runaway), {}));
  assert.equal(await turnEnd(turnEvent(runaway), {}), undefined);
  // Two, never three: each continuation is a full-budget pass on a model that just proved it cannot
  // stop, which is why the bound is the guard's whole cost control.
  assert.deepEqual(levels, ["off", "off"]);
});

test("thinking-only STOP (empty completion) is caught too", async () => {
  const { turnEnd } = load();
  const result = await turnEnd(
    turnEvent({ role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "…" }] }),
    {},
  );
  assert.equal(result.continue, true);
});

test("normal turns are left alone", async () => {
  const { turnEnd, levels } = load();
  const cases = [
    // Text answer: done.
    turnEvent({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "report" }] }),
    // Length-truncated but with text: the delegator's truncation path covers it.
    turnEvent({ role: "assistant", stopReason: "length", content: [{ type: "text", text: "partial" }] }),
    // Tool-use turn: natural continuation.
    turnEvent({ role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "t", name: "bash", arguments: {} }] }),
    // Length stop whose truncated tool calls were failed: tool results continue the loop.
    turnEvent({ role: "assistant", stopReason: "length", content: [{ type: "thinking", thinking: "x" }] }, {
      toolResults: [{ role: "toolResult", toolCallId: "t", content: [], isError: true }],
    }),
    // Error outcome is a hard exit, not this guard's business.
    turnEvent({ role: "assistant", stopReason: "error", content: [] }, { outcome: "error" }),
    // Non-assistant messages never end a run by themselves.
    turnEvent({ role: "user", content: [{ type: "text", text: "hi" }] }),
  ];
  for (const event of cases) {
    assert.equal(await turnEnd(event, {}), undefined, JSON.stringify(event.message));
  }
  // Touching the thinking level on a healthy turn would silently downgrade every normal delegate.
  assert.deepEqual(levels, [], "a turn that needs no rescue never moves the thinking level");
});
