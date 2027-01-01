/**
 * finish — the delegate's own "I am done" tool.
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
 * It does NOT own the rule. The role's shape program does — the profile declares it
 * (`shape` in `profiles/sd.json`), the conductor resolves it onto the launch line, and
 * the conductor asks the SAME program at the boundary, because a file a hand typed
 * never passed through this tool. Two implementations of one shape is how a run ends
 * up decided differently on the two sides of a swap (pi-patchkit has that defect too).
 *
 * SD writes the FILE; `run` writes the RECORD. Nothing here touches the state file: a
 * fourth writer on a partition whose whole rule is one writer per byte would reopen
 * what the partition keeps shut, and a delegate that could edit its own verdict
 * column is not a control.
 *
 * Loaded by the conductor's launch line (`--extension <this file>`), never declared in
 * settings.json — a box that never clones pibar still has no declaration, and
 * absence beats a declaration.
 *
 * Env the conductor sets on the SD's command line:
 *   PIBAR_RESULT        the file to write (the request's RESULT path)
 *   PIBAR_RESULT_CHECK  the role's shape rule (lib/result.py for the reviewer; the
 *                       profile declares it per role, resolved once into the record)
 *   PIBAR_PY            the python that runs it
 */

import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";

/** Ask the shape program for the two documented texts — the shape description and the
 *  example — so what the delegate is SHOWN and what the checker ENFORCES are one file
 *  and cannot drift: a worker leg is never shown the reviewer's sample, and a sample
 *  the checker would reject is a tool that refuses the shape it tells the delegate to
 *  write. Never throws: a program that cannot answer is a refusal the execute path
 *  repeats, not a crash at load — the tool still registers, and finish still fails
 *  CLOSED without a readable shape. */
export function shapeDocs(env = process.env) {
  const checker = env.PIBAR_RESULT_CHECK;
  const py = env.PIBAR_PY || "python3";
  if (!checker) {
    return { ok: false, describe: "", example: "",
             reasons: ["PIBAR_RESULT_CHECK is not set, so the shape cannot be read"] };
  }
  const ask = (verb) => {
    const run = spawnSync(py, [checker, verb], { encoding: "utf8" });
    if (run.error || run.status !== 0) return null;
    return (run.stdout || "").replace(/\s+$/, "");
  };
  const describe = ask("describe");
  const example = ask("example");
  if (describe === null || example === null) {
    return { ok: false, describe: "", example: "",
             reasons: [`the shape program ${checker} cannot answer describe/example`] };
  }
  return { ok: true, describe, example, reasons: [] };
}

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

export default function pibarFinish(pi) {
  const docs = shapeDocs();
  // The shape and the sample are the ROLE's, asked of the program the profile named.
  // A program that cannot answer documents nothing: the tool registers, and finish
  // refuses every RESULT until the shape is readable again (execute fails closed).
  const shape = docs.ok ? docs.describe
    : "The role's shape program could not be read, so finish refuses every RESULT. "
      + "The leg's shape declaration is broken — fix it and relaunch.";
  pi.registerTool({
    name: "finish",
    label: "Finish",
    description: [
      "End the delegate leg. Call this ONCE, when the task is done, with the full RESULT.",
      shape,
      docs.ok ? `Example:\n\n${docs.example}` : "",
      "This tool checks the shape and refuses it back to you, line by line, while the engine is still yours.",
    ].filter(Boolean).join("\n\n"),
    promptSnippet: "End the delegate leg by handing the RESULT to the conductor",
    promptGuidelines: [
      "Use finish when the task is complete: the conductor forks the main session on the RESULT file, so a run that ends without calling finish returns the parent with nothing new.",
      "Never write the RESULT with the write tool: finish is the only path that validates the shape while the engine is still warm.",
    ],
    parameters: {
      type: "object",
      properties: {
        result: {
          type: "string",
          description: `The RESULT, verbatim, in the shape above.\n\n${shape}`,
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
