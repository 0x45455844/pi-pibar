/**
 * The fake engine the pibar suite talks HTTP to.
 *
 * In-process, on an ephemeral port, so the conductor exercises its REAL request
 * path — bearer key, /v1/models, /status, /v1/chat/completions — instead of a
 * stubbed curl. What the "engine" serves is a file: `<stateDir>/<port>` holds the
 * model id, and an empty or missing file means nothing answers. That is the same
 * fact `tests/fake-bin/splash-ctl` mutates, so the ctl verb and the served id can
 * never disagree — which is the pair of lies this suite would otherwise be built
 * on.
 *
 * Knobs, all files in the state directory:
 *   busy          non-empty -> /status reports an active request (the pre-flight gate) AND
 *                             POST /v1/memory/release answers 409: one fact — a request is in
 *                             service — and the two routes that know it say the same thing.
 *   busy-<port>             -> the same, for ONE engine: the shape of a leg whose EM is
 *                             mid-turn while its ED sits idle.
 *   no-weights    present   -> /status carries NO `weights` block and the release route 404s:
 *                             an engine without the PM1.c door, which is a different answer
 *                             from one that has it and says no.
 *   no-status-<port>      -> /status answers 404 for ONE engine: an engine with no status
 *                             route at all. The models route answers, so the leg gate finds
 *                             its id and then discovers nobody can say whether it is mid-turn.
 *   released-<port>         -> the weights are released. WRITTEN by POST /v1/memory/release
 *                             and removed by nothing but the suite: the real engine restores
 *                             on the next GENERATION request, and this fake serves no
 *                             generation route, so a case that wants the weights back takes
 *                             the marker away. That is the restore, scripted, and it is why
 *                             the exit rule cannot prove `resident` by asking the port.
 *   release-hits            -> one line per POST /v1/memory/release, whatever it answered:
 *                              the counter a case counts to prove a refusal was not polled.
 *   restoring-<port>        -> a restore is under way (both flags true on the real engine).
 *   dies-<port>   integer   -> answer that many ready reads, then stop answering: the
 *                              process died AFTER it was ready. Armed by a MAIN-leg start
 *                              (tests/fake-bin/splash-ctl) and spent when it fires.
 *
 * There is no chat-completions route: the conductor stopped making a request of its own
 * when the dummy turn became a delegate leg, and a route nobody calls is a route whose
 * bugs nobody finds. `/v1/models` deliberately does NOT restore the weights: on the real
 * server that route is answered by the frontend from app config and never reaches the
 * engine, which is the trap docs/transition.md names — a probe of the models route reports a
 * released engine as restored, so `weights` is read from `/status` and nowhere else.
 *
 * TIERS (EM1.a, docs/engines.md). `opts.tier` is the engine shape the loop provisions:
 *   tier 0 readable  — models + /status, NO release door; the shape of an HTTP-only engine
 *                     (OMLX-like, remote splash). Tier 0 is what a box that cannot unload is.
 *   tier 1 restart   — tier 0 + a sibling ctl with up/stop/restart; the release door is still
 *                     absent, because tier 1 cannot give weights back (the door is tier 2).
 *   tier 2 unload    — tier 1 + the release door (the default, the existing shape: splash-like).
 * Tier < 2: /status carries NO `weights` block (a doorless engine and a door that says no are
 * two answers) and POST /v1/memory/release 404s with the same `no route` an unrouted call gets.
 */
import http from "node:http";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KEY = "fakekey";

const read = (file) => {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
};

