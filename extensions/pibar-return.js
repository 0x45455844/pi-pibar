/**
 * pibar-return — the warm-return injector (C11).
 *
 * The cold class is the message-carrying resume: `pi --session <id> 'msg'` renders its
 * history unlike the birth process's live streaming, so the resumed parent's first
 * request misses the prefix the cache holds — measured: the cold resume matched only
 * the shared head, while a BARE resume came back warm. The fix splits the resume in
 * two: the conductor types the bare line, and the message rides in a file for this
 * agent to inject once the session is up.
 *
 * The contract is two files under `$PIBAR_HOME/state/return/`, keyed by the session id
 * the conductor recorded at ask time — the keying is what makes the agent inert in
 * every session that was never asked to carry a message:
 *
 *   msg.<sid>       the message, written by the conductor before the resume line is
 *                   delivered (plain text, one message per file). Consumed (renamed
 *                   .consumed) before the injection runs, so a second pass — a reload,
 *                   a second agent on one directory — cannot inject it twice.
 *   response.<sid>  the answer: { "state": "injected" | "followUp" | "failed", ... }.
 *                   Nothing polls it; it is the record of what the agent did, for the
 *                   log and for archaeology.
 *
 * The delay is the design, not a hedge: the injection lands ~3 s after session_start,
 * once the resumed session is up, so the first request it triggers is the one the
 * warm-return gate (`lib/session.py warm-return`) reads. A session busy at the moment
 * of injection — the operator typed ahead — takes the message as a `followUp`, queued
 * to land when the turn in flight finishes; nothing is dropped and nothing steers.
 *
 * Doctrine this file keeps (the stop agent's, PM3.e):
 *   - Sid-keyed files: a session acts only on a message written FOR it.
 *   - Claim before work: rename, then inject — a malformed or empty message is still
 *     claimed, and the response says what happened; a guess is never made in its place.
 *   - Nothing here guesses at pi. What the agent observes it writes to the response;
 *     what it cannot observe it does not claim.
 *
 * Loaded globally (~/.pi/agent/extensions), like the stop agent; the SD launch line
 * carries --no-extensions, so the delegate leg is unaffected by construction.
 */

import {
  existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The injection delay after session_start, ms. The resume is bare, so nothing else
 *  is in flight at that moment; the delay lets the session stand up before the first
 *  injected request asks. The suite injects a fast one. */
export const INJECT_DELAY_MS_DEFAULT = 3000;

/** Where the two files live. The same root pibar resolves (PIBAR_HOME, with the
 *  same default) — the resumed pi is not launched by pibar, so the root cannot ride
 *  an env the conductor sets; it is derived, and the derivation is this one function,
 *  pinned against the conductor's own default in the suite. */
export function returnDir(env = process.env) {
  const home = env.PIBAR_HOME || join(homedir(), "Library", "Application Support", "pibar");
  return join(home, "state", "return");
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
 *   dir             the return directory
 *   sendUserMessage (content, options) -> void|Promise, pi's own sendUserMessage
 *   notify          (msg) -> void, best effort, may be a no-op
 *   now             the clock; the suite injects a fake one
 *   delayMs         the session_start-to-injection delay
 */
export function createReturnAgent({
  sessionId, dir,
  sendUserMessage,
  notify = () => {},
  now = () => Date.now(),
  delayMs = INJECT_DELAY_MS_DEFAULT,
}) {
  const msgFile = join(dir, `msg.${sessionId}`);
  const responseFile = join(dir, `response.${sessionId}`);

  let busy = false;
  let timer = null;
  let stopped = false; // set by shutdownAll: no injection after this session ends

  const writeResponse = (obj) => {
    try { atomicWrite(responseFile, `${JSON.stringify(obj)}\n`); } catch { /* the record is a courtesy */ }
  };

  /** One injection, and the entire return protocol. Exported on the agent so the
   *  suite drives it directly; the timer calls the same function. */
  const inject = async () => {
    timer = null;
    if (stopped) return;
    // A message for THIS session, or nothing to do: the file may be gone because a
    // concurrent pass claimed it, or because no leg ever wrote one.
    if (!existsSync(msgFile)) return;
    let text;
    try {
      text = readFileSync(msgFile, "utf8").replace(/\s+$/, "");
    } catch {
      return; // unreadable is not a message to deliver
    }
    // Claim before work: rename, so a reload or a second agent on one directory
    // cannot inject the same message twice. An empty or malformed message is still
    // claimed — the response says what happened, and no guess takes its place.
    try {
      renameSync(msgFile, `${msgFile}.consumed`);
    } catch {
      return; // another pass claimed it first
    }
    const followUp = busy;
    try {
      if (followUp) await sendUserMessage(text, { deliverAs: "followUp" });
      else await sendUserMessage(text);
      writeResponse({
        state: followUp ? "followUp" : "injected",
        at_ms: now(),
        msg_bytes: Buffer.byteLength(text),
      });
      notify(followUp
        ? "pibar-return: the session was busy — the conductor's message is queued as a follow-up"
        : "pibar-return: the leg ended — the conductor's message is in");
    } catch (err) {
      writeResponse({ state: "failed", at_ms: now(), error: String((err && err.message) || err) });
    }
  };

  return {
    /** session_start: check once for a message written for THIS session before the
     *  resume line was delivered, and schedule the injection. Idempotent — a reload
     *  replaces the pending timer, it never stacks one. */
    start() {
      stopped = false; // a start after a shutdown revives: pi's reload builds a new
                       // instance, but a reused one must not stay dead
      mkdirSync(dir, { recursive: true });
      if (timer) clearTimeout(timer);
      timer = existsSync(msgFile)
        ? setTimeout(() => { inject().catch(() => {}); }, delayMs)
        : null;
    },

    /** The busy flag: agent_start sets it, agent_settled clears it. NOT
     *  agent_end — pi may retry, compact, or run queued messages after it. */
    setBusy(v) { busy = Boolean(v); },

    /** session_shutdown: the pending injection dies with the session. */
    shutdownAll() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },

    // Seams the suite reads.
    _paths: { msgFile, responseFile },
    _inject: inject,
  };
}

export default function pibarReturn(pi) {
  let agent = null;
  const dir = returnDir();

  pi.on("session_start", (_event, ctx) => {
    const sid = ctx.sessionManager?.getSessionId?.();
    if (!sid) return; // no session to key on: the agent is inert, as designed
    const ui = ctx.ui;
    agent = createReturnAgent({
      sessionId: sid,
      dir,
      sendUserMessage: (content, options) => pi.sendUserMessage(content, options),
      notify: (msg) => { try { ui?.notify?.(msg, "info"); } catch { /* a notice is never load-bearing */ } },
    });
    agent.start();
  });

  pi.on("agent_start", () => agent?.setBusy(true));
  pi.on("agent_settled", () => agent?.setBusy(false));
  pi.on("session_shutdown", () => { agent?.shutdownAll(); agent = null; });
}
