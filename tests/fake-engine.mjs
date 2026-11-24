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
 *   busy        non-empty -> /status reports an active request (the pre-flight gate)
 *   fail_turn   present   -> /v1/chat/completions answers 500
 *   slow_turn   integer   -> the turn sleeps that many milliseconds
 *   dies-<port> integer   -> answer that many ready reads, then stop answering: the
 *                            process died AFTER it was ready. Armed by a MAIN-leg start
 *                            (tests/fake-bin/splash-ctl) and spent when it fires.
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

export function startFakeEngine(stateDir) {
  const served = () => read(join(stateDir, String(server.address().port)));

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
      const marker = join(stateDir, `dies-${server.address().port}`);
      const armed = read(marker);
      if (armed) {
        const left = Number(armed) - 1;
        // The marker is spent once it fires: a case that starts a second engine would
        // otherwise inherit a stale one and get an unexplained death later.
        if (left <= 0) {
          rmSync(marker, { force: true });
          writeFileSync(join(stateDir, String(server.address().port)), "");
        } else {
          writeFileSync(marker, String(left));
        }
      }
      return send(200, { data: [{ id, max_model_len: 262144 }] });
    }

    if (req.method === "GET" && req.url === "/status") {
      const id = served();
      if (!id) return send(503, { error: "no engine" });
      const busy = read(join(stateDir, "busy"));
      return send(200, {
        active_requests: busy ? ["req-1"] : [],
        admission: { waiting: busy ? 1 : 0 },
        scheduler: { queued: 0 },
      });
    }

    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", async () => {
        if (!served()) return send(503, { error: "no engine" });
        if (existsSync(join(stateDir, "fail_turn"))) return send(500, { error: "boom" });
        let prompt = "";
        try {
          prompt = JSON.parse(body).messages[0].content;
        } catch {
          return send(400, { error: "bad body" });
        }
        const slow = Number(read(join(stateDir, "slow_turn")) || 0);
        if (slow) await new Promise((resolve) => setTimeout(resolve, slow));
        send(200, {
          choices: [{ message: { role: "assistant", content: "ok" } }],
          usage: { prompt_tokens: Math.max(1, Math.round(prompt.length / 4)), completion_tokens: 1 },
        });
      });
      return undefined;
    }

    return send(404, { error: "no route" });
  });

  server.listen(0, "127.0.0.1");
  return server;
}

export const FAKE_KEY = KEY;
