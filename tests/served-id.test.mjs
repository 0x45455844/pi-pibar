/**
 * The pin: served-id reads what the port CURRENTLY serves, by whichever door the
 * engine speaks — the truthful routes in order, the models route only as the floor.
 *
 * A port has no family table. Splash answers /status with instance.model (one
 * resident model, said by name); OMLX answers /api/status with loaded_models
 * (the resident set, configured by the frontend); the single-model-engine shape
 * answers only /v1/models, and its first row was the pin while the engine had
 * exactly one model. A multi-model engine makes the models route a config echo —
 * its first row is the first REGISTRATION, not the loaded one — so the probe now
 * asks the truthful doors first and keeps the floor for a port that speaks nothing
 * more.
 *
 * The fake's /api/status route is behind a marker file (no api-status, no route),
 * because an engine without it answers 404, and 404 silence is the floor's own case.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { startFakeEngine } from "./fake-engine.mjs";

const PY = process.env.PY || "python3";
const ENGINE = join(import.meta.dirname, "..", "lib", "engine.py");
const ID = "Qwen3.8-27B-UD-Q6_K_XL";

const dir = () => mkdtempSync(join(tmpdir(), "served-id-"));

const serve = (server, stateDir) =>
  writeFileSync(join(stateDir, String(server.address().port)), ID);

// One in-process fake engine per test (its routes answer from the state file),
// one serve() per case.
const setup = () => {
  const stateDir = dir();
  const server = startFakeEngine(stateDir);
  return new Promise((done) => {
    server.on("listening", () => done({ stateDir, server, port: server.address().port }));
  });
};

const teardown = (stateDir, server) => {
  server.close();
  rmSync(stateDir, { recursive: true, force: true });
};

const probe = (port, stateDir) =>
  new Promise((done, fail) => {
    const child = spawn(PY, [ENGINE, "served-id",
                            "--host", "127.0.0.1", "--port", String(port),
                            "--key", "fakekey", "--timeout", "3"]);
    let stdout = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", () => {});
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout: stdout.trim() }));
  });

test("/api/status loaded_models wins — the loaded set, not the registration order", async () => {
  const { stateDir, server, port } = await setup();
  try {
    serve(server, stateDir);
    writeFileSync(join(stateDir, `api-status-${port}`), "x");
    const r = await probe(port, stateDir);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.stdout, ID, `expected the loaded model, got: ${r.stdout}`);
  } finally { teardown(stateDir, server); }
});

test("/status instance.model wins over the models route", async () => {
  const { stateDir, server, port } = await setup();
  try {
    serve(server, stateDir); // the /api/status route stays 404 — no marker
    const r = await probe(port, stateDir);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.stdout, ID, `expected the resident model, got: ${r.stdout}`);
  } finally { teardown(stateDir, server); }
});

test("/v1/models is the floor — a no-door engine still answers with its first row", async () => {
  const { stateDir, server, port } = await setup();
  try {
    serve(server, stateDir);
    writeFileSync(join(stateDir, `no-status-${port}`), "x"); // /status 404s
    const r = await probe(port, stateDir);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.stdout, ID, `expected the models route's first row, got: ${r.stdout}`);
  } finally { teardown(stateDir, server); }
});

test("an engine nothing serves answers nothing, exit 1, the honest failure", async () => {
  const { stateDir, server, port } = await setup();
  try {
    const r = await probe(port, stateDir);
    assert.equal(r.status, 1, `a dead port is answered, not pinned: ${r.stdout}`);
    assert.equal(r.stdout, "");
  } finally { teardown(stateDir, server); }
});
