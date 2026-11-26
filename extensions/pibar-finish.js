/**
 * finish — the delegate's own "I am done" tool (spike P3, T3).
 *
 * SD is interactive in a tmux window, not `pi -p`, so nothing in the launch tells the
 * conductor when the work is over. This tool is what ends the leg: the delegate calls
 * it, the RESULT lands on disk, and the session shuts down. The window stays a shell
 * either way, so a delegate that never calls it is a deadline, not a hang.
 *
 * The reason it is a TOOL and not a poll on the pane: the shape check happens HERE, in
 * front of the delegate, while ED is warm and one more turn costs nothing. An external
 * regex can only fail the run afterwards, when the box has already switched back. So
 * this file refuses a verdict-less RESULT and says which line is wrong, and the
 * delegate fixes it in the same turn.
 *
 * It does NOT own the rule. `lib/result.py` does — the conductor asks the same program
 * at the boundary, because a file a hand typed never passed through this tool. Two
 * implementations of one shape is how a run ends up decided differently on the two
 * sides of a swap (pi-patchkit has that defect on the record as PK1).
 *
 * SD writes the FILE; `run` writes the RECORD. Nothing here touches the state file: a
 * fourth writer on a partition whose whole rule is one writer per byte would reopen
 * PB5, and a delegate that could edit its own verdict column is not a control.
 *
 * Loaded by the conductor's launch line (`--extension <this file>`), never declared in
 * settings.json — the M2 box never clones pibar, and absence beats a declaration.
 *
 * Env the conductor sets on the SD's command line:
 *   PIBAR_RESULT        the file to write (the request's RESULT path)
 *   PIBAR_RESULT_CHECK  the shape rule, lib/result.py
 *   PIBAR_PY            the python that runs it
 */

import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";

/** The sample the model is shown, exported so the suite can run the CONDUCTOR'S checker
 *  over it: a documented example the checker would reject is a tool that refuses the
 *  shape it tells the delegate to write. */
export const EXAMPLE = [
  "blocker | lib/state.py:84 | a fact appended after the terminal phase is read as history | refuse the append",
  "major | bin/pibar:612 | the log claims \"typed\" when send-keys failed | return the exit code",
  "minor | README.md:40 | the seam table names a variable that does not exist | name `PIBAR_SD_WINDOW`",
  "noted: the pane name is long, and that is fine",
  "VERDICT: safe to reintegrate once the blocker is fixed",
].join("\n");

/** Ask the one program that owns the shape. -> { ok, reasons, verdict, findings }. */
export function checkShape(text, env = process.env) {
  const checker = env.PIBAR_RESULT_CHECK;
  const py = env.PIBAR_PY || "python3";
  if (!checker) {
    return { ok: false, reasons: ["PIBAR_RESULT_CHECK is not set, so the shape cannot be checked"] };
  }
  const run = spawnSync(py, [checker, "check", "-"], { input: text, encoding: "utf8" });
  if (run.error) return { ok: false, reasons: [`cannot run the shape checker: ${run.error.message}`] };
  if (run.status !== 0) {
    return { ok: false, reasons: (run.stderr || "").split("\n").filter((line) => line.trim()) };
  }
  const [verdict = "", findings = "0"] = (run.stdout || "").trim().split("\x1f");
  return { ok: true, reasons: [], verdict, findings };
}

const SHAPE = [
  "The RESULT is the whole answer the main session will read, in this shape:",
  "- one line per finding, at every tier you can support: `tier | file:line | what breaks | the fix`,",
  "  tier one of blocker, major, minor, trivial. Nothing dropped for being small; nothing invented",
  "  to fill a number — a review with nothing wrong in it is a RESULT with no finding lines.",
  "- optional `noted:` lines for observations that are not defects.",
  "- exactly one line starting `VERDICT:` — safe to reintegrate, or the one thing that must happen first.",
  "This tool checks the shape and refuses it back to you, line by line, while the engine is still yours.",
].join("\n");

export default function pibarFinish(pi) {
  pi.registerTool({
    name: "finish",
    label: "Finish",
    description: [
      "End the delegate leg. Call this ONCE, when the review is done, with the full RESULT.",
      SHAPE,
      "Example:",
      EXAMPLE,
    ].join("\n\n"),
    promptSnippet: "End the delegate leg by handing the RESULT to the conductor",
    promptGuidelines: [
      "Use finish when the review is complete: the conductor forks the main session on the RESULT file, so a run that ends without calling finish returns the parent with nothing new.",
      "Never write the RESULT with the write tool: finish is the only path that validates the shape while the engine is still warm.",
    ],
    parameters: {
      type: "object",
      properties: {
        result: {
          type: "string",
          description: `The RESULT, verbatim, in the shape above.\n\n${SHAPE}`,
        },
      },
      required: ["result"],
      additionalProperties: false,
    },

    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const target = process.env.PIBAR_RESULT;
      const text = typeof params?.result === "string" ? params.result : "";
      const fail = (reasons) => ({
        content: [{ type: "text", text: reasons.join("\n") }],
        details: { written: false },
        isError: true,
      });

      if (!target) {
        return fail(["finish: PIBAR_RESULT is unset — this session was not launched as a delegate leg."]);
      }
      if (!text.trim()) return fail(["finish: the RESULT is empty."]);

      const shape = checkShape(text);
      if (!shape.ok) {
        return fail([
          "finish: refused, the RESULT is not in shape. Fix these lines and call finish again:",
          ...shape.reasons.map((reason) => `  - ${reason}`),
        ]);
      }
      if (existsSync(target)) {
        return fail([`finish: ${target} already exists — this leg already finished.`]);
      }

      // Rename, not write: the conductor polls this file, and a reader must never see
      // half a RESULT and call it a finished run.
      mkdirSync(dirname(target), { recursive: true });
      const tmp = `${target}.writing-${process.pid}`;
      writeFileSync(tmp, text.endsWith("\n") ? text : `${text}\n`);
      renameSync(tmp, target);

      // The pane's job is done; the conductor reads the file and forks the main session.
      // Interactive mode defers this until the turn settles, which is now.
      ctx?.shutdown?.();
      return {
        content: [{ type: "text", text: `RESULT written to ${target} (${shape.findings} findings). The leg is closing.` }],
        details: { written: true, path: target, verdict: shape.verdict, findings: Number(shape.findings) },
      };
    },
  });
}
