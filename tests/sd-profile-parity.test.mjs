/**
 * The two reviewer profiles, named and pinned (T5).
 *
 * profiles/sd.json — the conductor's own policy — and the box's
 * agent/pi-delegator.json — the box's delegate policy — declare THE SAME REVIEWER
 * SURFACE on purpose: a leg is a review leg, and a legacy delegate leg is a
 * review leg. That duplication is a deliberate artifact (the conductor's profile
 * is never the box's config: it cannot read the box's per-box choices, and the
 * two systems never meet) — and it is otherwise invisible, so a drift in either
 * direction reads as "the two routes happen to agree" when they have drifted.
 *
 * This test is the name. It reads both files and asserts the same reviewer:
 * same tool allowlist, same thinking level, same deadline, same extension paths,
 * same prompt file, same description. The one intentional difference is the
 * "model" key: the box's profile may declare a provider for the legacy remote
 * arm; sd.json must NOT — a profile that names a model puts the leg there
 * silently (the leg's provider resolves off the port), and no shipped profile may
 * carry one. The file pibar actually launches from is the one `bin/pibar` resolves
 * (profiles/sd.json); the test reads that same file, never a copy.
 *
 * Where the box config lives is the box's own rule: PI_CODING_AGENT_DIR when set,
 * else this box's ~/.pi/agent. No pi-delegator means the duplication cannot be
 * pinned — a FAIL here is a failure, never a skip (the same honesty as the
 * box's profile-parity suite).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "..");
const SD = join(REPO, "profiles", "sd.json");
const AGENT_DIR = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
const DELEGATOR = join(AGENT_DIR, "pi-delegator.json");

const sd = JSON.parse(readFileSync(SD, "utf8"));
const sdReviewer = sd?.profiles?.reviewer;
const boxExists = existsSync(DELEGATOR);
const box = boxExists ? JSON.parse(readFileSync(DELEGATOR, "utf8")) : null;
const boxReviewer = box?.profiles?.reviewer;

test("the box config exists — the duplication cannot be pinned without it", () => {
  assert.ok(boxExists,
    `no pi-delegator.json at ${DELEGATOR} — this test pins the sd.json ↔ pi-delegator.json ` +
    "reviewer-profile duplication; its absence is a failure, not a skip");
});

test("both profiles declare a reviewer", () => {
  assert.ok(sdReviewer, `${SD} declares no reviewer profile — \`ask\` defaults to that role`);
  assert.ok(boxReviewer, `${DELEGATOR} declares no reviewer profile — the box is not a delegating box`);
});

test("the reviewer surface is identical across both profiles", () => {
  if (!boxReviewer) return; // the box-exists test above already failed loudly
  const surface = (p) => ({
    description: p.description,
    thinking: p.thinking,
    deadlineMs: p.deadlineMs,
    tools: p.tools,
    extensions: p.extensions,
    prompt: p.prompt,
  });
  assert.deepEqual(surface(sdReviewer), surface(boxReviewer),
    "sd.json's reviewer and the box's reviewer have drifted — the two routes are the same role, " +
    "and a drift here makes them different legs that share a name. If the split is intentional, " +
    "change both files and say why in the commit");
});

test("the reviewer's surface carries no model, provider, or base url", () => {
  for (const [key, obj] of [["sd.json", sdReviewer]]) {
    for (const banned of ["model", "provider", "baseUrl", "apiBase", "base_url"]) {
      assert.ok(obj && !(banned in obj),
        `${key} names "${banned}" — the leg's provider resolves off the port; a profile that names one puts the leg there silently`);
    }
  }
});
