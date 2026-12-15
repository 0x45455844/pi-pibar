/**
 * pibar-stop — the polite self-stop agent (PM3.e).
 *
 * SM's close used to be a keystroke AT pi: one ctrl+D and a poll of
 * `pane_current_command`, blind to the two states that swallow it (a held tmux
 * mode, and text in pi's editor where C-d deletes instead of exiting). The
 * keystroke cannot be made to see either — the editor is not observable from
 * outside the process. So the stop stops being a keystroke: pibar ASKS pi to
 * exit, and pi exits itself, politely.
 *
 * The contract is four files under `$PIBAR_HOME/state/stop/`, each keyed by the
 * session id the conductor recorded at ask time — the keying is what makes the
 * agent inert in every session that was never asked:
 *
 *   agent.<sid>     registration, written at session_start: the conductor's
 *                   proof the agent is loaded for THIS session. Absent -> the
 *                   conductor falls back to its keystroke path.
 *   request.<sid>   the sentinel: the conductor asks THIS session to stop.
 *                   { "id": <request id>, "wait_s": <settle bound> }. Consumed
 *                   (renamed .consumed) before any work, so two polls cannot
 *                   stop the session twice.
 *   draft.<sid>     the sidecar: the editor text, saved before the stop (and
 *                   by the shutdown handler on ANY shutdown, which makes even
 *                   pi's built-in SIGTERM path draft-safe). Restored into the
 *                   editor at the next session_start — the draft survives the
 *                   whole swap, which no kill can offer.
 *   response.<sid>  the answer the conductor reads to name what it observed:
 *                   { "state": "stopped" | "busy", ... }. `busy` at the bound
 *                   is a refusal: pi was mid-generation, the agent waited, and
 *                   the conductor names it instead of guessing.
 *
 * Doctrine this file keeps:
 *   - The gesture is pi's OWN exit (`ctx.shutdown()`), the same call SD's
 *     `finish` tool has used since T3 — no new exit path, one mechanism, two
 *     callers.
 *   - The busy wait rides `agent_settled`, not `agent_end`: pi may retry,
 *     compact and retry, or run queued messages after `agent_end`, so
 *     `agent_end` is not an idle signal.
 *   - Nothing here guesses at pi. What the agent observes it writes to the
 *     response; what it cannot observe it does not claim.
 *
 * Loaded globally (~/.pi/agent/extensions), so every interactive session on
 * the box carries the poller; the sentinel is addressed by session id, so a
 * session acts only on a request written FOR it. SD carries it too (C25): the
 * conductor's launch line loads it by explicit -e path — --no-extensions drops
 * discovery, never -e — so the delegate's departure is draft-safe and
 * settle-bounded as well, on the one protocol both legs speak.
 */