export function startFakeEngine(stateDir, bindPort = 0, opts = {}) {
  const tier = opts.tier ?? 2;
  const served = () => read(join(stateDir, String(server.address().port)));
  const here = (name) => join(stateDir, `${name}-${server.address().port}`);
  // The killer, routed through one function so a die fires on ANY route a probe
  // asks — the real engine dies on any ready read, not just the models route.
  const consumeDie = () => {
    const marker = join(stateDir, `dies-${server.address().port}`);
    const armed = read(marker);
    if (!armed) return;
    const left = Number(armed) - 1;
    // The marker is spent once it fires: a case that starts a second engine would
    // otherwise inherit a stale one and get an unexplained death later.
    if (left <= 0) {
      rmSync(marker, { force: true });
      writeFileSync(join(stateDir, String(server.address().port)), "");
    } else {
      writeFileSync(marker, String(left));
    }
  };
  // The `weights` block of the real /status, shaped as this box's 1.7.2 answers it, so a
  // reader that looks for `released` / `restoring` finds what the product sends.
  const weights = () => ({
    idle_release_seconds: 600,
    released: existsSync(here("released")),
    restoring: existsSync(here("restoring")),
    restores: 1,
    restore_failures: 0,
  });

  // OMLX-style multi-model engine: /api/status answers the resident set, a
  // different door entirely (no /status at all on that shape). A marker file
  // makes the route answer, so a case can say what the port currently serves.
  const apiStatus = () => ({
    status: "ok",
    models_loaded: 1,
    loaded_models: served() ? [served()] : [],
  });

  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${KEY}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad key" }));
      return;
    }
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && req.url === "/v1/models") {
      const id = served();
      if (!id) return send(503, { error: "no engine" });
      // Answered first, then dead: the read that proves readiness is the last one the
      // conductor gets, which is precisely the failure a ready-only probe calls success.
      consumeDie();
      return send(200, { data: [{ id, max_model_len: 262144 }] });
    }

    if (req.method === "GET" && req.url === "/status") {
      const id = served();
      if (!id) return send(503, { error: "no engine" });
      // An engine with no status door at all: the models route still answers, so the
      // leg gate finds its id and then discovers nobody can say whether it is mid-turn.
      // A 404 spends nothing: no-status + dies never spend the die marker on a door
      // that does not exist. The /api/status route 404s the same way.
      if (existsSync(here("no-status"))) return send(404, { error: "no status route" });
      consumeDie();
      const busy = read(join(stateDir, "busy")) || read(here("busy"));
      const body = {
        active_requests: busy ? ["req-1"] : [],
        admission: { waiting: busy ? 1 : 0 },
        scheduler: { queued: 0 },
        instance: { model: id },
      };
      // `no-weights` is the door-less engine: the block is ABSENT, not false, because an
      // engine that does not speak of weights and an engine whose weights are resident are
      // two answers and `engine.py weights` must be able to tell them apart. A tier < 2
      // engine is doorless BY SHAPE, so the same block-less /status is what it answers.
      if (tier >= 2 && !existsSync(join(stateDir, "no-weights"))) body.weights = weights();
      return send(200, body);
    }

    if (req.method === "GET" && req.url === "/api/status") {
      if (!existsSync(here("api-status"))) return send(404, { error: "no api/status route" });
      const id = served();
      if (!id) return send(503, { error: "no engine" });
      consumeDie();
      // The die is spent AFTER the id was captured: the one read that serves a
      // body is the last one the engine gets, and its body carries that id.
      const body = apiStatus();
      body.loaded_models = [id];
      return send(200, body);
    }

    if (req.method === "POST" && req.url === "/v1/memory/release") {
      // Tier < 2 has no release door: the same 404 an unrouted call gets is the honest answer.
      if (tier < 2) return send(404, { error: "no route" });
      // Counted, because "a refusal is a normal answer, not a retry loop" is only pinned if
      // someone counts the retries. One line per call, whatever the answer was.
      appendFileSync(join(stateDir, "release-hits"), `release ${req.url}\n`);
      // No engine, no release: the socket of a stopped server is closed, and a fake that
      // answered 200 here would let a conductor book a release against a box with nothing on it.
      if (!served()) return send(503, { error: "no engine" });
      if (existsSync(join(stateDir, "no-weights"))) return send(404, { error: "no route" });
      // The same fact /status reports, answered the same way: an engine mid-turn releases
      // nothing, and a fake that let the verb succeed over a `busy` status would let a
      // conductor pass by releasing weights under a live request. `busy` is the box's (every
      // engine on it is busy); `busy-<port>` is one engine's, which is what a leg that needs
      // EM mid-turn and ED idle is made of.
      if (read(join(stateDir, "busy")) || read(here("busy"))) {
        return send(409, { error: { code: "engine_busy", message: "serving requests" } });
      }
      // Idempotent, as the real route is: a repeat call on a released engine answers 200.
      writeFileSync(here("released"), "released");
      return send(200, { released: true, weights: weights() });
    }

    return send(404, { error: "no route" });
  });

  server.listen(bindPort, "127.0.0.1");
  return server;
}

export const FAKE_KEY = KEY;
