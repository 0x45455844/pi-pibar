/**
 * Runaway guard — every pi session AND delegate children.
 *
 * Measured 9 Nov (pi-home history: the `scout-thinking-runaway` spike under
 * `agent/spikes/`, since deleted — `git log --diff-filter=D -- agent/spikes/` in
 * `0x45455844/pi-home` recovers it): a local reasoning model can spend
 * the ENTIRE output-token budget on thinking and stop with `stopReason:
 * "length"` while its content is only thinking blocks — no text, no tool call.
 * Pi's agent loop treats that as a natural end (no tool calls pending), print
 * mode exits 0, and the turn/description dies with no answer (in delegates:
 * `missing_terminal_answer` after 25+ minutes and zero work product). Pi's own
 * length recovery (`isRecoverableLength`) only compact-and-retries length stops
 * whose output is BELOW the cap, so a full-budget runaway — output exactly at
 * `maxTokens` — is never retried.
 *
 * This extension turns that dead end back into a turn: at the `turn_end`
 * boundary it appends a hidden `custom_message` nudge and asks Pi for one
 * continuation, bounded to MAX_CONTINUATIONS per process so a model that keeps
 * running away still settles (and then fails with a named cause instead of
 * looping forever).
 *
 * Measured 10 Nov (7/7 deaths, pi-home history: the
 * `worker-terminal-answer-deaths` spike, same place, since deleted):
 * a nudge that leaves the thinking level alone never worked — the next
 * completion thought again and said nothing, every time. So the nudge now drops
 * reasoning to "off" for the continuation. The trap this avoids: the nudge
 * arrives AFTER the budget is gone, to a context the model cannot stop chewing,
 * so it must remove the thing that chews rather than ask politely.
 *
 * Who loads it, and who must not:
 * - delegate children: pibar's reviewer profile (`profiles/sd.json`) names this
 *   file by path; the leg launches with `--no-extensions`, so the profile's path
 *   is the ONLY thing that loads it into a leg.
 * - NOT the `pi.extensions` manifest, and that is load-bearing: pibar is declared
 *   in the box's `settings.json`, so a manifest entry would load this guard into
 *   every human session on the box. A human session that ends on thinking is the
 *   user watching their own screen; the guard exists because nobody watches a leg.
 * It has NO runtime imports (the Pi types are type-only), so it loads anywhere.
 * Loaded at session start only: after editing, /reload or a new session.
 *
 * The profile path is relative to the profile file and resolved by `profile.py`;
 * a profile naming a missing extension is pi's error at launch, not a silent skip.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_CONTINUATIONS = 2;

const NUDGE =
  "Your last response ended with only internal thinking — no text and no tool call — so no work happened and the run would end here. Do not re-plan the task. Internal reasoning is switched off for this turn: respond now, in plain text, with exactly one concrete next step: a single tool call, or — if the work is done — the final report.";

export default function sessionRunawayGuard(pi: ExtensionAPI): void {
  let continuations = 0;

  pi.on("turn_end", async (event) => {
    if (event.outcome !== "completed") return;
    if (event.toolResults.length > 0) return;
    const message = event.message;
    if (message.role !== "assistant") return;
    // A length stop with text is a truncated-but-answerable turn; Pi's own
    // paths and the delegator's truncation handling cover it. Only a response
    // with nothing actionable in it ends the run silently.
    if (message.stopReason !== "length" && message.stopReason !== "stop") return;
    const actionable = message.content.some(
      (part) => part.type === "text" || part.type === "toolCall",
    );
    if (actionable) return;
    if (continuations >= MAX_CONTINUATIONS) return;
    continuations += 1;
    // Reasoning is what ate the budget, so buy the continuation without it.
    // `setThinkingLevel` writes agent state that the next request reads, and
    // "off" is a supported level for every reasoning model unless the catalogue
    // maps it to null; a model that ignores the flag is no worse off than before.
    pi.setThinkingLevel("off");
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message",
          customType: "session-runaway-guard",
          content: NUDGE,
          display: false,
        },
      ],
      continue: true,
    };
  });
}
