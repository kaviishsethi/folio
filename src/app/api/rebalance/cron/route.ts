import { createHash, timingSafeEqual } from "node:crypto";
import { logError, logInfo } from "@/server/log";
import { rateLimitResponse } from "@/server/rate-limit";
import { runAllAutoRebalances } from "@/server/rebalancer";

const digest = (s: string) => createHash("sha256").update(s).digest();

// POST /api/rebalance/cron (Bearer REBALANCE_CRON_SECRET) → checks every enabled enrollment.
export async function POST(req: Request) {
  const limited = rateLimitResponse(req, { bucket: "rebalance-cron", limit: 15, windowMs: 60_000 });
  if (limited) return limited;

  const secret = process.env.REBALANCE_CRON_SECRET;
  if (!secret) return Response.json({ error: "REBALANCE_CRON_SECRET is not set" }, { status: 503 });
  const given = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!timingSafeEqual(digest(given), digest(secret))) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const summary = await runAllAutoRebalances();
    logInfo("rebalance.cron", { checked: summary.checked, rebalanced: summary.rebalanced });
    return Response.json({ ok: true, ...summary });
  } catch (e) {
    logError("rebalance.cron", e);
    return Response.json({ error: "Cron rebalance failed" }, { status: 500 });
  }
}
