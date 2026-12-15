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
 *   busy          non-empty -> /status reports an active request (the pre-flight gate).
 *   busy-<port>             -> the same, for ONE engine: the shape of a leg whose EM is
 *                             mid-turn while its ED sits idle.
 *   no-status-<port>      -> /status answers 404 for ONE engine: an engine with no status
 *                             route at all. The models route answers, so the leg gate finds
 *                             its id and then discovers nobody can say whether it is mid-turn.
 *   foreign-key-<port>    -> EVERY route answers 401 whatever bearer arrives, while the port
 *                             keeps serving its id. That is the `refused` verdict: something IS
 *                             there — a server started by hand, or one launched before its key
 *                             file existed — and our credential is not its credential. The
 *                             wrong-bearer 401 below is the same event from the other side;
 *                             this knob is the one a correctly-keyed conductor cannot tell apart
 *                             from a live engine it owns, which is exactly the case that used to
 *                             be read as "nobody home" and then stopped.
 *   dies-<port>   integer   -> answer that many ready reads, then stop answering: the
 *                              process died AFTER it was ready. Armed by a MAIN-leg start
 *                              (tests/fake-bin/splash-ctl) and spent when it fires.
 *
 * There is no chat-completions route: the conductor stopped making a request of its own
 * when the dummy turn became a delegate leg, and a route nobody calls is a route whose
 * bugs nobody finds. The release door is retired: nothing here answers weights,
 * and /status carries no `weights` block — the shape of every tier this fake serves.
 */
import http from "node:http";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KEY = "fakekey";

const read = (file) => {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
};

export function startFakeEngine(stateDir, bindPort = 0) {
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
    // The `refused` verdict: the port serves, and it will not be read by US.
    if (existsSync(here("foreign-key"))) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not your key" }));
      return;
    }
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
      // The flagged shapes — an engine that says which row is loaded (mlx-vlm's
      // shape: every cache candidate beside a loaded:true row). `flagged`: a
      // candidate is rows[0], so reading the first row is reading the wrong
      // engine. `loading`: the served row exists but is not loaded — the port
      // answers, nothing is served.
      if (existsSync(here("flagged"))) {
        consumeDie();
        return send(200, { data: [{ id: "aaa-candidate", loaded: false },
                                  { id, loaded: true }] });
      }
      if (existsSync(here("loading"))) {
        consumeDie();
        return send(200, { data: [{ id, loaded: false }] });
      }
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

    return send(404, { error: "no route" });
  });

  server.listen(bindPort, "127.0.0.1");
  return server;
}

export const FAKE_KEY = KEY;
