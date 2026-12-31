import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The cache-headroom dash: one footer number, so a tier-3 swap's cold return is a
// CHOICE made before the leg, not a surprise at comeback. The mechanism (splash-tel
// `cache.md` § one quota): quota enforcement deletes only UNHELD identity directories,
// and SM's namespace is unheld while a delegate engine runs — so a root near the quota
// means the mid-leg boot will likely evict it. Reclaim doctrine: free DEAD/CANDIDATE
// siblings FIRST (`splash-ctl hygiene` names them, `--delete <hash>` reclaims one) —
// that keeps the current namespace warm; wiping one's own namespace only pays when it
// alone fills the quota, and then the cold return is pre-paid and the horizon is safe.
//
// Scoped per SESSION by the declarations: the dash speaks only when the session's OWN
// engine resolves to family splash — the number names THIS session's cache root, never
// another engine's. Hygiene is cheap (sub-second), so a session read plus a slow
// interval is the whole schedule; a model switch re-reads the guard, so a number about
// an engine the session left is cleared, not kept. Everything this extension can get
// wrong (no ctl, no engines.json, unreadable output) reads as silence, never as a
// failure and never as a stale number kept forever.

const WARN_PCT = Number(process.env.PI_CACHE_WARN_PCT ?? 90);
const INTERVAL_MS = Number(process.env.PI_CACHE_HEADROOM_INTERVAL_MS ?? 5 * 60_000);

/** The ONE pair of numbers the rule reads, out of a `splash-ctl hygiene` report.
 *  `quota unset` names no number to compare against: null (silence). */
export function parseHygiene(text: string): { used: number; quota: number } | null {
  const line = text.split("\n").find((l) => l.startsWith("headroom"));
  if (!line) return null;
  const used = /quota [0-9.]+G\s+used ([0-9.]+)G/.exec(line);
  const quota = /quota ([0-9.]+)G/.exec(line);
  if (!used || !quota) return null;
  const q = Number(quota[1]);
  if (!(q > 0)) return null;
  return { used: Number(used[1]), quota: q };
}

/** The one boundary decision, shared by the string and the color role so the two
 *  can never disagree: at or over the warn bound, the line is a warning. */
export function isWarn(used: number, quota: number, warnPct = WARN_PCT): boolean {
  return (used * 100) / quota >= warnPct;
}

/** The footer string, pinned by tests/cache-headroom-dash.test.mjs:
 *  `cache 49/192G ok` when there is room, `cache 188/192G ▲ swap-return cold` at or
 *  over the warn bound. The marker is ▲, not an emoji: the terminal draws emoji in
 *  its own font and ignores ANSI color, and the marker must dim with the text. */
export function statusLine(used: number, quota: number, warnPct = WARN_PCT): string {
  const head = `cache ${used}/${quota}G`;
  return isWarn(used, quota, warnPct) ? `${head} ▲ swap-return cold` : `${head} ok`;
}

/** The declaration FILE: the seam verbatim when `PIBAR_ENGINES_JSON` is set
 *  (a FILE seam — its basename is part of the declaration, never discarded),
 *  else `engines.json` in pibar's config home (`$PIBAR_HOME/config`, else
 *  `~/Library/Application Support/pibar/config`) — the same rule
 *  `lib/engines.py` resolves. Never pi's agent dir: this declaration is
 *  pibar's, and the dash must see the same file the conductor does. */
export function enginesPath(): string {
  const seam = process.env.PIBAR_ENGINES_JSON?.trim();
  if (seam) return seam.replace(/^~/, process.env.HOME ?? "");
  const home = process.env.PIBAR_HOME?.trim()
    || join(process.env.HOME ?? "", "Library", "Application Support", "pibar");
  return join(home, "config", "engines.json");
}

/** The session's engine, resolved from the box's declarations — the pair shape of
 *  pibar's `engines.py resolve --provider P --model M` (engines.md: tier is a fact
 *  about the pair). Family is the provider's row's own; the session's model, when the
 *  row declares `model_tiers`, answers the pair's tier. The dash gates on family: the
 *  cache root is the engine's, not the model's. An undeclared provider, a row that is
 *  not an object, or a missing or broken file answer null — silence, never a guess,
 *  the same reading the ask gives an EM it cannot name a family for. */
export function resolveEngine(path: string, provider: string | undefined, model?: string):
    { family: string; tier: number } | null {
  if (!provider) return null;
  try {
    const engines = JSON.parse(readFileSync(path, "utf8"));
    const row = engines?.engines?.[provider];
    if (!row || typeof row !== "object") return null;
    const family = typeof row.family === "string" ? row.family.trim() : "";
    if (!family) return null;
    const override = model && row.model_tiers && typeof row.model_tiers === "object"
      ? row.model_tiers[model] : undefined;
    const tier = typeof override === "number" ? override : row.tier;
    if (typeof tier !== "number") return null;
    return { family, tier };
  } catch {
    return null;
  }
}

function runHygiene(ctl: string): Promise<string | null> {
  return new Promise((resolve) => {
    // A ctl that is not on PATH, or a hygiene run that fails, is silence — the same
    // reading the conductor's precheck gives a family with no hygiene verb.
    execFile(ctl, ["hygiene"], { timeout: 30_000 }, (err, stdout) => {
      resolve(err && !stdout ? null : stdout || null);
    });
  });
}

export default function (pi: ExtensionAPI) {
  let timer: ReturnType<typeof setInterval> | null = null;
  let shown = false;

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  async function refresh(ctx: any, ctl: string): Promise<boolean> {
    const out = await runHygiene(ctl);
    if (!out) return false;
    const hr = parseHygiene(out);
    if (!hr) return false;
    // The footer renders status text raw (no dim wrapper of its own), so the
    // extension owns the color: theme roles, so it follows the active theme.
    // Ok is dim like the rest of the footer; the warn case rides `warning` —
    // visible without shouting.
    const text = statusLine(hr.used, hr.quota);
    ctx.ui.setStatus("cache-headroom",
      ctx.ui.theme.fg(isWarn(hr.used, hr.quota) ? "warning" : "dim", text));
    return true;
  }

  // The guard, per session: resolve the session's engine from the box's declarations
  // and show the dash only when it IS the splash engine. A switch away stops the
  // schedule and clears the line — the number about another engine's cache is the
  // noise this guard exists to keep out of the footer.
  async function applyModel(ctx: any, model: any) {
    if (!ctx.hasUI) return;
    const resolved = resolveEngine(enginesPath(), model?.provider, model?.id);
    if (resolved?.family !== "splash") {
      stop();
      if (shown) { ctx.ui.setStatus("cache-headroom", undefined); shown = false; }
      return;
    }
    if (await refresh(ctx, "splash-ctl")) shown = true;
    if (!timer) {
      timer = setInterval(() => { void refresh(ctx, "splash-ctl"); }, INTERVAL_MS);
      timer.unref?.();
    }
  }

  pi.on("session_start", async (_event, ctx) => { await applyModel(ctx, (ctx as any)?.model); });
  pi.on("model_select", async (event, ctx) => { await applyModel(ctx, event.model); });
  pi.on("session_shutdown", async () => { stop(); });
}