import {
  existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The poll cadence of the sentinel check, ms. The conductor's own POLL_S is
 *  2s; the agent polls finer because its wait is cheap (one stat) and the
 *  request-to-stop latency is the leg's dead time. */
export const POLL_MS_DEFAULT = 1000;

/** The settle bound used when a request carries no wait_s. Same magnitude as
 *  READY_S: a turn is bounded work, and a box that turns slower tunes it. */
export const WAIT_S_DEFAULT = 120;

/** Where the four files live. The same root pibar resolves (PIBAR_HOME, with
 *  the same default) — SM's pi is not launched by pibar, so the root cannot
 *  ride an env the conductor sets; it is derived, and the derivation is this
 *  one function, pinned against the conductor's own default in the suite. */
export function stopDir(env = process.env) {
  const home = env.PIBAR_HOME || join(homedir(), "Library", "Application Support", "pibar");
  return join(home, "state", "stop");
}

const atomicWrite = (file, text) => {
  const tmp = `${file}.writing-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
};

/**
 * The whole agent minus pi: every rule the suite pins lives here, on injected
 * seams. The pi wiring at the bottom of the file is thin on purpose.
 *
 *   sessionId       the recorded session id the files are keyed by
 *   dir             the stop directory
 *   getEditorText   () -> string, "" when the editor is not observable
 *   setEditorText   (text) -> void, ABSENT when the editor is not observable
 *   shutdown        () -> void, pi's own graceful exit
 *   notify          (msg) -> void, best effort, may be a no-op
 *   now / sleep     the clock and the wait; the suite injects fast ones
 *   pollMs          the sentinel cadence
 */
export function createStopAgent({
  sessionId, dir,
  getEditorText, setEditorText, shutdown, notify = () => {},
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollMs = POLL_MS_DEFAULT,
}) {
  const agentFile = join(dir, `agent.${sessionId}`);
  const requestFile = join(dir, `request.${sessionId}`);
  const draftFile = join(dir, `draft.${sessionId}`);
  const responseFile = join(dir, `response.${sessionId}`);

  let busy = false;
  let timer = null;
  let stopped = false; // set by shutdownAll: no poller after this session ends

  const saveDraft = () => {
    const text = getEditorText ? getEditorText() : "";
    if (!text) return null; // an empty editor owes no file, and never clobbers one
    atomicWrite(draftFile, text);
    return draftFile;
  };

  const writeResponse = (obj) => {
    try { atomicWrite(responseFile, `${JSON.stringify(obj)}\n`); } catch { /* the conductor's bound still answers */ }
  };

  /** One poll pass, and the entire stop protocol. Exported on the agent so the
   *  suite drives it directly; the interval calls the same function. */
  const checkRequest = async () => {
    if (stopped || !existsSync(requestFile)) return;
    // Claim before work: read, then rename, so a second pass (or a second
    // conductor) cannot run the protocol twice on one request.
    let req;
    try {
      req = JSON.parse(readFileSync(requestFile, "utf8"));
    } catch {
      req = {}; // a malformed sentinel is still a request to stop; the bound is the default
    }
    renameSync(requestFile, `${requestFile}.consumed`);

    const waitS = typeof req.wait_s === "number" && req.wait_s >= 0 ? req.wait_s : WAIT_S_DEFAULT;
    const draft = saveDraft();

    if (busy) {
      // The turn is in flight. pi exits BETWEEN thoughts, so the wait is for
      // `agent_settled` — the only signal that pi will not continue running —
      // up to the bound. Past it this is a refusal, named, and no exit is
      // forced: closing a session mid-thought is the guess PM3.e exists to
      // remove, not to move.
      const deadline = now() + waitS * 1000;
      while (busy && now() < deadline) await sleep(pollMs);
      if (busy) {
        writeResponse({ state: "busy", request_id: req.id ?? null, waited_s: waitS });
        notify(`pibar-stop: the turn did not settle within ${waitS}s — not stopping`);
        return;
      }
    }

    writeResponse({ state: "stopped", request_id: req.id ?? null, draft: draft ?? null });
    notify("pibar-stop: the conductor asked for this session to stop — closing politely");
    if (shutdown) shutdown();
  };

  return {
    /** session_start: register, restore a saved draft, check once (a request
     *  may predate the session), then poll. Idempotent — a reload replaces,
     *  never stacks. */
    start() {
      stopped = false; // a start after a shutdown revives: pi's reload builds a new
                       // instance, but a reused one must not stay dead
      mkdirSync(dir, { recursive: true });
      atomicWrite(agentFile, `${JSON.stringify({ pid: process.pid })}\n`);

      // The draft comes back to the editor it left. Consumed only when the
      // restore actually ran: print mode has no editor, and a draft dropped
      // there would be lost, not delivered.
      if (setEditorText && existsSync(draftFile) && statSync(draftFile).size > 0) {
        try {
          setEditorText(readFileSync(draftFile, "utf8"));
          renameSync(draftFile, `${draftFile}.restored`);
          notify("pibar-stop: a draft saved at the last stop is back in the editor");
        } catch { /* a failed restore leaves the draft on disk for the next one */ }
      }

      if (timer) clearInterval(timer);
      timer = setInterval(() => { checkRequest().catch(() => {}); }, pollMs);
      checkRequest().catch(() => {});
    },

    /** The busy flag: agent_start sets it, agent_settled clears it. NOT
     *  agent_end — pi may retry, compact, or run queued messages after it. */
    setBusy(v) { busy = Boolean(v); },

    /** session_shutdown: the poller dies, and ANY shutdown with text in the
     *  editor leaves it in the sidecar — quit, reload, SIGTERM alike. */
    shutdownAll() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      try { saveDraft(); } catch { /* a shutdown owes no diagnostics */ }
    },

    // Seams the suite reads.
    _paths: { agentFile, requestFile, draftFile, responseFile },
    _checkRequest: checkRequest,
  };
}

export default function pibarStop(pi) {
  let agent = null;
  const dir = stopDir();

  pi.on("session_start", (_event, ctx) => {
    const sid = ctx.sessionManager?.getSessionId?.();
    if (!sid) return; // no session to key on: the agent is inert, as designed
    const ui = ctx.ui;
    const observable = ctx.hasUI && typeof ui?.getEditorText === "function";
    agent = createStopAgent({
      sessionId: sid,
      dir,
      getEditorText: observable ? () => ui.getEditorText() : () => "",
      setEditorText: observable && typeof ui.setEditorText === "function"
        ? (text) => ui.setEditorText(text) : undefined,
      shutdown: () => ctx.shutdown?.(),
      notify: (msg) => { try { ui?.notify?.(msg, "info"); } catch { /* a notice is never load-bearing */ } },
    });
    agent.start();
  });

  pi.on("agent_start", () => agent?.setBusy(true));
  pi.on("agent_settled", () => agent?.setBusy(false));
  pi.on("session_shutdown", () => { agent?.shutdownAll(); agent = null; });
}