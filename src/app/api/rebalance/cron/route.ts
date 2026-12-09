import { createHash, timingSafeEqual } from "node:crypto";
import { runAllAutoRebalances } from "@/server/rebalancer";

const digest = (s: string) => createHash("sha256").update(s).digest();

// POST /api/rebalance/cron (Bearer REBALANCE_CRON_SECRET) → checks every enabled enrollment.
export async function POST(req: Request) {
  const secret = process.env.REBALANCE_CRON_SECRET;
  if (!secret) return Response.json({ error: "REBALANCE_CRON_SECRET is not set" }, { status: 503 });
  const given = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!timingSafeEqual(digest(given), digest(secret))) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json({ ok: true, ...(await runAllAutoRebalances()) });
  } catch (e) {
    console.error(e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
